import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  return instantiate(bytes, signature, resultKind);
}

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
