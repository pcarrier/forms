import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import { floatText } from "../wat/runtime.js";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  return { ...instantiate(bytes, signature, resultKind), resultKind };
}

test("F16 inputs round in Wasm at every midpoint and on either side", () => {
  const { exports, resultKind, prepare } = build("x", { x: "f16" });
  assert.equal(resultKind, 50);
  assert.throws(() => prepare({ x: "1" }), /Expected f16/);
  const bits = new DataView(new ArrayBuffer(2));
  // Every positive finite binary16 value, plus the first overflowing tie.
  let low = 0;
  for (let i = 1; i <= 0x7c00; i++) {
    bits.setUint16(0, i);
    const high = i === 0x7c00 ? 65536 : bits.getFloat16(0);
    const mid = (low + high) / 2;
    for (const x of [mid * (1 - Number.EPSILON), mid, mid * (1 + Number.EPSILON)]) {
      assert.equal(exports.run(0, 0, x), Math.f16round(x));
      assert.equal(exports.run(0, 0, -x), Math.f16round(-x));
    }
    low = high;
  }
});

test("F16 literal parsing, arithmetic and stack kinds match STORM", async () => {
  for (const source of [
    "#f16 1.00048828125000000001 #f16 2.98023223876953125001e-8 #f16 65519.999999999999999",
    "#f64 1.00048828126 >f16 #f32 1.00048828126 >f16 #u16 2051 >f16 #i32 -65520 >f16",
    "#f16 2048 #f16 1 + #f16 2048 - #f16 1 #f16 3 / >f64 #f16 65504 #f16 2 *",
    "#f16 -1e-12 #f16 1 #f16 -0 / #f16 0 #f16 0 / #f16 -inf #f16 inf +",
    "#f16 nan dup = #f16 0 #f16 -0 = #f16 -1 #f16 0 < #f16 inf #f16 inf <=",
    "#f16 2.0 kind #f16 1 size #f16 0.1 #u32 10 [ #f16 0.1 + ] each-index",
  ]) {
    const { prepare, resultKind } = build(source);
    const { read, run } = prepare({});
    const reference = await interpret(source);
    assert.equal(reference.status, "HALT");
    const data = read(run()).map((value, i) => {
      const k = resultKind[i];
      return [k, k >= 48 ? floatText(value, 64 >> (k - 48)) : k === 3 ? value : String(value)];
    });
    assert.deepEqual(data, reference.data, source);
  }
});

test("F16 arguments and branch results retain their precision among other kinds", () => {
  const { prepare, resultKind } = build("a b c + up [ #f16 1 + ] [ #f16 1 - ] if d",
    { a: "u64", b: "f16", c: "f16", d: "f32", up: "bool" });
  assert.deepEqual(resultKind, [16, 50, 49]);
  const inputs = { a: 12n, b: 2049, c: 1, d: 2.5 };
  for (const up of [true, false]) {
    const { read, run } = prepare({ ...inputs, up });
    assert.deepEqual(read(run()), [12n, up ? 2048 : 2047, 2.5]);
  }
});
