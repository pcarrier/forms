import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import binaryen from "binaryen";
import { example, run as interpret } from "../wat/harness.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const runtime = () => readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const program = instantiate(bytes, signature, resultKind);
  return (inputs = {}) => {
    const { run, read } = program.prepare(inputs);
    return read(run());
  };
}

test("Fibonacci compiles to a private recursive Wasm function with no STORM runtime", async () => {
  const { bytes, resultKind } = await compile.program(example("fibonacci"), () => assert.fail("loaded STORM"));
  const { module, instance } = await WebAssembly.instantiate(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.equal(resultKind, 16);
  assert.equal(instance.exports.run(0, 0), 75025n);
  const mod = binaryen.readBinary(bytes);
  try {
    assert.equal(mod.getNumFunctions(), 2);
    const word = binaryen.getFunctionInfo(mod.getFunctionByIndex(1));
    const text = mod.emitText();
    // One call from run and two calls inside Fibonacci.
    assert.equal(text.split("(call $" + word.name).length - 1, 3);
  } finally { mod.dispose(); }
});

test("scalar recursion preserves caller values, declared widths and bindings at each call site", async () => {
  for (const [source, expected] of [
    ["def fac ( dup #u8 1 > [ dup #u8 1 - fac * ] when ) #t #f64 3.5 #u8 6 fac", [true, 3.5, 208]],
    ["{ sum ( dup #i32 0 > [ dup #i32 1 - sum + ] when ) } enter #i32 10 sum leave", 55],
    ["def half ( dup #f32 1 > [ #f32 2 / half ] when ) #f32 13 half", 0.8125],
    ["def yes ( [ #f ] [ #t yes ] if ) #f yes", false],
    ["def count ( dup #u16 0 = [ drop start ] [ #u16 1 - count #u16 1 + ] if ) " +
      "def start #u16 8 #u16 4 count { start #u16 99 } enter #u16 4 count leave", [12, 103]],
  ]) {
    assert.equal((await interpret(source)).status, "HALT", source);
    assert.deepEqual(build(source)(), expected, source);
  }
});

test("recursive calls preserve typed run parameters and coexist with late collection helpers", () => {
  const source = `def sum ( dup #u32 0 = [ drop init ] [ #u32 1 - dup words swap get swap sum + ] if )
    n sum { } #u32 7 #u32 3 set`;
  const sum = build(source, { n: "u32", init: "u32", words: "u32[]" });
  assert.deepEqual(sum({ n: 3, init: 11, words: [5, 6, 7] }), [29, { 7: 3 }]);
  assert.deepEqual(sum({ n: 0, init: 7, words: [] }), [7, { 7: 3 }]);
  const loop = build("def fac ( dup #u16 1 > [ dup #u16 1 - fac * ] when ) #u16 0 #u32 5 [ i >u16 fac + ] each-index");
  assert.equal(loop(), 33);
});

test("private calls relocate when function and type indices span several bytes", () => {
  const source = Array.from({ length: 130 }, (_, i) =>
    `def f${i} ( dup #u16 0 > [ #u16 1 - f${i} ] when ) #u16 2 f${i}`).join("\n");
  assert.deepEqual(build(source)(), Array(130).fill(0));
});

test("unstable scopes and stack effects defer to STORM and a failed translation leaves no calls behind", async () => {
  for (const source of [
    example("doublings"),
    "def loop ( loop ) #u16 0 loop",
    "def f ( dup #u8 0 > [ #u8 1 - f #t ] when ) #u8 1 f",
    "def f ( dup #u8 0 > [ #u8 1 - >u16 f ] when ) #u8 1 f",
    "def f ( dup #u8 0 > [ { n #u8 1 } enter #u8 1 - f leave ] when ) #u8 1 f",
    "def f ( dup #u32 0 > [ #u32 1 - f i + ] when ) #u32 1 #u32 1 [ f ] each-index",
    "def f ( dup #u16 0 > [ #u16 1 - f ] when over + ) #u16 7 #u16 1 f",
  ]) {
    assert.equal((await compile.program(source, runtime)).resultKind, 0, source);
    assert.equal(build("#u8 1")(), 1);
  }
});
