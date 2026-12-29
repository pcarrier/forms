import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { bandReader } from "../src/beats/band";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));

test("compiled spectrogram bands match interpolation and peak selection up to Nyquist", () => {
  for (const count of [128, 1024, 4096]) {
    const reader = bandReader(compile, count);
    const other = bandReader(compile, count);
    const bins = Uint8Array.from({ length: count }, (_, i) => (i * 97 + 13) & 255);
    reader.update(bins);
    other.update(new Uint8Array(count));
    for (let k = 0; k < count; k += 7) {
      const mix = (k % 17) / 17;
      for (const end of [k + mix + 0.01, k + 1, k + 1.01, k + 10.83]) {
        const stop = Math.min(end, count);
        let expected = bins[k] + mix * ((bins[k + 1] ?? bins[k]) - bins[k]);
        for (let i = k + 1; i < stop; i++) expected = Math.max(expected, bins[i]);
        expect(reader.level(k, mix, stop)).toBe(expected);
      }
    }
    expect(reader.level(count - 1, 0.7, count)).toBe(bins[count - 1]);
    expect(other.level(0, 0, count)).toBe(0);
    reader.update(new Uint8Array(count));
    expect(reader.level(0, 0, count)).toBe(0);
  }
});
