import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { compile } from "../src/picture/gpu";
import { signalNames } from "../src/picture/signals";
import { prepare, run } from "../src/studio-run";

const source = name => readFileSync(`src/picture/${name}.stor`, "utf8");
const library = stork + "\n" + source("library");
const compiler = library + "\n" + source("pack");
const scalars = signalNames.map(() => 1);
const signals = scalars.concat(Array.from({ length: 128 }, (_, i) => (i + 1) / 255));
const program = code => library + "\ndef shade ( " + code + " ) raster";

test("Concert reads every FFT bin after the scalar signals and clamps both ends", async () => {
  const { vm } = await runtime();
  const row = run(vm, { program: program("screen-x spectrum dup high"), width: 128, height: 1, signals });
  for (let i = 0; i < 128; i++) {
    expect([...row.slice(4 * i, 4 * i + 4)]).toEqual([i + 1, i + 1, 255, 255]);
  }
  const pixel = { program: program("#f64 -1 spectrum #f64 0.3 spectrum #f64 1 spectrum"), width: 1, height: 1 };
  expect([...run(vm, { ...pixel, signals })]).toEqual([1, 39, 128, 255]);
  expect([...run(vm, { ...pixel, signals: scalars })]).toEqual([0, 0, 0, 255]);
  expect(() => run(vm, pixel)).toThrow(/spectrum/);
});

function spectrum(vm) {
  const setup = [compiler, source("../plot/sliders"), source("controls")].join("\n");
  const preset = source("../concert/spectrum");
  const { program: pixels } = prepare(vm, setup, `{ 'code ${JSON.stringify(preset)} } prepare`);
  return library + "\n" + pixels;
}

test("Spectrum fades through the bottom lamp to a dark grid at silence", async () => {
  const { vm } = await runtime();
  const program = spectrum(vm);
  // At the default gain and row count, each lamp takes about 8.53 FFT units.
  const column = level => run(vm, {
    program, width: 1, height: 100, signals: scalars.concat(Array(128).fill(level / 255)),
  });
  const two = column(18), one = column(9), silent = column(0);
  // The baseline is at pixel 71. Sample the first two lamps above it.
  const brightness = (frame, y) => frame.slice(y * 4, y * 4 + 3).reduce((a, b) => a + b);
  expect(brightness(two, 66)).toBeGreaterThan(300);
  expect(brightness(one, 66)).toBe(brightness(silent, 66));
  expect(brightness(one, 69)).toBeGreaterThan(brightness(two, 69));
  expect(column(8)).toEqual(silent);
  // Include the reflection, ignoring the alpha channel.
  expect(Math.max(...silent.filter((_, i) => i % 4 !== 3))).toBeLessThan(20);
});

test("Spectrum maps all 128 bins from left to right on wide and tall frames", async () => {
  const { vm } = await runtime();
  const program = spectrum(vm);

  // Seven binary patterns give each bin a unique signature. Read a lamp
  // halfway up the frame, above the rippling reflection.
  for (const [width, height] of [[384, 41], [128, 161]]) {
    for (let bit = 1; bit < 128; bit *= 2) {
      const levels = Array.from({ length: 128 }, (_, i) => Number(!!(i & bit)));
      const frame = run(vm, { program, width, height, signals: scalars.concat(levels) });
      const lamps = levels.map((_, i) => {
        const col = Math.floor((i + 0.5) * width / 128);
        const offset = (Math.floor(height / 2) * width + col) * 4;
        return Number(Math.max(...frame.slice(offset, offset + 3)) > 100);
      });
      expect(lamps).toEqual(levels);
    }
  }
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
