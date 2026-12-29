import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { unpack } from "../src/sap";
import { barStepLimit } from "../src/beats/score";

const library = readFileSync("src/beats/library.stor", "utf8");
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

test("invalid events, wrong voices, excessive density and reversed windows fault clearly", () => {
  const event = body => run("[ [ [ " + body + " ] ] ] pattern bar-events");
  expect(() => event('#f64 1 #f64 2 "x"')).toThrow("query window");
  expect(() => event('#f64 0 #f64 nan "x"')).toThrow("end it later");
  expect(() => event('#f64 0 #f64 0 "x"')).toThrow("end it later");
  expect(() => event('zero #f64 1 "x"')).toThrow("#f64");
  expect(() => event('#f64 0 #f64 1 "xx"')).toThrow("1–8");
  expect(() => run("[ [ ] [ ] ] pattern bar-events")).toThrow("one vector");
  expect(() => run("{ } [ [ x ] [ 1 ] ] stack bass")).toThrow("notes 1–8");
  expect(() => run("{ } [ x x ] #u32 64 fast kick")).toThrow("64 hits");
  expect(() => query("[ x ] seq", 1, 0)).toThrow("ordered");
});
