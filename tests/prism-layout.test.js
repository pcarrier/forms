import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler, instantiate } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("layout");
const { bytes, resultKind } = compile(source, signature);
const layout = instantiate(bytes, signature, resultKind);

test.each([
  [390, 844, 3],        // device ratio cap
  [802, 678, 1.25],     // half-pixel rounding
  [1280, 900, 2],       // pixel budget caps the scale below 2
  [3840, 2160, 1],      // even a single device pixel per CSS pixel is too large
])("Prism fits the board and six icons on a %d × %d canvas at %d×", (width, height, ratio) => {
  const left = 5.25, top = -113.5;
  const boxes = [
    [61, 8, width / 2, height * 0.7],
    ...Array.from({ length: 5 }, (_, i) => [width - 63, i * 58.5, 48, 48]),
    [15, 195, 53, 24],
  ];
  const rects = [left, top, width, height, ...boxes.flat()];
  const [w, h, time, padding, ...coords] = layout.prepare({ rects, ratio }).run();
  const scale = Math.min(ratio, 2, Math.sqrt(2_400_000 / (width * height)));
  expect([w, h]).toEqual([Math.round(width * scale), Math.round(height * scale)]);
  expect([time, padding]).toEqual([0, 0]);
  expect(coords).toHaveLength(boxes.length * 4);
  boxes.forEach(([x, y, w, h], i) => {
    const cell = i ? Math.min(w / 4.5, h / 3) : Math.min(w / 11.5, h / 21.1);
    expect(coords[4 * i]).toBeCloseTo((x + w / 2 - left) * scale, 10);
    expect(coords[4 * i + 1]).toBeCloseTo((top + height - y - h / 2) * scale, 10);
    expect(coords[4 * i + 2]).toBeCloseTo(cell * scale, 10);
    expect(coords[4 * i + 3]).toBe(0);
  });
});
