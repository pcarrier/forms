import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCompiler, instantiate, isTypedProgram, loadFunction } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  return instantiate(bytes, signature, resultKind);
}

test("saved modules recover positional and named arguments, kinds and arity", () => {
  const { bytes } = compile("β α - flag xs [ dup * ] map", {
    β: "u32", α: "u32", flag: "bool", xs: "f64[]",
  });
  assert.equal(isTypedProgram(bytes), true);
  const fn = loadFunction(new WebAssembly.Module(bytes));
  assert.equal(fn.length, 4);
  const expected = [0xffffffff, true, Float64Array.of(4, 9)];
  assert.deepEqual(fn(2, 3, true, [2, 3]), expected);
  assert.deepEqual(fn({ xs: Float64Array.of(2, 3), flag: true, α: 3, β: 2 }), expected);
  assert.throws(() => fn(2, 3, true), /Expected 4 arguments/);
  assert.throws(() => fn(2, 3, 1, []), /bool/);
  assert.throws(() => fn({ α: 1 }), /Missing input β/);
  const square = compile.callable("x dup *", { x: "f64" });
  assert.equal(square.length, 1);
  assert.equal(square(7), 49);
  assert.equal(square({ x: 7 }), 49);
});

test("automatic compilation carries signatures only for typed programs", async () => {
  const runtime = () => readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));
  for (const [source, expected] of [["", []], ["#u64 18446744073709551615", 2n ** 64n - 1n]]) {
    const { bytes } = await compile.program(source, runtime);
    const fn = loadFunction(bytes);
    assert.equal(fn.length, 0);
    assert.deepEqual(fn(), expected);
  }
  const linked = await compile.program("'hello", runtime);
  assert.equal(isTypedProgram(linked.bytes), false);
  assert.throws(() => loadFunction(linked.bytes), /form\.signature/);
  assert.equal(isTypedProgram(compile.shader("x y t")), false);
});

test("unsupported signature versions and truncated input declarations are rejected", () => {
  const { bytes } = compile("x", { x: "f64" });
  const [signature] = WebAssembly.Module.customSections(new WebAssembly.Module(bytes), "form.signature");
  const start = bytes.length - signature.byteLength;
  bytes[start] = 2;
  assert.throws(() => loadFunction(bytes), /version/);
  bytes[start] = 1;
  bytes.fill(48, start + 1);
  assert.throws(() => loadFunction(bytes), /Invalid input/);
});

test("implicit capacity grows for temporary and returned collections without hiding other traps", () => {
  const { bytes } = compile(`
    { } count [ i i set ] each-index
    [ ] count [ i >f64 rpush ] each-index
    xs #u32 0 get`, { count: "u32", xs: "u32[]" });
  const fn = loadFunction(bytes);
  const [map, vector, first] = fn(10001, Uint32Array.of(7));
  assert.equal(map.size, 10001);
  assert.equal(map.get(10000), 10000);
  assert.equal(vector[10000], 10000);
  assert.equal(first, 7);
  assert.throws(() => fn(100, []), WebAssembly.RuntimeError);
  assert.throws(() => fn({ count: 100, xs: [1] }, { capacity: 16 }), WebAssembly.RuntimeError);
  assert.deepEqual(fn(1, [9]), [new Map([[0, 0]]), Float64Array.of(0), 9]);
  assert.equal(vector[10000], 10000);
  const length = loadFunction(compile("[ ] n [ i >f64 rpush ] each-index size", { n: "u32" }).bytes);
  assert.equal(length(40000), 40000);
});

test("call keeps typed results alive across reuse and memory growth", () => {
  const squares = build("xs [ dup * ] map", { xs: "f64[]" });
  const xs = Float64Array.of(-1, 2, 3).subarray(1);
  const first = squares.call({ xs });
  assert.deepEqual(squares.call({ xs: first }), Float64Array.of(16, 81));
  assert.equal(squares.call({ xs: new Float64Array(20000) }).length, 20000);
  assert.deepEqual(first, Float64Array.of(4, 9));
  assert.deepEqual(xs, Float64Array.of(2, 3));
  assert.throws(() => squares.call({ xs }, { capacity: 1 }), WebAssembly.RuntimeError);
  assert.throws(() => squares.call({ xs: Uint32Array.of(1) }), TypeError);
  const { run, read } = squares.prepare({ xs });
  assert.deepEqual(read(run()), [4, 9]);
});

test("call preserves result order, vector kinds and unsigned integers", () => {
  assert.deepEqual(build("").call(), []);
  assert.equal(build("xs #u8 0 get", { xs: "u32[]" }).call({ xs: Uint32Array.of(0xffffffff) }), 0xffffffff);
  const program = build(`#t [ #t #f ] [ #u32 4294967295 ] [ #i8 -1 ]
    [ #u64 18446744073709551615 ] [ #i64 -1 ] [ #f16 2.5 ] [ #f32 -1.5 ]`);
  assert.deepEqual(program.call(), [
    true, [true, false], Uint32Array.of(0xffffffff), Int8Array.of(-1),
    BigUint64Array.of(2n ** 64n - 1n), BigInt64Array.of(-1n), Float32Array.of(2.5), Float32Array.of(-1.5),
  ]);
});

test("call preserves numeric and string map keys in insertion order", () => {
  const program = build(`{ } #u32 7 #u32 1 set #u32 2 #u32 4 set
    { } words #u32 0 get #u32 2 set`, { words: "str[]" });
  const [numbers, text] = program.call({ words: ["7"] });
  const { run, read } = program.prepare({ words: ["🐜"] });
  assert.deepEqual(read(run()), [{ 7: 1, 2: 4 }, { "🐜": 2 }]);
  assert.deepEqual([...numbers], [[7, 1], [2, 4]]);
  assert.deepEqual(text, new Map([["7", 2]]));
});
