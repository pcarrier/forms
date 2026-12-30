import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return compile.callable(source, signature);
}
const decimal = kernel("decimal");
const volume = kernel("volume");
const parse = text => decimal(Uint32Array.from(text.split(""), unit => unit.charCodeAt(0)));

test("decimal distinguishes an empty field from zero and accepts the full U32 range", () => {
  expect(parse("")).toEqual([0, 0]);
  expect(parse("0")).toEqual([1, 0]);
  expect(parse("000000042")).toEqual([1, 42]);
  expect(parse("0".repeat(100) + "4294967295")).toEqual([1, 0xffff_ffff]);
});

test("decimal rejects overflow and non-ASCII digits without trimming or accepting prefixes", () => {
  for (const text of ["4294967296", "18446744073709551616", "9".repeat(100), " 7", "7\n",
    "+3", "-1", "3.5", "1e2", "0x10", "4/2", "4:2", "１２", "𝟛", "1\u00002"]) {
    expect(parse(text), text).toEqual([2, 0]);
  }
});

test("restoring accepts only nonzero slider steps and leaves mute unchanged", () => {
  for (const amount of [0, 1, 49, 99, 105, 0xffff_ffff]) {
    expect(volume(50, amount, true, true)).toEqual([50, 50, 0]);
  }
  for (const amount of [5, 65, 100]) {
    expect(volume(50, amount, true, true)).toEqual([amount, amount, 0]);
    expect(volume(50, amount, false, true)).toEqual([amount, 0, 0]);
  }
});

test("the slider remembers nonzero levels and toggles only when crossing zero", () => {
  expect(volume(50, 75, true, false)).toEqual([75, 75, 0]);
  expect(volume(75, 0, true, false)).toEqual([75, 0, 1]);
  expect(volume(75, 0, false, false)).toEqual([75, 0, 0]);
  expect(volume(75, 5, false, false)).toEqual([5, 5, 1]);
});
