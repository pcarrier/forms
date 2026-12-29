import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import manifest from "./package.json" with { type: "json" };

if (!process.argv[2]) throw Error("Usage: node compiler/npm/test.mjs package.tgz");
const dir = mkdtempSync(join(tmpdir(), "form-compiler-"));
try {
  execFileSync("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
    "--prefix", dir, resolve(process.argv[2])], { stdio: "inherit" });
  const entry = join(dir, "consumer.mjs");
  writeFileSync(entry, `
    export * from "${manifest.name}";
    export const compiler = new URL(import.meta.resolve("${manifest.name}/compiler.wasm"));
    export const runtime = new URL(import.meta.resolve("${manifest.name}/runtime.wasm"));
  `);
  const api = await import(pathToFileURL(entry));
  const { getCompiler, compileProgram, instantiate, createVM, bindWords, RUNNING, FAULT, HALT, YIELDED, YIELD } = api;

  const compile = await getCompiler();
  const signature = { x: "f64" };
  const { bytes, resultKind } = compile("x dup *", signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const { run, read } = instantiate(bytes, signature, resultKind).prepare({ x: 7 });
  assert.equal(read(run()), 49);
  assert(WebAssembly.validate(compile.shader("x abs y abs t cos")));

  function formc(source, ...args) {
    writeFileSync(join(dir, "in.stor"), source);
    execFileSync(join(dir, "node_modules/.bin/formc"), ["in.stor", "out.wasm", ...args], { cwd: dir });
    return new Uint8Array(readFileSync(join(dir, "out.wasm")));
  }
  const product = "#u32 6 #u32 7 *";
  const typed = await compileProgram(product);
  const { instance } = await WebAssembly.instantiate(typed.bytes);
  assert.equal(instance.exports.run(0, 0), 42);
  assert.deepEqual(formc(product), typed.bytes);

  const bare = await compileProgram(product, { stork: false });
  assert.equal(bare.resultKind, 0);
  assert.deepEqual(formc(product, "--no-stork"), bare.bytes);
  const missing = await createVM(bare.bytes);
  assert.equal(missing.status(), RUNNING);
  missing.runCompiled();
  assert.equal(missing.status(), FAULT);
  assert.equal(missing.error(), "undefined symbol *");
  // Without STORK a typed input can use the name of a library word.
  const primitive = formc("dup #u32 7 %66", "--no-stork", "dup=u32");
  assert.equal((await WebAssembly.instantiate(primitive)).instance.exports.run(0, 0, 6), 42);

  // A file of definitions has no typed results. Link it when the caller
  // needs to run a word after the module has finished loading.
  const library = "def square ( dup * )";
  const module = formc(library, "--link");
  assert.deepEqual(module, (await compileProgram(library, { link: true })).bytes);
  const session = await createVM(module);
  const direct = await api.createSession(module);
  assert.equal(direct.call("square", 7), 49);
  const squares = await api.compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  assert.deepEqual(squares({ xs: [2, 3] }), Float64Array.of(4, 9));
  assert.equal(typeof api.createFrames, "function");
  session.runCompiled();
  session.runJSON("square", "7", 100);
  assert.equal(session.compiledStack(), "[ #i64 49 ]");
  assert.deepEqual(formc(product, "--link", "--no-stork"), bare.bytes);

  const linked = await compileProgram("input json> [ dup * ] map");
  assert.equal(linked.resultKind, 0);
  const vm = await createVM(linked.bytes);
  bindWords(vm, { input: [0, () => "[3,4]"] });
  vm.runCompiled();
  assert.equal(vm.status(), HALT, vm.error());
  assert.equal(vm.compiledStack(), "[ [ #i64 9 #i64 16 ] ]");
  const paused = await createVM();
  bindWords(paused, { pause: [0, () => YIELD] });
  paused.recv(0, 0, "pause");
  paused.advance(0, -1);
  assert.equal(paused.status(), YIELDED);

  const raw = api.createCompiler(readFileSync(api.compiler));
  const source = "#u32 6 #u32 7 * 'ok";
  const mixed = raw.dynamic(source, readFileSync(api.runtime), { mixed: true });
  const automatic = await compileProgram(source);
  assert(automatic.nativeRegions > 0);
  assert.deepEqual(mixed, automatic.bytes);
  assert.equal((await createVM()).error(), "");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
