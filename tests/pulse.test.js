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

test("harmony pulses the original degrees even when the chord root moves", () => {
  const source = '"5...3.1.5...8..." harmony chord';
  for (const [bar, notes] of ["5...3.1.5...8...", "3...8.6.3...6...", "8...6.4.8...4..."].entries()) {
    expect(pulses(source, "chord", notes, bar).join("")).toBe("5...3.1.5...8...");
  }
  expect(pulses(source, "chord", ".5..............")[1]).toBe("chord");
});

test("nested sequence pulses identify the written note even at fractional subdivisions", () => {
  const seq = "[ X [ x x ] . X ] seq kick";
  const single = "X...x.x.....X...";
  expect(pulses(seq, "kick", single).join("")).toBe("Xxx.X");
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
  expect(pulses(slow, "chord", "1...")).toEqual(["1", "", ".", ""]);
  expect(pulses(slow, "chord", "2.3.", 1)).toEqual(["2", "", "3", ""]);
  const fast = "[ 1 5 ] two fast four every [ rev ] when bass";
  expect(pulses(fast, "bass", "1515", 2)).toEqual([..."1515"]);
  expect(pulses(fast, "bass", "5151", 3)).toEqual([..."5151"]);
  expect(pulses(fast, "bass", "3131", 3)).toEqual(["bass", "bass", "bass", "bass"]);
});

test("query markers pulse fractional onsets and both members of a simultaneous chord", () => {
  const source = "[ [ 1 3 5 ] [ 8 . ] ] stack harmony pluck";
  const steps = sourceSteps(source, [{
    voice: "pluck", live: true, notes: "6....8.....3....",
    markers: [[0, "6"], [0, "6"], [1 / 3, "8"], [2 / 3, "3"]],
  }], 3);
  expect(steps[0].map(([i]) => source[i])).toEqual(["1", "8"]);
  expect(steps[5.333333]).toEqual([[source.indexOf("3"), 1]]);
  expect(steps[10.666667]).toEqual([[source.indexOf("5"), 1]]);
});

test("a rest in a triplet gets a fractional cursor without a musical onset", () => {
  const code = "[ x . X ] seq kick";
  const steps = sourceSteps(code, [{ voice: "kick", notes: "x..........X....", markers: [[0, "x"], [2 / 3, "X"]], live: true }], 0);
  expect(steps[5.333333]).toEqual([[code.indexOf("."), 1]]);
  expect(steps[10.666667]).toEqual([[code.indexOf("X"), 1]]);
});

test("the last step uses its own bar until the scheduled downbeat, even when the preview finishes early", async () => {
  const { barDisplay } = await import("../src/beats/player");
  const display = barDisplay(), drawn = [];
  const paint = message => display.show(() => drawn.push(message));
  paint("bar 0");
  display.defer();
  paint("bar 1");
  const reveal = display.downbeat();
  paint("preview 2");
  expect(drawn).toEqual(["bar 0"]);
  reveal();
  paint("step 0");
  expect(drawn).toEqual(["bar 0", "bar 1", "preview 2", "step 0"]);

  display.defer();
  paint("bar 2");
  const stale = display.downbeat();
  display.cancel();
  paint("new piece");
  stale();
  expect(drawn.slice(4)).toEqual(["new piece"]);
});
