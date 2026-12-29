import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const [layout] = WebAssembly.Module.customSections(module, "form.scratch");
  const { prepare, exports } = instantiate(bytes, signature, resultKind);
  return {
    layout: [...new Uint8Array(layout)], prepare, exports,
    execute(inputs = {}, options) {
      const { run, read } = prepare(inputs, options);
      return read(run());
    },
  };
}

test("independent vector and map regions are aligned, reset on each run and use a common capacity", () => {
  const source = `{ } #u32 0 #u32 7 set
    [ ] #f64 3.5 rpush
    { } words #u32 0 get #u32 9 set
    [ ] #f64 12 rpush`;
  const program = build(source, { words: "str[]" });
  assert.deepEqual(program.layout, [12, 11, 12, 11]);
  for (const capacity of [1, 7, 8192]) {
    const { run, read } = program.prepare({ words: ["λ"] }, { capacity });
    for (let n = 0; n < 2; n++) {
      const offsets = run();
      assert.equal(new Set(offsets).size, 4);
      assert(offsets.every(p => p % 8 === 0));
      assert.deepEqual(read(offsets), [{ 0: 7 }, [3.5], { λ: 9 }, [12]]);
    }
  }
  assert(program.exports.memory.buffer.byteLength > 65536);
  assert.throws(() => program.prepare({ words: ["z"] }, { capacity: 2 ** 27 }), RangeError);
});

test("writes through aliases copy populated vector prefixes and preserve the original", () => {
  assert.deepEqual(build("[ ] dup #f64 1 rpush swap #f64 2 rpush drop").execute(), [1]);
  assert.deepEqual(build("[ ] #f64 1 rpush dup #f64 2 rpush nip").execute(), [1, 2]);
  const fork = build("[ ] #f64 1 rpush dup flag [ ] [ ] if #f64 2 rpush", { flag: "bool" });
  assert.deepEqual(fork.layout, [11, 11]);
  for (const flag of [false, true]) assert.deepEqual(fork.execute({ flag }), [[1], [1, 2]]);
  const keep = build("[ ] #f64 1 rpush dup size drop #f64 2 rpush");
  assert.deepEqual(keep.layout, [11]);
  assert.deepEqual(keep.execute(), [1, 2]);
});

test("the last probe belongs to one map and copies relocate every occupied bucket", () => {
  const counts = build("{ } { } #u32 4 [ i i set swap i #u32 10 i + set swap ] each-index");
  assert.deepEqual(counts.layout, [12, 12]);
  assert.deepEqual(counts.execute({}, { capacity: 4 }), [{ 0: 10, 1: 11, 2: 12, 3: 13 }, { 0: 0, 1: 1, 2: 2, 3: 3 }]);
  const fork = build("{ } #u32 0 #u32 1 set #u32 2 #u32 3 set dup #u32 0 #u32 9 set #u32 2 #u32 11 set");
  assert.deepEqual(fork.layout, [12, 12]);
  assert.deepEqual(fork.execute({}, { capacity: 2 }), [{ 0: 1, 2: 3 }, { 0: 9, 2: 11 }]);
  const text = build("{ } words #u32 0 get #u32 1 set dup words #u32 1 get #u32 9 set", { words: "str[]" });
  assert.deepEqual(text.execute({ words: ["x", "x"] }), [{ x: 1 }, { x: 9 }]);
  assert.deepEqual(text.execute({ words: ["x", "y"] }), [{ x: 1 }, { x: 1, y: 9 }]);
});

test("loop temporaries restart at the correct offset and mapped outputs stay independent", () => {
  const sum = build("#f64 0 #u32 7 [ [ ] #f64 1 rpush { } #u32 1 #u32 2 set drop #u32 0 get + ] each-index");
  assert.deepEqual(sum.layout, [11, 12]);
  assert.equal(sum.execute(), 7);
  const mapped = build("xs [ dup * ] map xs [ dup + ] map [ #f64 3 #f64 4 ]", { xs: "f64[]" });
  assert.deepEqual(mapped.layout, [11, 11, 11]);
  assert.deepEqual(mapped.execute({ xs: [2, 3] }), [[4, 9], [4, 6], [3, 4]]);
});

test("control flow must preserve region identity and map key kinds across loop iterations", () => {
  for (const source of [
    "[ ] [ ] #u32 1 [ swap ] each-index",
    "[ ] #f64 1 rpush [ ] #f64 2 rpush #t [ swap ] [ ] if",
    "{ } #u32 2 [ dup #u32 1 #u32 2 set drop words #u8 0 get #u32 5 set ] each-index",
  ]) assert.throws(() => compile(source, { words: "str[]" }), /identity mismatch|kind mismatch/, source);
  assert.equal(build("#u8 42").execute(), 42);
});

test("the scratch layout covers every temporary even across multi-byte section lengths", () => {
  const values = build("[ ] #f64 1 rpush drop ".repeat(128) + "{ } #u32 2 #u32 3 set");
  assert.deepEqual(values.layout, [...Array(128).fill(11), 12]);
  assert.deepEqual(values.execute({}, { capacity: 100 }), { 2: 3 });
  assert(values.exports.memory.buffer.byteLength > 65536);
});

test("each result vector keeps its own element kind and capacity", () => {
  const typed = build("[ #i8 -1 ] [ #u64 18446744073709551615 ] [ #t #f ] [ ] #f64 -1.25 rpush");
  assert.deepEqual(typed.execute({}, { capacity: 2 }), [[-1], [18446744073709551615n], [true, false], [-1.25]]);
  assert.throws(() => typed.execute({}, { capacity: 1 }), WebAssembly.RuntimeError);
});

test("independent writable vectors can be consumed while appending to other vectors", () => {
  const vectors = build("[ ] [ ] #u32 3 [ i >f64 rpush swap i >f64 #f64 2 * rpush swap ] each-index [ rpush ] each");
  assert.deepEqual(vectors.execute(), [0, 2, 4, 0, 1, 2]);
  assert.deepEqual(build("[ ] #f64 1 rpush [ ] #f64 2 rpush [ #f64 3 rpush ] dip").execute(), [[1, 3], [2]]);
  assert.throws(() => compile("[ ] #f64 1 rpush dup [ rpush ] each"), /shared/);
});
