import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { program, readFrame } from "../src/beats/score";

const source = name => readFileSync("src/beats/" + name + ".stor", "utf8").trim();
const parts = name => source(name).split(/\n\n+/);
const prelude = [stork, source("notebook"), ...parts("library")];
const sound = [source("perform"), ...parts("sound"), ...parts("plots")];
// One simultaneous strike on each channel exposes the actual audio commands.
const audition = ' "X..." four-times kick "X..." four-times snare "X..." four-times hat' +
  ' "1..." four-times bass "1..." four-times pluck "1..." four-times chord "X..." four-times air';

async function render() {
  const vm = await runtime();
  return (code, bar = 0, extra = [], inspecting = false) => {
    const lines = [...prelude, ...code.split(/\n\n+/), ...sound, ...extra];
    vm.deFault();
    vm.recv("[ [ ] [ ] [ ] ] %12", 1);
    vm.advance(2);
    vm.recv(program(lines, bar, inspecting));
    vm.advance(500000);
    const [, status, , , error, , stack] = vm.snapshot();
    if (status[1] !== "HALT") throw Error(error[1] || "instruction limit");
    const { score, results } = readFrame(stack, lines.length, inspecting);
    const patterns = Object.fromEntries(results.flatMap(result => result.patterns));
    return { ...patterns, score, results };
  };
}

test("techno evolves across 48 bars and brings the drum fills back on time", async () => {
  const run = await render(), code = source("techno");
  const bars = Array.from({ length: 48 }, (_, bar) => run(code, bar));
  expect(new Set(bars.map(b => b.pluck + b.bass + b.hat + b.snare)).size).toBe(48);
  expect(run(code, 48).score.steps).toEqual(bars[0].score.steps);
  for (const [i, bar] of bars.entries()) {
    expect(bar.score.bpm).toBe(134);
    expect(bar.score.seconds).toBeCloseTo(15 / 134);
    if (i < 16 || (i >= 32 && i < 47)) expect(bar.kick).toBe("X...".repeat(4));
    if (i >= 16 && i < 32) expect(bar.kick + bar.bass).toBe(".".repeat(32));
    expect(bar.pluck.replaceAll(".", "")).toHaveLength(5);
    if (i < 8) expect(bar.hat !== bars[0].hat).toBe(i % 4 === 3);
    if (i < 8) expect(bar.snare !== bars[0].snare).toBe(i % 8 === 7);
    for (const [step, hits] of bar.score.steps.entries()) {
      const voices = [bar.kick, bar.snare, bar.hat, bar.bass, bar.pluck, bar.chord, bar.air];
      expect(hits.length).toBe(voices.filter(pattern => pattern[step] !== ".").length);
    }
  }
});

test("glass crosses bar lines and dub answers every other bar", async () => {
  const run = await render(), dub = source("dub"), glass = source("glass");
  const phrase = "1..5.3..7..8.";
  expect(run(glass).pluck + run(glass, 1).pluck).toBe(phrase.repeat(3).slice(0, 32));
  expect(run(dub).bass).not.toBe(run(dub, 1).bass);
  expect(run(dub).bass).toBe(run(dub, 2).bass);
});

test("one-word arrangements expand to the same evolving phrases", async () => {
  const run = await render();
  for (const name of ["techno", "dub", "glass"]) {
    for (const bar of [0, 1, 7, 23, 47]) {
      expect(run(name, bar).score).toEqual(run(source(name), bar).score);
    }
  }
  expect(run("techno seven rotating-arp").pluck.replaceAll(".", "")).toHaveLength(7);
  expect(run("dub five shimmer").hat.replaceAll(".", "")).toHaveLength(5);
  expect(run("techno hush").score.steps.flat()).toEqual([]);
  const changed = run("techno", 0, ["'hat mute 'pluck three '8 hit"]);
  expect(changed.hat).toBe(".".repeat(16));
  expect(changed.pluck[2]).toBe("8");
});

test("the editable STORM evaluator captures values, definitions and inline output", async () => {
  const run = await render();
  const bar = run(source("techno"), 2, ["{ square-it ( dup * ) } enter", "bar square-it"]);
  expect(bar.results.at(-1).text).toBe("#u32 4");
  expect(bar.results[prelude.length].text).toBe("134 bpm · A B C D E F G A");
  expect(bar.results[prelude.length + 1].text).toBe("A A [F] D");
  expect(bar.results.filter(r => r.patch)).toHaveLength(7);
  expect(run("techno", 2, ["bar"], true).score.steps.flat()).toEqual([]);
});

test("Form scales tune both melodic voices, including custom step intervals", async () => {
  const run = await render();
  const pitches = code => run("'kit two set " + code + ' "1...8..." twice pluck').score.steps;
  const minor = pitches("A minor");
  expect(pitches('A "2122122" scale')).toEqual(minor);
  expect(pitches("Fs major")).toEqual(pitches("Gb major"));
  expect(minor[0][0][0].pitch).toBe(440);
  expect(minor[4][0][0].pitch).toBe(880);
  expect(pitches("C major")[0][0][0].pitch).toBeCloseTo(523.25);
  expect(run('A minor "1..." four-times bass').score.steps[0][0][0].pitch).toBe(55);
  expect(run("D dorian").results[prelude.length].text).toBe("D E F G A B C D");
  expect(() => run('A "012" scale')).toThrow("scale steps");
  expect(() => run('"109" progression')).toThrow("degrees");
});

test("STORM compiles oscillators, filters, envelopes and accents", async () => {
  const run = await render();
  const [kick, snare, hat, bass] = run("techno" + audition).score.steps[0];
  expect(kick[0]).toMatchObject({ wave: "sine", pitch: 52, start: 197.6, level: 0.32 });
  expect(snare[3]).toMatchObject({ wave: "noise", filter: "bandpass", cutoff: 3200 });
  expect(hat[0].duration).toBeCloseTo(0.22);
  expect(bass[0].hold).toBeCloseTo(0.56 * 15 / 134);
  const edit = "'pluck-sound layers saw #u32 800 lowpass #f64 0.1 gain #u32 90 ms mix set";
  expect(run("techno" + audition, 0, [edit]).score.steps[0][4][0]).toMatchObject({
    wave: "sawtooth", filter: "lowpass", duration: 0.09,
  });
  expect(() => run("techno", 0, [edit.replace("0.1", "1.5")])).toThrow("level");
  expect(() => run("techno", 0, [edit.replace("90 ms", "90 hold #u32 90 ms")])).toThrow("Duration");
});

test("failed edits are isolated from later bars and browser bindings stay off", async () => {
  const run = await render();
  expect(() => run('"." kick')).toThrow("16 steps");
  expect(() => run("zero bpm")).toThrow("bpm");
  expect(() => run('"bad" js')).toThrow(/JavaScript/);
  expect(() => run('"/" fetch')).toThrow(/fetch/);
  expect(() => run("[ #t ] [ ] while")).toThrow("instruction limit");
  expect(() => run("[")).toThrow();
  expect(run('"X..." four-times kick').kick).toBe("X...".repeat(4));
});

test("the three sound palettes automate timbre, harmony and stereo space", async () => {
  const run = await render();
  const techno = run("techno" + audition).score.steps[0];
  expect(techno[3][1]).toMatchObject({ wave: "sawtooth", target: 128, resonance: 5.2 });
  expect(run("techno" + audition, 7).score.steps[0][3][1].cutoff).toBeGreaterThan(techno[3][1].cutoff);
  const chord = key => run(key + ' "1..." four-times chord').score.steps[0][0];
  expect(chord("A minor")[1].pitch).toBeCloseTo(220 * 2 ** (3 / 12));
  expect(chord("A major")[1].pitch).toBeCloseTo(220 * 2 ** (4 / 12));
  expect(chord("A major")[2].pitch).toBeCloseTo(220 * 2 ** (7 / 12));
  const dub = run("dub" + audition).score;
  const [direct, left, right] = dub.steps[0][4];
  expect(left.delay).toBeCloseTo(dub.seconds * 3);
  expect(right.delay).toBeCloseTo(dub.seconds * 6);
  expect(left.pan * right.pan).toBeLessThan(0);
  expect(direct.level).toBeGreaterThan(left.level);
  expect(left.level).toBeGreaterThan(right.level);
  const glass = run("glass" + audition).score.steps[0];
  expect(glass[4].map(l => l.pitch)).toContainEqual(expect.closeTo(440 * 2 ** (3 / 12) * 2.756));
  expect(glass[5][0]).toMatchObject({ attack: 0.46, duration: 2.84 });
  expect(glass[6][0].room).toBeGreaterThan(0.5);
});

test("the notebook computes loops, active tracks, standalone strips and envelope geometry", async () => {
  const run = await render();
  const bar = run("techno", 3, ["four loop", "'hat mute", '"13" five euclid']);
  expect(bar.score.next).toBe(0);
  expect(run("techno", 4).score.next).toBe(5);
  const hats = bar.results.flatMap(r => r.patterns).filter(([voice]) => voice === "hat");
  expect(hats.map(([, , live]) => live)).toEqual([false, true]);
  expect(bar.results.at(-1).patterns[0]).toEqual(["pattern", expect.any(String), false]);
  const { label, lines } = bar.score.shapes.get("kick");
  expect(label).toBe("sine + triangle + noise · 340 ms");
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/^0,29 [\d, ]+ 240,29$/);
});

test("the master block supplies a symmetric transfer and a fading stereo impulse", async () => {
  const run = await render();
  const { transfer, seconds, reflections } = run("techno").score.master;
  expect(transfer[64]).toBe(0);
  expect(transfer[96]).toBe(0.5);
  expect(transfer[128]).toBeCloseTo(0.75 + 0.25 * Math.tanh(1));
  expect(transfer[0]).toBe(-transfer[128]);
  expect(seconds).toBe(2);
  expect(reflections[0]).toBe(0);
  expect(reflections[64]).toBe(0.125);
  expect(reflections[128]).toBe(0);
});
