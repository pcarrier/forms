import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { createController } from "../src/evaluate";
import { signalNames } from "../src/picture/signals";

const source = path => readFileSync("src/" + path + ".stor", "utf8").trim();
async function concert() {
  const { vm } = await runtime();
  return createController(vm, stork, ["picture/examples", "studio", "concert/stage"].map(source).join("\n"));
}

test("concert follows the audible step and fractional hits, ignoring future notes in the audio queue", async () => {
  const run = await concert();
  const history = [
    [10, 15, 16, 0.125, [["kick", 0], ["hat", 0.0625]]],
    [10.125, 0, 14, 0.25, [["bass", 0]]],
  ];
  const bins = Array(256).fill(0);
  bins[1] = 51;
  bins[4] = 102;
  bins[80] = 204;
  const sample = now => {
    const values = run("signals", { history, bins, now, rate: 48000 });
    expect(values).toHaveLength(signalNames.length);
    return Object.fromEntries(signalNames.map((name, i) => [name, values[i]]));
  };
  expect(sample(9.99)).toMatchObject({ phase: 0, kick: 0, low: 0.2, mid: 0.4, high: 0.8 });
  expect(sample(10)).toMatchObject({ phase: 15 / 16, beat: 3.75, kick: 1, hat: 0, bass: 0 });
  expect(sample(10.0625)).toMatchObject({ phase: 15.5 / 16, hat: 1, bass: 0 });
  expect(sample(10.125)).toMatchObject({ phase: 0, beat: 0, bass: 1 });
  expect(sample(10.25).phase).toBeCloseTo(0.5 / 14);
  expect(sample(10.25).kick).toBeGreaterThan(0);
  expect(sample(10.4).kick).toBe(0);
});

test("concert keeps edits and slider values per shader and restores shared drafts", async () => {
  const run = await concert();
  const programs = { bloom: source("concert/bloom"), tide: source("concert/tide") };
  run("init", programs);
  expect(run("navigate", {})[0]).toBe("bloom");
  run("edit", { code: "kick bass hat" });
  run("choose", { key: "tide" });
  run("adjust", { moon: 0.5 });
  expect(Object.fromEntries(run("share"))).toEqual({ preset: "tide", "v.moon": "0.5" });
  expect(run("choose", { key: "bloom" })[1]).toBe("kick bass hat");
  expect(Object.fromEntries(run("share"))).toEqual({ preset: "bloom", code: "kick bass hat" });
});
