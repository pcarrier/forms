import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testArchive } from "../../tests/npm.mjs";
import manifest from "./package.json" with { type: "json" };

await testArchive(manifest.name, async (api, asset, dir) => {
  assert.deepEqual(Object.keys(api).sort(), [
    "compileFunction", "compileProgram", "createCompiler", "createFrames", "form", "getCompiler",
  ]);
  const { getCompiler, compileProgram, form } = api;
  assert.equal(typeof form.undef, "symbol");
  const values = await form("def missing ( #u )", { nothing: () => {}, absent: () => form.undef });
  assert.equal(values.nothing(), undefined);
  assert.equal(values.missing(), form.undef);
  assert.equal(values.absent(), form.undef);

  const compile = await getCompiler();
  const signature = { x: "f64" };
  const { bytes } = compile("x dup *", signature);
  const square = await form(bytes);
  assert.equal(square(7), 49);
  const interpreted = await form("def distance2 ( sq swap sq + )", { sq: square });
  assert.equal(interpreted.distance2(3, 4), 25);
  const asyncApp = await form("def twice ( host host )", { host: async x => x * 2 }, { compiled: true });
  assert.equal(await asyncApp.twice(3), 12);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  assert(WebAssembly.validate(compile.shader("x abs y abs t cos")));

  function formc(source, ...args) {
    writeFileSync(join(dir, "in.stor"), source);
    execFileSync(join(dir, "node_modules/.bin/formc"), ["in.stor", "out.wasm", ...args], { cwd: dir });
    return new Uint8Array(readFileSync(join(dir, "out.wasm")));
  }
  const product = "#u32 6 #u32 7 *";
  const typed = await compileProgram(product);
  assert.equal((await form(typed.bytes))(), 42);
  assert.deepEqual(formc(product), typed.bytes);

  const bare = await compileProgram(product, { stork: false });
  assert.equal(bare.resultKind, 0);
  assert.deepEqual(formc(product, "--no-stork"), bare.bytes);
  await assert.rejects(form(bare.bytes), /undefined symbol \*/);
  // Without STORK a typed input can use the name of a library word.
  const primitive = formc("dup #u32 7 %66", "--no-stork", "dup=u32");
  assert.equal((await form(primitive))(6), 42);

  // A file of definitions has no typed results. Link it when the caller
  // needs to run a word after the module has finished loading.
  const library = "def square ( dup * )";
  const module = formc(library, "--link");
  assert.deepEqual(module, (await compileProgram(library, { link: true })).bytes);
  const session = await form(module);
  assert.equal(session.square(7), 49);
  const manual = await form(module, {}, { manual: true, timeoutMs: 2000 });
  try {
    assert.equal((await manual.resume(100)).done, true);
    assert.equal((await manual.invoke("square", [7], 1)).done, false);
    assert.equal((await manual.resume(100)).value, 49);
  } finally {
    manual.close();
  }
  const squares = await api.compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  assert.deepEqual(squares({ xs: [2, 3] }), Float64Array.of(4, 9));
  assert.equal(typeof api.createFrames, "function");
  assert.equal(session.square(9), 81);
  const timed = await api.compileFunction("x dup *", signature, { timeoutMs: 2000, maxMemoryBytes: 65536 });
  try {
    assert.equal(await timed(7), 49);
  } finally {
    timed.close();
  }
  assert.deepEqual(formc(product, "--link", "--no-stork"), bare.bytes);

  const linked = await compileProgram("input json> [ dup * ] map show");
  assert.equal(linked.resultKind, 0);
  let output;
  await form(linked.bytes, { input: async () => "[3,4]", show: values => { output = values; } });
  assert.deepEqual(output, [9n, 16n]);

  const raw = api.createCompiler(readFileSync(asset("compiler.wasm")));
  const source = "#u32 6 #u32 7 * 'ok";
  const mixed = raw.dynamic(source, readFileSync(asset("runtime.wasm")), { mixed: true });
  const automatic = await compileProgram(source);
  assert(automatic.nativeRegions > 0);
  assert.deepEqual(mixed, automatic.bytes);
});
