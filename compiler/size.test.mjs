import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import binaryen from "binaryen";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.exports(module).map(x => x.name), ["memory", "run"]);
  const [layout] = WebAssembly.Module.customSections(module, "form.scratch");
  const mod = binaryen.readBinary(bytes);
  const functions = mod.getNumFunctions(), globals = mod.getNumGlobals();
  mod.dispose();
  const { prepare } = instantiate(bytes, signature, resultKind);
  return {
    functions, globals, size: bytes.length, scratch: layout && new Uint8Array(layout)[0],
    execute(inputs = {}) {
      const { run, read } = prepare(inputs);
      return read(run());
    },
  };
}

test("scalar and multi-value modules keep only run and memory, even after compiling helpers", () => {
  build("{ } #u32 10 #u32 20 set");
  compile.shader("x y t cos");
  for (const [source, signature, inputs, expected] of [
    ["x dup *", { x: "f64" }, { x: 7 }, 49],
    ["xs size xs #u8 0 has", { xs: "u32[]" }, { xs: [42] }, [1, true]],
    ["", {}, {}, []],
  ]) {
    const program = build(source, signature);
    assert.equal(program.functions, 1);
    assert.equal(program.globals, 0);
    assert.equal(program.scratch, undefined);
    assert.deepEqual(program.execute(inputs), expected);
  }
});

test("readers omit vector writers and vector outputs omit map helpers", () => {
  const reader = build("xs #u32 0 get", { xs: "f64[]" });
  const vector = build("[ ] #f64 7 rpush size");
  const map = build("{ } #u32 7 #u32 1 set size");
  assert.equal(reader.globals, 0);
  assert(reader.functions < vector.functions);
  assert(vector.functions < map.functions);
  assert(reader.size < vector.size && vector.size < map.size);
  assert.deepEqual([reader.scratch, vector.scratch, map.scratch], [undefined, 11, 12]);
  assert.equal(reader.execute({ xs: [7] }), 7);
  assert.equal(vector.execute(), 1);
  assert.equal(map.execute(), 1);
});
