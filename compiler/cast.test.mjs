import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import createVM, { floatText } from "../wat/runtime.js";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

// Compare the result kind and STORM's exact scalar spelling, including
// negative zero, special floats and integers wider than a JS Number.
function build(source, signature = {}) {
  const { bytes, resultKind: k } = compile(source, signature);
  const program = instantiate(bytes, signature, k);
  return (inputs = {}) => {
    const { run, read } = program.prepare(inputs);
    const value = read(run());
    return [k, k === 3 ? value : k >= 48 ? floatText(value, 64 >> (k - 48)) : String(value)];
  };
}

test("all typed scalar cast pairs agree with STORM on variable inputs", async () => {
  const floats = [
    -Infinity, -1e39, -(2 ** 63), -(2 ** 31), -32769, -128.75, -1.75, -0, 0, 1.75,
    127.5, 128, 256, 32768, 65536, 2 ** 31, 2 ** 32, 2 ** 63, 2 ** 64, 1e39, Infinity, NaN,
  ];
  const samples = {
    bool: [false, true],
    u8: [0, 128, 255], i8: [-128, -1, 127],
    u16: [0, 32768, 65535], i16: [-32768, -1, 32767],
    u32: [0, 2 ** 31, 2 ** 32 - 1], i32: [-(2 ** 31), -1, 2 ** 31 - 1],
    u64: [0n, 9223372586610589697n, 2n ** 64n - 1n],
    i64: [-(2n ** 63n), -1n, 2n ** 63n - 1n],
    f16: floats.map(Math.f16round), f32: floats.map(Math.fround), f64: floats,
  };
  for (const [from, inputs] of Object.entries(samples)) {
    const literals = inputs.map(x => {
      if (from === "bool") return x ? "#t" : "#f";
      const text = from.startsWith("f") ? floatText(x, Number(from.slice(1))) : String(x);
      return `#${from} ${text}`;
    });
    for (const to of Object.keys(samples)) {
      if (to === "bool" && from !== "bool") continue;
      const cast = to === "bool" ? "BoolKind cast" : ">" + to;
      const execute = build("x " + cast, { x: from });
      const reference = await interpret(literals.map(x => x + " " + cast).join(" "));
      assert.equal(reference.status, "HALT");
      assert.deepEqual(inputs.map(x => execute({ x })), reference.data, from + " " + cast);
    }
  }
});

test("literal cast targets respect STORK scopes and the rounding of intermediate kinds", async () => {
  for (const source of [
    "#i8 -1 #u8 17 %68 >u64",
    "#u16 65535 I16Kind cast >i64",
    "#u64 9223372586610589697 >f32 >u64",
    "#u64 9223372586610589697 >f64 >f32 >u64",
    "#f64 257 >u8 >i8 >i32",
    "{ Byte #u8 35 } enter #u32 255 Byte cast leave",
    "{ to-signed ( I16Kind cast ) } enter #i8 -1 to-signed leave",
  ]) {
    const reference = await interpret(source);
    assert.equal(reference.status, "HALT", source);
    assert.deepEqual(build(source)(), reference.data[0], source);
  }
});

test("invalid scalar casts produce STORM diagnostics", async () => {
  for (const source of [
    "cast", "#u8 42 cast", "#i32 0 #u16 17 cast", "#u8 1 BoolKind cast",
    "#f32 0 #u8 20 cast", "#u32 42 #u8 255 cast", "[ ] >i32", "#i16 1 >bin", "#t >vec",
  ]) {
    const reference = await interpret(source);
    assert.equal(reference.status, "FAULT", source);
    assert.throws(() => compile(source), { message: reference.error }, source);
  }
  assert.throws(() => compile("samples >u32", { samples: "f64[]" }), /expected number/);
});

test("a computed target kind still works through the linked runtime", async () => {
  assert.throws(() => compile("#u32 1 target cast", { target: "u8" }), /literal U8/);
  const { bytes, resultKind } = await compile.program("#i8 -1 #u8 16 #u8 1 + cast",
    () => readFileSync(new URL("../wasm/runtime.wasm", import.meta.url)));
  assert.equal(resultKind, 0);
  const vm = await createVM(bytes);
  vm.runCompiled();
  assert.equal(vm.compiledStack(), "[ #u32 4294967295 ]");
});
