import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { HALT } from "../wat/runtime.js";
import { unpack } from "../src/sap";
import { barStepLimit, createReader } from "../src/beats/score";
import { createWorkspace } from "../src/beats/session";

const source = name => readFileSync("src/beats/" + name + ".stor", "utf8");
const library = source("library");
const vm = await runtime();
function run(code, bar = 0) {
  vm.vm.init();
  vm.recv(stork + "\n" + library + "\n{ bar #u32 " + bar + " } enter " + code);
  vm.advance(barStepLimit);
  const [status, error, stack] = JSON.parse(vm.vm.result(0));
  if (status[1] !== "HALT") throw Error(error[1] || "instruction limit");
  expect(stack).toHaveLength(2);
  return unpack(stack[1], true);
}
const query = (expression, from, until) => run(expression + " #f64 " + from + " #f64 " + until + " query");

test("a custom quotation reads absolute query bounds and may emit a note ending outside them", () => {
  const pattern = '[ [ ] [ ] from rpush until #f64 0.25 + rpush "x" rpush rpush ] pattern';
  expect(query(pattern, 0.25, 0.75)).toEqual([[0.25, 1, "x"]]);
  expect(query(pattern, 0.5, 0.5)).toEqual([]);
  expect(run(pattern + " bar-events", 4)).toEqual([[4, 5.25, "x"]]);
  expect(run(pattern + " pattern-value?")).toBe(true);
  expect(run('"x" pattern-value?')).toBe(false);
});

test("nested subdivisions are exact, and adjacent windows neither duplicate nor lose hits", () => {
  const pattern = "[ 1 [ 2 3 ] 4 ] seq";
  expect(query(pattern, 0, 1)).toEqual([
    [0, 1/3, "1"], [1/3, 1/2, "2"], [1/2, 2/3, "3"], [2/3, 1, "4"],
  ]);
  expect(query(pattern, 0.5, 0.5)).toEqual([]);
  expect(query(pattern, 1/3, 1.5)).toEqual([
    ...query(pattern, 1/3, 2/3), ...query(pattern, 2/3, 1.5),
  ]);
});

test("stack accepts pattern values and places simultaneous notes in source order", () => {
  const pat = "[ ] [ 1 . 2 ] seq rpush [ 3 4 ] seq rpush stack";
  expect(query(pat, 0, 1)).toEqual([
    [0, 1/3, "1"], [0, 0.5, "3"], [0.5, 1, "4"], [2/3, 1, "2"],
  ]);
  const score = run("{ } " + pat + " pluck");
  expect(score.pluck.events).toEqual(query(pat, 0, 1));
  expect(score.pluck.line).toBe("3.......4..2....");
  expect(score.preview.pluck).toEqual(score.pluck);
});

test("alt, fast, slow, reverse and shift transform the source intervals", () => {
  const clocks = "[ [ 1 . ] [ . 2 ] ] alt two fast";
  expect(query(clocks, 0, 1)).toEqual([[0, 0.25, "1"], [0.75, 1, "2"]]);
  expect(query(clocks + " rev one shift", 0, 1)).toEqual([
    [0.6875, 0.9375, "1"], [0.9375, 1.1875, "2"],
  ]);
  const slow = "[ 1 2 3 4 5 ] five slow";
  for (let bar = 0; bar < 15; bar++) {
    expect(run(slow + " bar-events", bar)).toEqual([[bar, bar + 1, String(bar % 5 + 1)]]);
  }
  // (29 / 7) * 7 would be 29.000000000000004.
  expect(run("[ 1 2 3 4 5 6 7 ] seven slow bar-events", 29)).toEqual([[29, 30, "2"]]);
});

test("pattern clocks support sparse slow notes and dense subdivisions beyond 64", () => {
  expect(run("[ 1 ] #u32 128 slow bar-events", 128)).toEqual([[128, 256, "1"]]);
  expect(run("[ 1 ] #u32 128 slow bar-events", 129)).toEqual([]);
  expect(run("{ } [ x x ] #u32 64 fast kick").kick.events).toHaveLength(128);
});

test("seeded thinning makes identical decisions across bar boundaries and partial queries", () => {
  const source = "[ X x x ] three fast seven #u32 45 degrade";
  const bars = query(source, 0.2, 2.8);
  expect(bars).toEqual([...query(source, 0.2, 1.2), ...query(source, 1.2, 2.8)]);
  expect(bars).not.toEqual(query("five seed! " + source, 0.2, 2.8));
});

test("harmony follows the absolute event bar and hit preserves unrelated fractional onsets", () => {
  const music = '{ } "15" progression [ 1 3 5 ] seq harmony';
  expect(query(music + " nip", 0, 2).map(event => event[2])).toEqual(["1", "3", "5", "5", "7", "2"]);
  const before = run(music + " bass", 1).bass.events;
  const after = run(music + ' bass \'bass six "4" hit', 1).bass.events;
  expect(after).toEqual([before[0], [1 + 5/16, 1 + 6/16, "4"], before[2]]);
  expect(run(music + ' bass \'bass six "." hit', 1).bass.events).toEqual([before[0], before[2]]);
});

test("invalid events, wrong voices and reversed windows fault clearly", () => {
  const event = body => run("[ [ [ " + body + " ] ] ] pattern bar-events");
  expect(() => event('#f64 1 #f64 2 "x"')).toThrow("query window");
  expect(() => event('#f64 0 #f64 nan "x"')).toThrow("end it later");
  expect(() => event('#f64 0 #f64 0 "x"')).toThrow("end it later");
  expect(() => event('zero #f64 1 "x"')).toThrow("#f64");
  expect(() => event('#f64 0 #f64 1 "xx"')).toThrow("1–8");
  expect(() => run("[ [ ] [ ] ] pattern bar-events")).toThrow("one vector");
  expect(() => run("{ } [ [ x ] [ 1 ] ] stack bass")).toThrow("notes 1–8");
  expect(() => query("[ x ] seq", 1, 0)).toThrow("ordered");
});

const setup = [stork, source("notebook"), library, source("sound"), source("perform"), source("plots")];
const workspace = createWorkspace((await runtime()).vm, source("workspace"), setup, {});
const read = createReader((await runtime()).vm, stork, source("score"));
const adsr = "#u32 200 #u32 400 #f64 0.6 #u32 800 adsr";
function play(pattern, envelope = adsr, bar = 0) {
  const lines = [...setup, `A minor ${pattern} pluck
    'pluck-sound layers sine #f64 0.2 gain ${envelope} mix set 'patch 'pluck set`];
  vm.vm.init();
  vm.recv(workspace.call("compile", { lines, bar, inspecting: false }));
  vm.advance(barStepLimit);
  if (vm.vm.status() !== HALT) throw Error(vm.vm.error() || "instruction limit");
  const { score, results } = read(vm.vm.result(0), lines.length);
  return { hits: score.steps.flat(2), preview: results.at(-1).plot.patch };
}

test("ADSR sustains through the gated span, then releases to zero in the plot and score", () => {
  const { hits, preview } = play("[ 1 1 ] seq", adsr + " #f64 0.9 gate");
  expect(hits[0].gain).toEqual([
    { mode: "set", seconds: 0, value: 0 },
    { mode: "linear", seconds: 0.2, value: 0.2 },
    { mode: "linear", seconds: expect.closeTo(0.6), value: 0.12 },
    { mode: "set", seconds: 0.9, value: 0.12 },
    { mode: "linear", seconds: expect.closeTo(1.7), value: 0 },
  ]);
  expect(hits[0].duration).toBe(hits[0].gain.at(-1).seconds);
  expect(preview).toEqual([hits[0]]);
});

test("simultaneous copies of a note can release during attack, decay or sustain independently", () => {
  const { hits } = play("[ [ 1 ] [ 1 . . . ] [ 1 . . . . . . . . . . . . . . . ] ] stack");
  expect(hits.map(hit => hit.gain.at(-2).seconds)).toEqual([2, 0.5, 0.125]);
  expect(hits.map(hit => hit.gain.at(-2).value)).toEqual([0.12, expect.closeTo(0.14), 0.125]);
  expect(hits.map(hit => hit.gain.length)).toEqual([5, 4, 3]);
});

test("strings use one swung step per hit and a second one-shot layer keeps its own duration", () => {
  const { hits, preview } = play('#u32 60 swing ".11............."',
    adsr + " mix triangle #f64 0.1 gain #u32 320 ms");
  expect(hits.map(hit => hit.duration)).toEqual([0.9, 0.32, expect.closeTo(0.95), 0.32]);
  expect(preview).toEqual(hits.slice(0, 2));
});

test("instant settings keep a short ramp and exact gate boundaries have no duplicate points", () => {
  const instant = play('"1"', "zero zero #f64 0.5 zero adsr").hits[0];
  expect(instant.gain.map(point => point.seconds)).toEqual([0, 0.001, 0.002, 0.125, 0.126]);
  const exact = "#u32 125 #u32 125 #f64 0.5 #u32 125 adsr";
  expect(play('"1"', exact).hits[0].gain.map(point => point.seconds)).toEqual([0, 0.125, 0.25]);
  expect(play("[ 1 ] eight fast", exact).hits[0].gain.map(point => point.seconds))
    .toEqual([0, 0.125, 0.25, 0.375]);
});

test("a slow note interpolates both sides of an odd swung bar and only strikes once", () => {
  const pattern = "five sixteen meter #u32 60 swing [ 1 1 ] three slow";
  // The bar lasts 625 ms. Its halfway point lands halfway through the 150 ms third step.
  const first = play(pattern), second = play(pattern, adsr, 1), third = play(pattern, adsr, 2);
  expect(first.hits[0].duration).toBeCloseTo(0.625 + 0.325 + 0.8);
  expect(second.hits[0].delay).toBeCloseTo(0.075);
  expect(second.hits[0].duration).toBeCloseTo(0.625 * 2 - 0.325 + 0.8);
  expect(third.hits).toEqual([]);
  expect(third.preview[0].duration).toBeCloseTo(0.15 + 0.8);
});

test("ADSR accepts per-hit gates and can ring across several bars", () => {
  const { hits } = play("[ 1 1 ] seq", adsr + " [ #f64 0.5 #f64 1 ] per-hit gate");
  expect(hits.map(hit => hit.duration)).toEqual([1.3, 1.8]);
  expect(play("[ 1 ] two slow", adsr + " #f64 0.8 gate").hits[0].duration).toBe(4);
  expect(play("[ 1 ] two slow").hits[0].duration).toBe(4.8);
  const { hits: [drone], preview } = play("[ 1 ] eight slow");
  expect(drone.gain.at(-2).seconds).toBe(16);
  expect(drone.duration).toBe(16.8);
  expect(preview).toEqual([drone]);
  expect(() => play('"1"', "#u32 250 ms one gate")).toThrow("Use adsr with gate");
  expect(() => play('"1"', adsr + " zero gate")).toThrow("gate fraction");
  expect(() => play('"1"', adsr.replace("0.6", "1.1"))).toThrow("sustain level");
  expect(() => play('"1"', adsr.replace("#u32 400", "#i32 -1"))).toThrow("ADSR times");
  expect(() => play('"1"', adsr.replace("#u32 800", "#f64 inf"))).toThrow("ADSR times");
});
