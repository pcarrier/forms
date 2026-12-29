import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const { prepare } = instantiate(bytes, signature, resultKind);
  return (inputs = {}, options) => {
    const { run, read } = prepare(inputs, options);
    return read(run());
  };
}

test("fixed result stacks preserve native types and order, including zero and many values", () => {
  assert.deepEqual(build("#u8 3 drop")(), []);
  assert.deepEqual(build("#t #u32 4294967295 #i8 -1 #u64 18446744073709551615 #f32 1.5 #f64 2.5")(),
    [true, 4294967295, -1, 18446744073709551615n, 1.5, 2.5]);
  assert.deepEqual(build("#f [ #i16 2 #t ] [ #i16 -2 #f ] if")(), [-2, false]);
  assert.deepEqual(build("#u8 42 ".repeat(128))(), Array(128).fill(42));
  assert.throws(() => compile("#t ".repeat(1001)), /too many WebAssembly results/);
});

test("both xorshift64* results agree with STORM", async () => {
  const next = build("seed xorshift64*", { seed: "u64" });
  for (const seed of [0n, 1n, 42n, 2n ** 64n - 1n]) {
    const { data } = await interpret("#u64 " + seed + " xorshift64*");
    assert.deepEqual(next({ seed }), data.map(([, value]) => BigInt(value)));
  }
});

test("one writable collection can be returned with scalars or consumed before return", () => {
  assert.deepEqual(build("#t [ ] #f64 2 rpush dup size")(), [true, [2], 1]);
  assert.deepEqual(build("{ } #u32 42 #u32 12 set #u8 1")(), [{ 42: 12 }, 1]);
  const count = build("{ } #u32 3 #u32 5 set size");
  assert.equal(count({}, { capacity: 16384 }), 1);
});

test("kind sees Form types and never exposes the compiler's internal representations", () => {
  const kinds = build("xs kind xs #u8 0 get kind ys vec? { } #u32 3 #u32 7 set kind #f32 0 kind",
    { xs: "str[]", ys: "u32[]" });
  assert.deepEqual(kinds({ xs: ["foo"], ys: [] }), [11, 9, true, 12, 49]);
});

test("constant lookups select data, including nested quotations, without evaluating it", () => {
  assert.deepEqual(build("[ #t #u16 42 ] #u8 1 get { #u32 0 #f } #u32 0 get")(), [42, false]);
  assert.deepEqual(build("[ #t ] #i64 -1 has { #u16 0 #f } #u16 0 has")(), [false, true]);
  assert.equal(build("[ [ #u8 3 #u8 4 + ] ] #u32 0 get eval")(), 7);
  assert.throws(() => compile("[ dup ] #u8 0 get"), /unsupported literal/);
  assert.throws(() => compile("[ #t ] #u64 4294967296 get"), /invalid index/);
});
