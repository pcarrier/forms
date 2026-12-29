import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { compile } from "../src/picture/gpu";
import { signalNames } from "../src/picture/signals";
import { run } from "../src/studio-run";

const source = name => readFileSync(`src/picture/${name}.stor`, "utf8");
const library = stork + "\n" + source("library");
const compiler = library + "\n" + source("pack");
const scalars = signalNames.map(() => 1);
const signals = scalars.concat(Array.from({ length: 128 }, (_, i) => (i + 1) / 255));
const program = code => library + "\ndef shade ( " + code + " ) raster";

test("Concert reads every FFT bin after the scalar signals and clamps both ends", async () => {
  const { vm } = await runtime();
  const row = run(vm, { program: program("x #f64 256 / #f64 0.5 + spectrum dup high"), width: 128, height: 1, signals });
  for (let i = 0; i < 128; i++) {
    expect([...row.slice(4 * i, 4 * i + 4)]).toEqual([i + 1, i + 1, 255, 255]);
  }
  const pixel = { program: program("#f64 -1 spectrum #f64 0.3 spectrum #f64 1 spectrum"), width: 1, height: 1 };
  expect([...run(vm, { ...pixel, signals })]).toEqual([1, 39, 128, 255]);
  expect([...run(vm, { ...pixel, signals: scalars })]).toEqual([0, 0, 0, 255]);
  expect(() => run(vm, pixel)).toThrow(/spectrum/);
});

test.each([false, true])("spectrum compiles only as a unary Concert sampler (WGSL %s)", async wgsl => {
  const { vm } = await runtime();
  const code = "x spectrum y spectrum high";
  const shader = compile(vm, compiler, code, undefined, wgsl, true);
  expect(shader.ops).toEqual([[128, 0], [151, 0], [129, 0], [151, 0], [150, 0]]);
  expect(shader.source).toContain("clamp(s0 * 128.0, 0.0, 127.0)");
  expect(shader.source).toContain("s1 = " + (wgsl ? "frame." : "") + "music[3 + bin / 4][bin % 4];");
  expect(compile(vm, compiler, "#t spectrum x y", undefined, wgsl, true)).toBeUndefined();
  expect(compile(vm, compiler, "x spectrum x y", undefined, wgsl)).toBeUndefined();
});
