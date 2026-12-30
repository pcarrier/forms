import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import createVM, { bindWords, RUNNING, YIELDED } from "../wat/runtime.js";
import { applicationHeader, readApplication } from "./application.mjs";

const runtime = readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));
const header = `#c { form-application #u8 1 target worker
  #c "Braces } in comments must not end the declaration."
  bindings "bridge.wat" words { report #u8 1 }
  library "rules.stor"
  kernels { square { inputs { x u32 } run [ x squared leave ] } }
}`;

test("only a leading application declaration opts into native linking", async () => {
  for (const prefix of ["#c \"a comment\"", "#u8 1", "#c { form-application-other #u8 1 }"]) {
    assert.equal(applicationHeader(prefix + "\n" + header), null);
  }
  const parsed = applicationHeader("  " + header.replace("x u32", 'x "u32[]"') + "\r\nunknown-word");
  const app = await readApplication(parsed, runtime, name => name);
  assert.equal(app.source, "unknown-word");
  assert.equal(app.bindings, "bridge.wat");
  assert.equal(app.words.report, 1);
  assert.equal(app.kernels.square.signature.x, "u32[]");
  assert.equal(app.kernels.square.source, "rules.stor\nx squared leave");
});

test("invalid declarations fail before loading dependencies", async () => {
  assert.throws(() => applicationHeader(header.slice(0, -1)), /Unclosed/);
  for (const [from, to, expected] of [
    ["#u8 1", "#u8 2", /version/],
    ["worker", "unknown", /target/],
    ["report #u8 1", "report #i32 1", /arity/],
    ["bridge.wat", "/absolute.wat", /relative path/],
    ["square", "--help", /kernel name/],
    ["inputs", "input", /Unknown square field/],
    ["[ x squared leave ]", "( x squared leave )", /run/],
  ]) {
    const parsed = applicationHeader(header.replace(from, to));
    await assert.rejects(readApplication(parsed, runtime, () => assert.fail("unexpected dependency")), expected);
  }
});

test("formc resolves a worker's sibling files and links its typed kernel", async t => {
  const dir = mkdtempSync(join(tmpdir(), "form-app-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "worker.stor"), out = join(dir, "worker.wasm");
  writeFileSync(file, header + "\n#u32 7 report");
  writeFileSync(join(dir, "rules.stor"), "{ squared ( dup * ) } enter");
  writeFileSync(join(dir, "bridge.wat"), `(module
    (import "form" "memory" (memory 2 16384))
    (import "square" "run" (func $square (param i32 i32 i32) (result i32)))
    (import "output" "send" (func $send (param i32)))
    (func (export "report") (param i32) (result i32)
      i32.const 0 i32.const 0 local.get 0 i32.load i32.load offset=8
      call $square call $send i32.const -1))`);
  execFileSync(process.execPath, [fileURLToPath(new URL("./compile.mjs", import.meta.url)), file, out]);
  const bytes = readFileSync(out);
  assert(!bytes.includes("bridge.wat"));
  const sent = [];
  const vm = await createVM(bytes, { output: { send: x => sent.push(x) } });
  assert(bindWords(vm, {}));
  vm.runCompiled();
  assert.equal(vm.status(), YIELDED);
  assert.deepEqual(sent, [49]);

  vm.init();
  assert(bindWords(vm, {}));
  vm.deferStart();
  assert.equal(vm.runCompiled(), null);
  const start = vm.steps();
  vm.advance(0, 1);
  assert.equal(vm.steps(), start + 1n);
  assert.equal(vm.status(), RUNNING);
  assert.deepEqual(sent, [49]);
  vm.advance(0, 2);
  assert.equal(vm.status(), YIELDED);
  assert.deepEqual(sent, [49, 49]);
});
