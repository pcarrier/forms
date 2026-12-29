import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

// Compare the scalar's kind as well as its value. STORM uses I32 for
// collection lengths and U8 for a number's byte width and string bytes.
function check(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  const program = instantiate(bytes, signature, resultKind);
  return async (bindings = "", inputs = {}) => {
    const form = bindings ? `{ ${bindings} } enter ${source} leave` : source;
    const reference = await interpret(form);
    const { run, read } = program.prepare(inputs);
    if (reference.status === "FAULT") {
      assert.equal(reference.error, "invalid get index", form);
      assert.throws(run, WebAssembly.RuntimeError, form);
      return;
    }
    assert.equal(reference.status, "HALT", form);
    const [[kind, value]] = reference.data;
    assert.equal(resultKind, kind, form);
    assert.equal(read(run()), kind === 3 ? value : Number(value), form);
  };
}

const integers = ["u8", "i8", "u16", "i16", "u32", "i32", "u64", "i64"];

test("get and has compare every integer width before narrowing an index", async () => {
  for (const kind of integers) {
    const indices = [0, 1, 2];
    if (kind.startsWith("i")) indices.push(-1);
    if (kind.endsWith("64")) indices.push(4294967296n, 4294967297n);
    if (kind === "i64") indices.push(-4294967296n, -(1n << 63n));
    if (kind === "u64") indices.push((1n << 64n) - 1n);
    for (const op of ["get", "has"]) {
      const compare = check("xs i " + op, { xs: "f64[]", i: kind });
      for (const i of indices) {
        await compare(`xs [ #f64 1.25 #f64 -3 ] i #${kind} ${i}`, { xs: [1.25, -3], i });
      }
    }
  }
  for (const op of ["get", "has"]) {
    assert.throws(() => compile("xs #f64 0 " + op, { xs: "u32[]" }), /expected integer/);
  }
});

test("size is dynamic for input vectors and constant for numeric parameters", async () => {
  for (const type of ["f64[]", "str[]", "u32[]"]) {
    const compare = check("xs size", { xs: type });
    await compare("xs [ ]", { xs: [] });
    const item = type === "str[]" ? '"a"' : "#" + type.slice(0, -2) + " 1";
    await compare(`xs [ ${item} ${item} ]`, { xs: type === "str[]" ? ["a", "a"] : [1, 1] });
  }
  for (const kind of [...integers, "f32", "f64"]) {
    await check("x size", { x: kind })(`x #${kind} 1`, { x: 1 });
  }
  assert.throws(() => compile("#t size"), /kind has no size/);
  await check("xs xs size #i32 1 - get", { xs: "u32[]" })("xs [ #u32 4294967295 ]", { xs: [0xffffffff] });
  await check("xs #i32 -1 has", { xs: "u32[]" })("xs [ ]", { xs: [] });
});

test("str[] elements expose byte lengths and bounds-checked UTF-8 bytes", async () => {
  const input = { words: ["a", "é🐜", ""] }, bindings = 'words [ "a" "é🐜" "" ]';
  for (const source of ["words #i16 1 get size", "words #u8 2 get size", "words #i64 3 has"]) {
    await check(source, { words: "str[]" })(bindings, input);
  }
  for (const op of ["get", "has"]) {
    const compare = check("words #u16 1 get i " + op, { words: "str[]", i: "i64" });
    for (const i of [-1, 0, 1, 2, 5, 6, 4294967296n]) {
      await compare(bindings + " i #i64 " + i, { ...input, i });
    }
  }
});

test("typed output reads use current count, not capacity or the numeric map marker", async () => {
  const vector = "[ ] #f64 3.25 rpush dup #i32 0 get rpush ";
  for (const access of ["size", "#u8 1 get", "#i16 1 has", "#u64 2 has", "#i8 -1 get"]) {
    await check(vector + access)();
  }
  await check("{ } #u32 8 #u32 1 set #u32 8 #u32 2 set #u32 7 #u32 1 set size")();
  await check("{ } words #i64 0 get #u32 1 set size", { words: "str[]" })('words [ "a" ]', { words: ["a"] });
});
