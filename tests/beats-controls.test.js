import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { HALT } from "../wat/runtime.js";
import { createWorkspace } from "../src/beats/session";
import { barStepLimit, createReader } from "../src/beats/score";

const source = name => readFileSync("src/beats/" + name + ".stor", "utf8").trim();
const blocks = name => source(name).split(/\n\n+/);
const setup = [stork, source("../plot/sliders") + "\n" + source("notebook"), ...blocks("library"),
  ...blocks("sound"), source("perform"), ...blocks("plots"), ...blocks("lyrics")];
const workspace = createWorkspace((await runtime()).vm, source("workspace"), setup, {});
const read = createReader((await runtime()).vm, stork, source("score"));
const music = await runtime();

function render(code, bar = 0) {
  const lines = [...setup, code];
  music.vm.init();
  music.recv(workspace.call("compile", { lines, bar, inspecting: false }));
  music.advance(barStepLimit);
  if (music.vm.status() !== HALT) throw Error(music.vm.error() || "instruction limit");
  return read(music.vm.result(0), lines.length);
}

test("per-step crosses bar lines while per-hit skips rests and counts each voice from zero", () => {
  const code = `A minor ".1.1...1..1...1." pluck
    'pluck-sound layers saw
      [ #u32 220 #u32 800 #u32 1600 ] per-step lowpass
      [ #f64 -0.5 #f64 0.5 ] per-hit pan
      [ #f64 0.1 #f64 0.2 ] per-hit gain #u32 140 ms mix set`;
  for (const bar of [0, 1, 7, 0]) {
    const hits = render(code, bar).score.steps.flat(2);
    expect(hits.map(hit => hit.cutoff[0].value)).toEqual(
      [1, 3, 7, 10, 14].map(step => [220, 800, 1600][(bar * 16 + step) % 3]));
    expect(hits.map(hit => hit.pan)).toEqual([-0.5, 0.5, -0.5, 0.5, -0.5]);
    expect(hits.map(hit => hit.gain[1].value)).toEqual([0.1, 0.2, 0.1, 0.2, 0.1]);
  }
});

test("different layers share a clock and echo each hit at its own level", () => {
  const { score } = render(`sixteen four meter "X" hat
    'hat-sound layers
      noise [ #u16 80 #u16 96 ] per-step ms [ #f64 0.2 #f64 0.1 ] per-hit gain echoes
      sine #u32 100 ms [ #u32 60 #u32 90 ] per-hit pitch #f64 0.01 gain mix set`);
  expect(score.steps).toHaveLength(64);
  score.steps.forEach(([[first, echo, repeat, sine]], i) => {
    const level = i % 2 ? 0.1 : 0.2;
    expect(first.duration).toEqual(i % 2 ? 0.096 : 0.08);
    expect(first.gain[1].value).toBe(level);
    expect(echo.gain[1].value).toBeCloseTo(level * 0.42);
    expect(repeat.gain[1].value).toBeCloseTo(level * 0.42 * 0.48);
    expect(sine.pitch[0].value).toEqual(i % 2 ? 90 : 60);
  });
});

test("controls preserve advancing syllables and supply the silent instrument preview", () => {
  const patch = `'chord-sound layers saw "one two three" sing
    [ #u32 5 #u32 20 ] per-hit vibrato #f64 0.1 gain #u32 200 ms mix set 'patch 'chord set`;
  const { score } = render('A minor "1.1...1........." chord ' + patch);
  expect(score.steps.flat(2).map(({ voice }) => [voice.lyric, voice.vibrato]))
    .toEqual([["one", 5], ["two", 20], ["three", 5]]);
  const silent = render("A minor " + patch);
  expect(silent.score.steps.flat()).toHaveLength(0);
  expect(silent.results.at(-1).plot.patch[0].voice.vibrato).toBe(5);
});

test("control vectors are nonempty, numeric and subject to existing patch limits", () => {
  const line = control => `"X" kick 'kick-sound layers sine ${control} gain #u32 90 ms mix set`;
  expect(() => render(line("[ ] per-step"))).toThrow("nonempty control vector");
  expect(() => render(line("[ #f64 0.1 'oops ] per-hit"))).toThrow("need numbers");
  expect(() => render(line("[ #f64 0.1 #f64 0.6 ] per-hit"))).toThrow("level");
});
