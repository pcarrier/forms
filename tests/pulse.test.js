import { expect, test } from "vitest";
import { sourceSteps } from "../src/beats/pulse";

function pulses(source, voice, notes, bar = 0) {
  const steps = sourceSteps(source, [{ voice, notes, live: true }], bar);
  return Array.from(notes, (_, i) => {
    const [at, length] = steps[i]?.[0] ?? [];
    return at === undefined ? "" : source.slice(at, at + length);
  });
}

test("source pulses align independent voices and repeated or odd-length patterns", () => {
  const source = '#c "🦋 kick"\n"X..x" twice kick \'x.X hat';
  expect(pulses(source, "kick", "X..xX..x")).toEqual([..."X..xX..x"]);
  expect(pulses(source, "hat", "Xx.Xx.Xx", 1)).toEqual([..."Xx.Xx.Xx"]);
  const steps = sourceSteps(source, [
    { voice: "kick", notes: "X..xX..x", live: true }, { voice: "hat", notes: "x.Xx.Xx.", live: true },
  ], 0);
  expect(steps[0].map(([at]) => source[at])).toEqual(["X", "x"]);
});

test("nested sequence pulses identify the written note even at fractional subdivisions", () => {
  const seq = "[ X [ x x ] . X ] seq kick";
  const single = "X...x.x.....X...";
  expect(pulses(seq, "kick", single)).toEqual([...single].map(note => note === "." ? "" : note));
  const alt = '[ [ X . ] [ x X x ] ] alt kick';
  const hits = sourceSteps(alt, [{ voice: "kick", notes: "x....X.....x....", live: true }], 1);
  expect(hits[5]).toEqual([[alt.lastIndexOf("X"), 1]]);
  expect(pulses('[ [ X X ] [ . x ] ] stack kick', "kick", "X...x...")).toEqual(["X", "", "", "", "x", "", "", ""]);
});

test("computed or changed patterns pulse the voice only on hits, never comments, inactive parts or quoted code", () => {
  expect(pulses('"X.x." one shift kick', "kick", "X.x.")).toEqual(["kick", "", "kick", ""]);
  expect(pulses('"X.x." kick', "kick", "x..x")).toEqual(["kick", "", "", "kick"]);
  expect(pulses('#c [ "x" kick ] [ "x" kick ] drop', "kick", "x")).toEqual([""]);
  expect(sourceSteps('"x" kick', [{ voice: "kick", notes: "x", live: false }], 0)).toEqual([]);
});

test("slowed, compressed and reversed phrases use the source positions for this bar", () => {
  const slow = "[ 1 . 2 3 ] two slow chord";
  expect(pulses(slow, "chord", "1...")).toEqual(["1", "", "", ""]);
  expect(pulses(slow, "chord", "2.3.", 1)).toEqual(["2", "", "3", ""]);
  const fast = "[ 1 5 ] two fast four every [ rev ] when bass";
  expect(pulses(fast, "bass", "1515", 2)).toEqual([..."1515"]);
  expect(pulses(fast, "bass", "5151", 3)).toEqual([..."5151"]);
  expect(pulses(fast, "bass", "3131", 3)).toEqual(["bass", "bass", "bass", "bass"]);
});
