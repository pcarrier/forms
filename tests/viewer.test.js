import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { createController } from "../src/evaluate";
import { prepare, run } from "../src/studio-run";

const read = name => readFileSync("src/" + name + ".stor", "utf8").trim();
const library = [stork, read("picture/library")].join("\n");
const setup = [library, read("picture/pack"), read("plot/sliders"), read("picture/controls")].join("\n");

async function viewer() {
  const { vm } = await runtime();
  const controller = createController(vm, stork, ["picture/examples", "picture/viewer", "studio"].map(read).join("\n"));
  controller("init", { hypnotoad: read("picture/hypnotoad"), tunnel: read("picture/tunnel") });
  return controller;
}

test("100% preserves odd physical dimensions and a fixed frame fits inside fullscreen", async () => {
  const control = await viewer();
  const resolution = (scale, aspect = 0) => control("dimensions", {
    width: 813, height: 473, resolution: String(scale), aspect: String(aspect), full: true,
  });
  expect(resolution(1)).toEqual([813, 473]);
  expect(resolution(0.5)).toEqual([407, 237]);
  expect(resolution(1, 1)).toEqual([473, 473]);
  expect(resolution(1, 2)).toEqual([813, 407]);
  expect(resolution(320, 4 / 3)).toEqual([320, 240]);
  const { vm } = await runtime();
  const { program } = prepare(vm, setup, control("navigate", { preset: "tunnel" })[4]);
  const pixels = run(vm, { program: library + "\n" + program, width: 17, height: 13 });
  expect(pixels.length).toBe(17 * 13 * 4);
});

test("playback crosses the old limit and zero without wrapping", async () => {
  const control = await viewer();
  control("synchronize", { speed: "1", now: 123, time: 12560 });
  expect(control("frame-time", { now: 133 })).toBe(12570);
  control("synchronize", { speed: "-0.5", now: 300, time: 3 });
  expect(control("frame-time", { now: 308 })).toBe(-1);
  const reversed = control("frame-time", { now: 3600300 });
  expect(reversed).toBe(-1799997);
  control("synchronize", { speed: "4", now: 3600300, time: reversed });
  expect(control("frame-time", { now: 3600300 })).toBe(reversed);
  expect(control("frame-time", { now: 3601300 })).toBe(reversed + 4000);
});

test("the scrubber and share links follow signed millisecond timestamps", async () => {
  const control = await viewer();
  control("navigate");
  for (const time of [-90123456, 864000001]) {
    const [low, high] = control("scrub-window", { time });
    expect(low).toBeLessThan(time);
    expect(high).toBeGreaterThan(time);
    control("parameter", { value: time });
    const params = Object.fromEntries(control("share"));
    expect(params.time).toBe(String(time));
    expect(control("navigate", { value: +params.time })[2]).toBe(time);
  }
});

test("shuffle picks declared steps, shares its choices and restores defaults", async () => {
  const control = await viewer();
  const { vm } = await runtime();
  const initial = prepare(vm, setup, control("navigate")[4]);
  control("accept", initial.controls);
  const shuffled = prepare(vm, setup, control("shuffle", { seed: 39 }));
  expect(shuffled.vars).not.toEqual(initial.vars);
  const params = Object.fromEntries(control("share"));
  for (const [name, low, high, step, , value] of shuffled.controls) {
    expect(value).toBeGreaterThanOrEqual(low);
    expect(value).toBeLessThanOrEqual(high);
    expect((value - low) / step).toBeCloseTo(Math.round((value - low) / step));
    expect(+params["v." + name]).toBe(value);
  }
  expect(prepare(vm, setup, control("defaults"))).toEqual(initial);
});

test("instruction readout closes nested and empty quotations in the right place", async () => {
  const control = await viewer();
  const ops = [[-11, 3], [-48, 0.3], [-11, 1], [-3, 0], [-11, 0], [39, 0]];
  expect(control("instructions", [[49, 2], [47, 1], [47, 0]]).trim()).toBe("#u8 2 %49 #u8 1 %47 #u8 0 %47");
  expect(control("instructions", ops).trim()).toBe("[ 0.3 [ #f ] ] [ ] %39");
});
