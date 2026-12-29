import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const count = readFileSync(new URL("../benchmarks/vms/words.stor", import.meta.url), "utf8");

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.equal(resultKind, 12);
  return instantiate(bytes, signature, resultKind);
}

test("the same histogram takes U32 or Str keys and tags only numeric results", () => {
  const program = build(count, { words: "u32[]", count: "u32" });
  const words = new Uint32Array([0xffffffff, 0, 0x80000000, 0xffffffff, 0]);
  const { run, read } = program.prepare({ words, count: words.length });
  const p = run();
  // The key and value pairs remain in insertion order, including full-width keys.
  const memory = new DataView(program.exports.memory.buffer);
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => memory.getUint32(p + i * 4, true)),
    [0x80000003, 0xffffffff, 2, 0, 2, 0x80000000, 1]);
  const expected = { 4294967295: 2, 0: 2, 2147483648: 1 };
  assert.deepEqual(read(p), expected);
  assert.deepEqual(read(run()), expected);
  const empty = program.prepare({ words: [], count: 0 });
  const start = empty.run();
  assert.equal(memory.getUint32(start, true), 0x80000000);
  assert.deepEqual(empty.read(start), {});

  const strings = build(count, { words: "str[]", count: "u32" });
  const input = strings.prepare({ words: ["0", "é", "é"], count: 3 });
  const out = input.run();
  assert.equal(new DataView(strings.exports.memory.buffer).getUint32(out, true), 2);
  assert.deepEqual(input.read(out), { 0: 1, é: 2 });
});

test("power-of-two strides spread across the table and find existing entries", () => {
  const n = 4096;
  const words = Uint32Array.from({ length: n * 2 }, (_, i) => (i % n) * 1024);
  const program = build(count, { words: "u32[]", count: "u32" });
  const { run, read } = program.prepare({ words, count: words.length }, { capacity: 2 * n });
  const p = run();
  assert.deepEqual(read(p), Object.fromEntries(Array.from(words, key => [key, 2])));
  // Using only the low bits puts every key in eight long probe chains.
  const buckets = new Uint32Array(program.exports.memory.buffer, p + 4 + 16 * n, 2 * n);
  for (let i = 0; i < buckets.length; i += 256) assert(buckets.subarray(i, i + 256).some(Boolean));
});

test("full U32 maps can update existing keys, and missing reads and excess writes trap", () => {
  const program = build("{ } #u32 0 #u32 1 set k #u32 4294967295 set", { k: "u32" });
  const full = program.prepare({ k: 0 }, { capacity: 1 });
  assert.deepEqual(full.read(full.run()), { 0: 4294967295 });
  assert.throws(program.prepare({ k: 1 }, { capacity: 1 }).run, WebAssembly.RuntimeError);
  const missing = build("{ } #u32 0 #u32 1 set dup #u32 1 get drop");
  assert.throws(missing.prepare({}, { capacity: 1 }).run, WebAssembly.RuntimeError);
});

test("key types must agree across reads, writes and both arms of a branch", () => {
  for (const source of [
    "{ } #u32 0 #u32 1 set words #u32 0 get #u32 1 set",
    "{ } words #u32 0 get #u32 1 set dup #u32 1 get drop",
    "{ } #u32 0 #u32 1 set dup words #u32 0 get has drop",
    "{ } #u32 0 #u32 1 set #t [ ] [ words #u32 0 get #u32 2 set ] if",
  ]) assert.throws(() => compile(source, { words: "str[]" }), /kind mismatch/);
  assert.throws(() => compile("{ } #i32 -1 #u32 3 set"), /map key/);
  assert.throws(() => compile("{ } #u32 1 #u64 3 set"), /kind mismatch/);
});

test("same-key additions honor the default, wrap U32, and trap on excess insertions", () => {
  const update = build("{ } #u32 5 #u32 4294967294 set k delta over2 over2 fallback get-or + set",
    { k: "u32", delta: "u32", fallback: "u32" });
  const apply = (k, capacity) => {
    const { run, read } = update.prepare({ k, delta: 3, fallback: 8 }, { capacity });
    return read(run());
  };
  assert.deepEqual(apply(5, 1), { 5: 1 });
  assert.deepEqual(apply(6, 2), { 5: 4294967294, 6: 11 });
  assert.throws(() => apply(6, 1), WebAssembly.RuntimeError);
});

test("matching string keys and distinct read/write keys preserve map update semantics", () => {
  const histogram = build("{ } words size >u32 [ words i get #u32 2 over2 over2 #u32 10 get-or + set ] each-index",
    { words: "str[]" });
  const counts = histogram.prepare({ words: ["a", "🐜", "a", "b", "🐜", "a"] });
  assert.deepEqual(counts.read(counts.run()), { a: 16, "🐜": 14, b: 12 });

  const other = build("{ } #u32 4 #u32 10 set k #u32 3 over2 source #u32 99 get-or + set",
    { k: "u32", source: "u32" });
  const { read, run } = other.prepare({ k: 7, source: 4 });
  assert.deepEqual(read(run()), { 4: 10, 7: 13 });
});
