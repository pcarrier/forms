import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { limitMemory, validateMemory } from "./limits.js";
import { loadVM } from "./runtime.js";

const page = 65536;
const header = [0, 97, 115, 109, 1, 0, 0, 0];

// Export one memory as "m", with a custom section on either side.
function fixture(...limits) {
  return Uint8Array.of(...header, 0, 3, 1, 120, 1,
    5, limits.length + 1, 1, ...limits,
    7, 5, 1, 1, 109, 2, 0, 0, 3, 1, 120, 2);
}

test("the engine enforces the STORM memory cap inside Wasm", async () => {
  const bytes = readFileSync(new URL("../wasm/storm.wasm", import.meta.url));
  assert.throws(() => limitMemory(bytes, page), /initial Wasm memory/);
  const { vm } = await loadVM(limitMemory(bytes, 2 * page));
  assert.throws(() => vm.alloc(page), WebAssembly.RuntimeError);
  assert.equal(vm.memory.buffer.byteLength, 2 * page);
});

test("adding a maximum rounds down, preserves custom sections and leaves input views alone", () => {
  const bytes = fixture(0, 1);
  const buffer = new Uint8Array(bytes.length + 7);
  buffer.set(bytes, 3);
  const view = new DataView(buffer.buffer, 3, bytes.length);
  const module = new WebAssembly.Module(limitMemory(view, 129 * page - 1));
  const { m } = new WebAssembly.Instance(module).exports;
  assert.equal(m.grow(127), 1);
  assert.throws(() => m.grow(1), RangeError);
  assert.deepEqual(WebAssembly.Module.customSections(module, "x").map(b => [...new Uint8Array(b)]), [[1], [2]]);
  assert.deepEqual(buffer.subarray(3, 3 + bytes.length), bytes);
});

test("a requested maximum cannot relax a module's original limit", () => {
  const bytes = limitMemory(fixture(1, 1, 2).buffer, 3 * page);
  const { m } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  assert.equal(m.grow(1), 1);
  assert.throws(() => m.grow(1), RangeError);
});

test("invalid or unenforceable memory limits fail before instantiation", () => {
  const module = new WebAssembly.Module(fixture(0, 1));
  assert.equal(limitMemory(module), module);
  assert.throws(() => limitMemory(module, page), /Pass Wasm bytes/);
  for (const n of [null, 0, page - 1, page + 0.5, "65536", NaN, Infinity, 2 ** 32 + 1]) {
    assert.throws(() => validateMemory(n), RangeError);
  }
  for (const bytes of [
    fixture(3, 1, 1), fixture(4, 1), fixture(1, 2, 1), Uint8Array.of(...header),
    Uint8Array.of(...header, 5, 5, 2, 0, 1, 0, 1), Uint8Array.of(...header, 5, 128),
  ]) assert.throws(() => limitMemory(bytes, 2 * page), TypeError);
});
