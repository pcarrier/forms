import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { HALT } from "../wat/runtime.js";
import { sourceSteps } from "../src/beats/pulse";
import { assignSlots, continueNotes, createWorkspace, noteTrail } from "../src/beats/session";
import { barStepLimit, createReader } from "../src/beats/score";

const source = name => readFileSync("src/beats/" + name + ".stor", "utf8").trim();
const parts = name => source(name).split(/\n\n+/);
const prelude = [stork, source("../plot/sliders") + "\n" + source("notebook"), ...parts("library"), ...parts("sound"),
  source("perform"), ...parts("plots"), ...parts("lyrics")];
const readFrame = createReader((await runtime()).vm, stork, source("score"));
const cursorVM = await editor();
function spectrogramCursor(plot, x, y, width, height) {
  const { bands } = plot.spectrum;
  const [time, row] = cursorVM.call("spectrogram-cursor", {
    x, y, width, height, offset: plot.scan.offset, duration: plot.scan.duration, bands: bands.length,
  });
  return time + bands[row].label;
}
const starter = parts("blank").slice(1);
const techno = source("techno");
const point = (mode, seconds, value) => ({ mode, seconds, value });
// One simultaneous strike on each channel exposes the actual audio commands.
const audition = ' "X..." four-times kick "X..." four-times snare "X..." four-times hat' +
  ' "1..." four-times bass "1..." four-times pluck "1..." four-times chord "X..." four-times air';

async function render() {
  const vm = await runtime();
  const ws = await editor();
  return (code, bar = 0, extra = [], inspecting = false, settings = {}) => {
    const lines = [...prelude, ...code.split(/\n\n+/), ...extra];
    vm.vm.init();
    vm.recv(ws.call("compile", { lines, bar, inspecting, ...settings }));
    vm.advance(barStepLimit);
    const result = vm.vm.result(0);
    if (vm.vm.status() !== HALT) throw Error(JSON.parse(result)[1][1] || "instruction limit");
    const { score, results, words, controls } = readFrame(result, lines.length, inspecting);
    const patterns = Object.fromEntries(results.flatMap(result => result.patterns).map(p => [p.voice, p.notes]));
    const plots = Object.fromEntries(results.filter(r => r.plot).map(r => [r.plot.voice, r.plot]));
    return { ...patterns, score, results, words, plots, controls };
  };
}

async function editor() {
  const { vm } = await runtime();
  return createWorkspace(vm, source("workspace"), prelude, { techno: parts("techno"), dub: parts("dub") });
}

const command = (commands, name) => commands.find(([type]) => type === name)?.slice(1);
function page(commands) {
  const [name, rows] = command(commands, "page");
  const lines = [];
  rows.forEach(([index, text, view], i) => {
    expect(view[2][1]).toContain("Run Block " + (i + 1));
    expect(view[3][1]).toEqual(expect.arrayContaining(["fold", "aria-expanded", "false"]));
    expect(view[4][1]).toContain("hidden");
    lines[index] = text;
  });
  return { name, rows, lines };
}
const navigate = (ws, requested = "techno", params = {}) =>
  ws.event("navigate", { requested, params, hash: "#" + new URLSearchParams({ requested, ...params }) });
const change = (ws, index, value) => ws.event("input", { index, value });
const info = { clock: { offsets: [0, 0.125], start: 0.025, ahead: 0.09, repeat: 0.035 }, prev: 0, bar: "bar 0", tempo: "134 bpm", next: 1 };

test("slider bindings keep their numeric type across blocks and reset when a declaration changes", async () => {
  const run = await render(), index = prelude.length;
  const piece = `[ tempo 40 240 1 bpm ] #u32 120 slider
[ shuffle 50 70 1 ] #u32 54 slider

tempo bpm A minor shuffle swing

[ offset -8 8 1 ] #i32 -2 slider
offset`;
  const settings = { "slider-values": { tempo: 135, shuffle: 61, offset: -3 } };
  const { controls, results, score } = run(piece, 0, [], false, settings);
  expect(score.bpm).toBe(135);
  expect(results.at(-1).text).toBe("#i32 -3");
  expect(controls.sliders.map(([i, rows]) => [i, rows.map(row => row[0])]))
    .toEqual([[index, ["tempo", "shuffle"]], [index + 2, ["offset"]]]);
  const row = controls.sliders[0][1][0];
  expect(row.slice(0, 6)).toEqual(["tempo", 40, 240, 1, "bpm", 135]);
  const changed = run(piece.replace("120 slider", "96 slider"), 0, [], false,
    { ...settings, "slider-bindings": { tempo: row[6] } });
  expect(changed.score.bpm).toBe(96);
  expect(() => run(piece + "\n\n[ tempo 1 4 1 ] #u32 3 slider")).toThrow("Duplicate slider");
  expect(() => run("[ level 0 1 0.5 ] #f64 0.1 slider")).toThrow("on a step");
});

test("live sliders coalesce rapid input, keep drafts and use the audio clock for tempo changes", async () => {
  const ws = await editor(), index = prelude.length;
  const controls = [[index, [["cutoff", 0, 100, 1, "Hz", 20, "original"]]]];
  const ready = (batch, value, clock = info.clock) => {
    const sliders = structuredClone(controls);
    sliders[0][1][0][5] = value;
    return ws.event("resolved", { id: command(batch, "render")[0], info: { ...info, sliders, clock } });
  };
  const adjust = value => ws.event("slider", { key: "cutoff", value });
  expect(command(ready(navigate(ws), 20), "sliders")[0][0][0]).toBe(index);
  change(ws, index, "unfinished");
  ws.event("play");
  const first = adjust(45);
  expect(command(first, "render")[3]).not.toContain("unfinished");
  expect(adjust(50)).toEqual([]);
  expect(adjust(55)).toEqual([]);
  const last = ready(first, 45);
  expect(command(last, "present")).toBeUndefined();
  const live = ready(last, 55);
  expect(command(live, "present")).toBeDefined();
  expect(command(live, "stop")).toBeUndefined();
  expect(Object.fromEntries(command(ws.event("share"), "share")[0])).toMatchObject({ "v.cutoff": "55", p0: "unfinished" });
  const changed = ready(adjust(60), 60, { ...info.clock, offsets: [0, 0.2] });
  expect(command(changed, "present")).toBeUndefined();
  expect(command(changed, "render")[3]).toContain("bar #u32 1");
  expect(command(ready(changed, 60), "queue")).toBeDefined();
  ws.event("reset");
  expect(Object.fromEntries(command(ws.event("share"), "share")[0])).toEqual({ preset: "techno" });
});

test("the Voices sliders drive the vocoder, vibrato and keyboard, with a pure vocoder at zero", async () => {
  const run = await render();
  const { plots } = run(source("voices"), 0, [], false, { "slider-values": { diction: 0, depth: 34, warmth: 1850 } });
  expect(plots.chord.patch[0].voice.clarity).toBe(0);
  expect(plots.pluck.patch[0].voice.vibrato).toBe(34);
  expect(plots.air.patch[0].cutoff[0].value).toBe(1850);
  expect(run(melody('saw "clear" chant')).plots.chord.patch[0].voice.clarity).toBe(0.5);
  expect(() => run(melody('saw "clear" chant #f64 1.1 clarity'))).toThrow("0 to 1");
});

test("the workspace displays music first and round-trips sparse edits, even broken code", async () => {
  const ws = await editor();
  const setup = prelude.length, piece = parts("techno");
  const params = { 7: "lead", p0: 'unclosed "🐜', d2: "bad definition", p18: "extra" };
  const { name, rows, lines } = page(navigate(ws, "techno", params));
  expect(name).toBe("techno");
  expect(rows.slice(0, piece.length + 3).map(row => row[0])).toEqual([...piece.map((_, i) => setup + i), setup + 17, setup + 18, 0]);
  expect(lines[setup + 9]).toBe("lead");
  expect(lines.slice(setup + piece.length)).toEqual(["", "extra"]);
  const [edits] = command(ws.event("share"), "share");
  expect(Object.fromEntries(edits)).toEqual({
    preset: "techno", p9: "lead", p0: params.p0, d2: params.d2, p17: "", p18: "extra",
  });
  expect(page(navigate(ws, "techno", Object.fromEntries(edits))).lines).toEqual(lines);
});

test("shared programs keep separate drafts across preset switches, Back and Forward", async () => {
  const ws = await editor();
  const { lines } = page(navigate(ws));
  const oversized = lines.with(4, "🐜".repeat(18000));
  change(ws, 4, oversized[4]);
  const dub = page(ws.event("select", { requested: "dub" })).lines;
  const shared = page(navigate(ws, "dub", { p0: "bar" })).lines;
  expect(shared[prelude.length]).toBe("bar");
  change(ws, 1, "unfinished");
  const back = page(navigate(ws));
  expect(back).toMatchObject({ name: "dub", lines: dub });
  expect(page(ws.event("select", { requested: "techno" })).lines).toEqual(oversized);
  expect(page(navigate(ws, "dub", { p0: "bar" })).lines[1]).toBe("unfinished");
  expect(page(ws.event("reset")).lines).toEqual(dub);
});

test("reopening the original URL after an automatic replacement restores the unedited piece", async () => {
  const ws = await editor(), requested = "techno", hash = "#preset=techno";
  const open = (hash, previous) => page(ws.event("navigate", {
    requested, hash, previous, params: Object.fromEntries(new URLSearchParams(hash.slice(1))),
  })).lines;
  const original = open(hash);
  change(ws, prelude.length, "unfinished");
  const edited = "#" + new URLSearchParams(command(ws.event("share"), "share")[0]);
  expect(open(hash, edited)).toEqual(original);
  expect(open(edited, hash)[prelude.length]).toBe("unfinished");
});

test("the 64 KiB limit counts the unquoted UTF-8 and a split surrogate cannot break the editor", async () => {
  const ws = await editor();
  const { lines } = page(navigate(ws));
  const bytes = Buffer.byteLength(lines.slice(prelude.length).join(""));
  const exact = lines.concat(" ".repeat(65536 - bytes - 9) + '#c "🐜"');
  ws.event("add");
  change(ws, lines.length, exact.at(-1));
  const [, , , program] = command(ws.event("run"), "render");
  expect(Buffer.byteLength(program)).toBeGreaterThan(65536);
  const music = await runtime();
  music.recv(program);
  music.advance(barStepLimit);
  expect(music.vm.status()).toBe(HALT);
  expect(readFrame(music.vm.result(0), exact.length).score.bpm).toBe(134);
  change(ws, lines.length, exact.at(-1) + "x");
  const tooBig = ws.event("run");
  expect(command(tooBig, "render")).toBeUndefined();
  expect(command(tooBig, "error")[1]).toContain("64 KiB");
  const index = prelude.length;
  const split = ws.event("block", { index, selection: "🐜".slice(0, 1) });
  expect(command(split, "render")[3]).toContain("�");
  expect(page(ws.event("reset")).lines).toEqual(lines);
});

test("the workspace interprets shortcuts and scales the volume control", async () => {
  const ws = await editor();
  const key = options => ws.call("shortcut", {
    key: "Enter", index: 4, ctrl: false, meta: false, alt: false, shift: false, ...options,
  });
  expect(key({})).toBeUndefined();
  expect(key({ shift: true })).toBe("block");
  expect(key({ ctrl: true })).toBe("block");
  expect(key({ key: ".", ctrl: true })).toBe("stop");
  expect(key({ ctrl: true, index: -1 })).toBe("run");
  expect(key({ meta: true, shift: true })).toBe("run");
  expect(key({ alt: true })).toBe("play");
  expect(key({ key: "Escape" })).toBe("dismiss");
  expect(ws.event("volume", { level: 37 })).toEqual([["volume", 0.37]]);
});

test("inspection does not cancel a pending edit and only evaluates preceding blocks", async () => {
  const ws = await editor();
  const initial = navigate(ws);
  const { lines } = page(initial);
  ws.event("resolved", { id: command(initial, "render")[0], info });
  const index = prelude.length;
  change(ws, index, "draft");
  change(ws, index + 1, "ignored");
  ws.event("add");
  change(ws, lines.length, "later");
  const [write, , , program] = command(ws.event("block", { index, selection: "" }), "render");
  expect(program).toEqual(ws.call("compile", { lines: lines.with(index, "draft").concat(""), bar: 0, inspecting: false }));
  const [inspect, count, inspecting, source] = command(ws.event("block", { index, selection: "bar" }), "render");
  expect([count, inspecting]).toEqual([index + 1, true]);
  expect(source).toBe(ws.call("compile", { lines: [...prelude, "bar"], bar: 0, inspecting: true }));
  const accepted = ws.event("resolved", { id: write, info });
  expect(command(accepted, "present")).toBeDefined();
  expect(command(accepted, "dirty").slice(index, index + 2)).toEqual([false, true]);
  expect(command(ws.event("resolved", { id: inspect }), "inspect")).toEqual([index]);
  expect(command(ws.event("input", { index, value: "draft" }), "changed")).toEqual([index, false]);
});

test("live edits are atomic, stale replies are ignored and missed bars are recompiled", async () => {
  const ws = await editor();
  const initial = navigate(ws);
  const { lines } = page(initial);
  const [ready] = command(ws.event("resolved", { id: command(initial, "render")[0], info }), "render");
  expect(command(ws.event("play"), "render")).toBeUndefined();
  expect(command(ws.event("tick", { now: 0 }), "hits")).toEqual([[[0, 0.025]]]);
  expect(ws.event("tick", { now: 0.08 })).toEqual([]);
  const [stale] = command(ws.event("run"), "render");
  const [bad] = command(ws.event("run"), "render");
  expect(ws.event("resolved", { id: stale, info })).toEqual([]);
  const failure = ws.event("rejected", { id: bad, index: prelude.length, message: "broken" });
  expect(command(failure, "status")).toEqual(["Check Block 1", "error"]);
  const second = { ...info, bar: "bar 1", next: 2 };
  expect(ws.event("resolved", { id: ready, info: second })).toEqual([["queue", "bar 1"]]);
  const [late] = command(ws.event("run"), "render");
  const boundary = ws.event("tick", { now: 0.09 });
  expect(command(boundary, "advance")).toEqual([false]);
  expect(command(boundary, "hits")).toEqual([[[0, 0.15]]]);
  expect(command(boundary, "paint")).not.toContain(prelude.length);
  expect(command(boundary, "paint")).toHaveLength(lines.length - 1);
  const [retry, , , source] = command(ws.event("resolved", { id: late, info }), "render");
  expect(source).toBe(ws.call("compile", { lines, bar: 2, inspecting: false }));
  expect(command(ws.event("resolved", { id: retry, info }), "queue")).toBeDefined();
  expect(ws.event("resolved", { id: command(boundary, "render")[0], info })).toEqual([]);
  expect(command(ws.event("stop"), "stop")).toBeDefined();
  expect(ws.event("tick", { now: 1 })).toEqual([]);
});

test("the audio clock batches steps, waits for the next bar and catches up after sleep", async () => {
  const ws = await editor();
  expect(ws.call("player-settings")).toEqual([25, 0.01, 0.005, 50]);
  function poll(now, cursor, options = {}) {
    return ws.call("schedule", {
      start: 0.025, ahead: 0.09, repeat: 0.035, offsets: [0, 0.0625, 0.125], now, cursor, ...options,
    });
  }
  const end = [0.025, 2];
  expect(poll(0, null)).toEqual([[[0, 0.025], [1, 0.0875]], end, null, false]);
  expect(poll(0.05, end)).toEqual([[], end, null, false]);
  expect(poll(0.08, end)).toEqual([[], end, [0.15, 0], false]);
  expect(poll(0.08, end, { repeat: 0.08 })).toEqual([[], end, [0.15, 0], true]);
  expect(poll(0.12, end)).toEqual([[], end, [0.15, 0], true]);
  expect(poll(0.12, [0.15, 0])).toEqual([[[0, 0.15]], [0.15, 1], null, false]);
  expect(poll(50, [0.025, 1])).toEqual([[[1, 50]], [49.9375, 2], [50.0625, 0], false]);
  const offsets = Array.from({ length: 65 }, (_, i) => i * 0.03);
  expect(poll(0, null, { start: 0, ahead: 0.25, offsets })[0]).toHaveLength(9);
});

test("the editable transport supplies labels and the previous bar", async () => {
  const run = await render();
  const sliders = [[prelude.length, [
    ["tempo", 40, 240, 1, "bpm", 134, "[ tempo 40 240 1 bpm #u32 134 ]"],
    ["seed", 0, 999, 1, "", 303, "[ seed 0 999 1 #u32 303 ]"],
  ]]];
  expect(run(techno).controls).toEqual({ prev: 0, bar: "bar 0", tempo: "134 bpm", sliders });
  expect(run(techno, 5).controls.prev).toBe(4);
  const custom = '{ previous-bar ( bar two - ) bar-label ( "Part " bar >str + ) tempo-label ( >str " BPM" + ) } enter';
  expect(run(techno, 5, [custom]).controls).toEqual({ prev: 3, bar: "Part 5", tempo: "134 BPM", sliders });
});

const instruments = ["kick", "snare", "hat", "air", "bass", "chord", "pluck"];
const notes = bar => instruments.map(name => bar[name]);

test("xorshift64* advances its state separately from its output", async () => {
  const run = await render();
  const word = code => run(code + " >str say").results.at(-1).text;
  expect(word("#u64 1 xorshift64* drop")).toBe("33554433");
  expect(word("#u64 1 xorshift64* nip")).toBe("5180492295206395165");
  expect(word("#u64 1 xorshift64* drop xorshift64* nip")).toBe("12380297144915551517");
  expect(word("#u64 0 xorshift64* nip")).toBe(word("#u64 1 xorshift64* nip"));
});

test("seeded choices can last several bars and ignore unrelated draws", async () => {
  const run = await render();
  const pick = (code, bar) => run(code + " say", bar).results.at(-1).text;
  const pool = '[ "a" "b" "c" "d" "e" ]';
  const choices = Array.from({ length: 4 }, (_, i) => pick(pool + " five choose", i));
  expect(new Set(choices).size).toBeGreaterThan(1);
  for (const i of [8, 0, 10, 5, 6, 2, 1, 4, 9, 7, 3, 11]) {
    expect(pick("one nine roll drop " + pool + " three five held", i)).toBe(choices[Math.floor(i / 3)]);
  }
  expect(pick('"1234" six vary', 8)).toBe(pick('"1234" six four roll shift', 8));
  expect(() => run("#u64 1 seed!")).toThrow("seed");
  expect(() => run("one zero roll")).toThrow("nonempty");
  expect(() => run("[ ] one choose")).toThrow("nonempty");
  expect(() => run(pool + " zero five held")).toThrow("one bar");
});

test("lace preserves accents and tests each gap independently", async () => {
  const run = await render();
  const lace = percent => run('"X..." "x" four #u32 ' + percent + " lace say").results.at(-1).text;
  expect(lace(0)).toBe("X...".repeat(4));
  expect(lace(100)).toBe("Xxxx".repeat(4));
  const mask = run('[ four + #u32 50 chance [ "x" ] [ "." ] if ] steps say').results.at(-1).text;
  const decorated = lace(50);
  expect(decorated).toBe(mask.replace(/.(...)/g, "X$1"));
  expect(decorated).toMatch(/x/);
  expect(decorated).toMatch(/\./);
  expect(() => run('"1..." "x" zero #u32 100 lace pluck')).toThrow("notes");
});

test("walk reflects at both ends of the scale and rejects out-of-range degrees", async () => {
  const run = await render();
  const line = code => run(code + " one walk say").results.at(-1).text;
  expect(line("one [ #i32 -2 ] four")).toBe("1313");
  expect(line("eight [ #i32 2 ] four")).toBe("8686");
  expect(line("five [ #i32 7 #i32 -7 #i32 1 ] #u32 64")).toMatch(/^5[1-8]{63}$/);
  expect(() => line("zero [ #i32 1 ] four")).toThrow("degree");
  expect(() => line("nine [ #i32 1 ] four")).toThrow("degree");
  expect(() => line("one [ #i32 1 #i32 -8 ] two")).toThrow("interval");
  expect(() => line("one [ #i32 8 ] two")).toThrow("interval");
  expect(() => line("one [ #i32 1 ] #u32 65")).toThrow("64 notes");
  expect(() => line("one [ #i32 1 ] zero")).toThrow("64 notes");
});

const arrangements = [
  ["techno", 134, 48, 6], ["dub", 82, 16, 4], ["glass", 106, 8, 4], ["jungle", 168, 32, 4],
  ["bossa", 94, 16, 4], ["funk", 106, 16, 4], ["chiptune", 160, 24, 6], ["orbit", 112, 11, 3],
];
test.each(arrangements)("%s varies its parts and reproduces them after a seek", async (name, bpm, length, sections) => {
  const run = await render(), code = source(name);
  const steps = name === "orbit" ? 14 : 16;
  const titles = new Set();
  const opening = Array.from({ length }, (_, i) => {
    const bar = run(code, i), patterns = notes(bar);
    titles.add(bar.results[prelude.length + 2].text);
    expect(bar.score.bpm).toBe(bpm);
    expect(bar.score.next).toBe(i + 1);
    expect(bar.score.steps).toHaveLength(steps);
    expect(bar.score.seconds.reduce((a, b) => a + b)).toBeCloseTo(steps * 15 / bpm);
    for (const [voice, part] of patterns.entries()) {
      expect(part).toHaveLength(steps);
      expect(part).toMatch(voice < 4 ? /^[.xX]+$/ : /^[.1-8]+$/);
    }
    expect(bar.score.steps.flat().length).toBeGreaterThan(0);
    expect(bar.score.steps.map(hits => hits.length)).toEqual(
      Array.from({ length: steps }, (_, j) => patterns.filter(part => part[j] !== ".").length));
    return patterns.join("");
  });
  expect(titles.size).toBe(sections);
  expect(new Set(opening).size).toBe(length);

  const phrase = values => [length, length + 1, length + 2].map(bar =>
    notes(run(code, bar, [], false, { "slider-values": values })).join(""));
  const later = phrase({});
  expect(later).not.toEqual(opening.slice(0, 3));
  expect(phrase({ seed: 541 })).not.toEqual(later);
  const jump = run(code, length * 9 + 1);
  expect(notes(run(code, 1)).join("")).toBe(opening[1]);
  expect(run(code, length * 9 + 1).score).toEqual(jump.score);
});

test("every preset plays at both tempo limits, including Jam and Blank", async () => {
  const run = await render();
  for (const name of [...arrangements.map(([name]) => name), "voices", "jam", "drone", "blank"]) {
    for (const tempo of [40, 240]) {
      const { score, controls } = run(source(name), 0, [], false, { "slider-values": { tempo } });
      expect(controls.sliders[0][1][0].slice(0, 6), name).toEqual(["tempo", 40, 240, 1, "bpm", tempo]);
      expect(score.bpm, name).toBe(tempo);
      expect(score.clock.offsets.at(-1), name).toBeCloseTo(score.steps.length * 15 / tempo);
    }
  }
  expect(run("#u32 240 bpm #u32 75 swing").score.seconds.slice(0, 2)).toEqual([0.09375, 0.03125]);
  for (const tempo of [39, 241]) expect(() => run("#u32 " + tempo + " bpm")).toThrow("40 to 240");
});

test("tempo and seed controls are visible on the first block and preserve the original takes", async () => {
  const run = await render();
  for (const [name, tempo, seed] of [
    ["techno", 134, 303], ["voices", 86, 909], ["dub", 82, 808], ["glass", 106, 73],
    ["jungle", 168, 94], ["bossa", 94, 61], ["funk", 106, 76], ["chiptune", 160, 89], ["orbit", 112, 211], ["drone", 64, 621],
  ]) {
    const code = source(name);
    const [index, controls] = run(code).controls.sliders[0];
    expect(index).toBe(prelude.length);
    expect(controls.map(row => [row[0], row[5]])).toEqual([["tempo", tempo], ["seed", seed]]);
    const adjusted = run(code, 1, [], false, { "slider-values": { tempo: 128, seed: 541 } });
    expect(adjusted.score.bpm).toBe(128);
    const fixed = parts(name);
    fixed[0] += " #u32 541 seed!";
    expect(adjusted.score.steps).toEqual(run(fixed.join("\n\n"), 1, [], false, { "slider-values": { tempo: 128 } }).score.steps);
  }
});

test("patch! replaces an instrument and layer! adds to it without changing the melody", async () => {
  const run = await render(), song = 'A minor "358" three seven euclid-in pluck';
  const base = "fm-bell 'pluck patch!", extra = "drift-pad four above 'pluck layer!";
  const { score, plots, results } = run(song, 0, [base, extra]);
  expect(results.at(-2).soundLink).toEqual({ voice: "pluck", writer: results.length - 1 });
  expect(results.at(-2).plot).toBeUndefined();
  const hits = score.steps.flat();
  expect(hits).toHaveLength(3);
  expect(hits[0]).toHaveLength(2);
  expect(hits[0][0].fm.ratio).toBe(2.01);
  expect(hits[0][1].unison).toBe(16);
  expect(score.cues.flat().map(([name]) => name)).toEqual(["pluck", "pluck", "pluck"]);
  expect(score.steps[6][0][0].delay + score.clock.offsets[6]).toBeCloseTo(6 / 7);
  expect(plots.pluck.patch).toHaveLength(2);
  const combined = run(song, 0, ["layers fm-bell mix drift-pad four above mix 'pluck patch!"]);
  expect(score).toEqual(combined.score);
  expect(run(song, 0, [extra, base]).score).toEqual(run(song, 0, [base]).score);
  expect(() => run(song, 0, ["fm-bell 'pluckz patch!"])).toThrow("Choose kick");
  expect(() => run(song.replace("seven", "zero"), 0, [base])).toThrow("divisions");
});

test("bare waves are playable, stackable and work with echoes", async () => {
  const run = await render(), play = layer =>
    run('A minor "1..." pluck', 0, [layer + " 'pluck patch!"]).score.steps[0][0];
  const [tone] = play("sine");
  expect(tone.duration).toBe(0.32);
  expect(tone.gain[1].value).toBe(0.08);
  expect(play("layers sine mix triangle mix square mix saw mix supersaw mix noise mix")).toHaveLength(6);
  expect(play("layers sine echoes")).toEqual(play("layers sine #f64 0.08 gain #u32 320 ms echoes"));
});

test("ms switches an ADSR preset to a one-shot and adsr switches back", async () => {
  const run = await render(), play = layer =>
    run('A minor [ x . ] seq air', 0, [layer + " 'air patch!"]).score.steps[0][0][0];
  const fixed = "grain #f64 0.1 gate #u32 80 ms";
  const hit = play(fixed);
  expect(hit.duration).toBe(0.08);
  expect(hit.gain[1].seconds).toBe(0.014);
  expect(hit.gain.at(-1).mode).toBe("exponential");
  const held = play(fixed + " #u32 14 #u32 26 #f64 0.44 #u32 48 adsr");
  expect(held).toEqual(play("grain"));
  expect(held.duration).toBe(1.048);
  expect(play("fm-bell bloom").duration).toBe(2.15);
});

test("Drone overlaps the pedal and shifted chord, with independent seeded grains", async () => {
  const run = await render(), drone = source("drone");
  const frame = (bar, values = {}) => run(drone, bar, [], false, { "slider-values": values });
  const grains = score => score.steps.flat(2).filter(layer => layer.wave === "noise");
  const chapters = new Set();
  for (let bar = 0; bar < 16; bar++) {
    const { score, results, bass, chord } = frame(bar);
    chapters.add(results[prelude.length + 2].text);
    expect(bass).toBe("1.......");
    expect(chord).toMatch(/^\.{4}[1-8]\.{3}$/);
    const pedal = score.steps[0].find(patch => patch[1]?.fm);
    expect(pedal[0].duration).toBeGreaterThan(score.clock.offsets.at(-1));
    expect(pedal[1]).toMatchObject({ fm: { ratio: 2.015 }, mods: [ { wave: "sine", hz: 0.31, target: "pitch", amount: 28 }, { target: "index" } ] });
    expect(score.steps[4].flat().find(layer => layer.unison).duration).toBeGreaterThan(score.clock.offsets.at(-1));
    const cloud = grains(score);
    expect(cloud).toHaveLength(21);
    expect(new Set(cloud.map(g => g.offset)).size).toBe(8);
    expect(cloud.every(g => g.duration < 0.1 && g.gain.at(-1).value === 0)).toBe(true);
  }
  expect(chapters.size).toBe(4);
  const reprise = frame(5).score;
  expect(grains(frame(5, { seed: 125 }).score)).not.toEqual(grains(reprise));
  expect(frame(5).score).toEqual(reprise);
  expect(grains(frame(5, { grains: 0 }).score)).toHaveLength(0);
  const max = frame(10, { pressure: 6, ratio: 6, drift: 100, grains: 36, tempo: 240 }).score;
  expect(grains(max)).toHaveLength(36);
  expect(max.steps.flat(2).some(layer => layer.fm?.ratio === 6 && layer.mods?.[0].amount === 100)).toBe(true);
});

test("techno keeps its downbeats, fills and breakdown across 48 bars", async () => {
  const run = await render();
  const bars = Array.from({ length: 48 }, (_, bar) => run(techno, bar));
  expect(new Set(bars.map(b => b.pluck + b.bass + b.hat + b.snare)).size).toBe(48);
  for (const [i, bar] of bars.entries()) {
    expect(bar.score.seconds[0]).toBeCloseTo(15 / 134);
    if (i < 16 || (i >= 32 && i < 47)) expect(bar.kick).toBe("X...".repeat(4));
    if (i >= 16 && i < 32) expect(bar.kick + bar.bass).toBe(".".repeat(32));
    expect(bar.pluck.replaceAll(".", "")).toHaveLength(5);
    if (i < 8) {
      expect(bar.hat !== bars[0].hat).toBe(i % 4 === 3);
      expect(bar.snare[4]).toBe("x");
      expect(bar.snare[12]).toBe(i === 7 ? "X" : "x");
    }
  }
  expect(bars[0].snare).toBe("....x...".repeat(2));
  expect(bars[7].snare).toMatch(/x\.X[.x]xx$/);
  expect(bars[47].kick).toBe("X...X...X.......");
});

test("glass crosses bar lines and dub answers every other bar", async () => {
  const run = await render(), dub = source("dub"), glass = source("glass");
  const phrase = "1..5.3..7..8.";
  expect(run(glass).pluck + run(glass, 1).pluck).toBe(phrase.repeat(3).slice(0, 32));
  expect(run(dub).bass).not.toBe(run(dub, 1).bass);
  expect(run(dub).bass).toBe(run(dub, 2).bass);
});

test("the rhythm sections leave space for solos and resolve their fills together", async () => {
  const run = await render(), rest = ".".repeat(16);
  expect(run(source("jungle"), 19)).toMatchObject({ kick: rest, snare: "........X....x.." });
  expect(run(source("jungle"), 31).kick).toBe("X...............");
  const bossa = source("bossa");
  expect(run(bossa).snare).toBe("X.....x.....X...");
  expect(run(bossa, 1).snare.slice(0, 11)).toBe("....X.....x");
  expect(run(source("funk"), 8)).toMatchObject({ air: rest, pluck: rest, kick: "X.....X........." });
  const ending = run(source("funk"), 15);
  expect(ending.bass).toBe(ending.pluck);
  expect(run(source("chiptune"), 9)).toMatchObject({ kick: rest, snare: rest });
  expect(run(source("chiptune"), 23).pluck).toBe("1.3.5.7.8.......");
});

test("each piece exposes seven independent patterns and seven matching instruments", async () => {
  const run = await render();
  const sounds = new Set();
  for (const [name] of arrangements) {
    const { plots, results } = run(source(name));
    const music = results.slice(prelude.length);
    expect(music).toHaveLength(17);
    expect(music.slice(3, 10).map(row => row.patterns.map(pattern => pattern.voice)))
      .toEqual(instruments.map(voice => [voice]));
    expect(music.slice(10).map(row => row.plot.voice)).toEqual(instruments);
    expect(Object.keys(plots)).toHaveLength(7);
    sounds.add(JSON.stringify(plots));
  }
  expect(sounds.size).toBe(8);
  expect(run(source("blank")).score.steps.flat()).toEqual([]);
  expect(run(source("blank"), 0, ["four-on-the-floor"]).score.steps.flat()).toHaveLength(4);
  expect(run(techno, 0, ["seven rotating-arp"]).pluck.replaceAll(".", "")).toHaveLength(7);
  expect(run(source("dub"), 0, ["five shimmer"]).hat.replaceAll(".", "")).toHaveLength(5);
  expect(run(techno, 0, ["hush"]).score.steps.flat()).toEqual([]);
  const changed = run(techno, 0, ["'hat mute 'pluck three '8 hit"]);
  expect(changed.hat).toBe(".".repeat(16));
  expect(changed.pluck[2]).toBe("8");
});

test("replacing a part or an instrument affects only that voice", async () => {
  const run = await render();
  const original = run(techno);
  const edit = parts("techno");
  edit[3] = '"..X." four-times kick';
  const changed = run(edit.join("\n\n"));
  expect(changed.kick).toBe("..X.".repeat(4));
  for (const voice of ["snare", "hat", "air", "bass", "chord", "pluck"]) {
    expect(changed[voice]).toBe(original[voice]);
  }
  expect(changed.plots).toEqual(original.plots);
  edit[10] = parts("bossa")[10];
  const patched = run(edit.join("\n\n"));
  expect(patched.plots.kick).not.toEqual(changed.plots.kick);
  expect(patched.score.steps[0]).toEqual(changed.score.steps[0]);
  expect(patched.score.steps[2]).not.toEqual(changed.score.steps[2]);
});

test("swing delays alternate sixteenths without changing bar duration", async () => {
  const run = await render();
  for (const percent of [50, 57, 67, 75]) {
    const { score, results } = run(`#u32 120 bpm #u32 ${percent} swing`);
    expect(results.at(-1).text).toBe(`120 bpm · ${percent}% swing`);
    expect(score.seconds.reduce((a, b) => a + b)).toBeCloseTo(2);
    for (const [i, step] of score.seconds.entries()) {
      expect(step).toBeCloseTo((i % 2 ? 100 - percent : percent) / 400);
    }
  }
  expect(() => run("#u32 49 swing")).toThrow("50 to 75");
  expect(() => run("#u32 76 swing")).toThrow("50 to 75");
});

test("the editable audio clock supplies all step onsets, bar end and scheduling limits", async () => {
  const run = await render();
  const grid = "three sixteen meter #u32 75 swing";
  const clock = code => run(grid, 0, ["{ " + code + " } enter"]).score.clock;
  expect(clock("start-ahead #f64 0.05 queue-ahead #f64 0.12 repeat-ahead #f64 0.04")).toEqual({
    offsets: [0, 0.1875, 0.25, 0.375], start: 0.05, ahead: 0.12, repeat: 0.04,
  });
  expect(clock("timeline ( drop [ #f64 0 #f64 0.1 #f64 0.2 #f64 0.375 ] )").offsets)
    .toEqual([0, 0.1, 0.2, 0.375]);
  expect(clock("clock ( timing )")).toEqual(clock(""));
  expect(() => clock("timeline ( drop [ #f64 0 #f64 0.1 #f64 0.1 #f64 0.375 ] )")).toThrow("per step");
  expect(() => clock("queue-ahead #f64 1")).toThrow("0.25");
  expect(() => clock("repeat-ahead #f64 1")).toThrow("0.09");
});

test("the editable STORM evaluator captures values, definitions and inline output", async () => {
  const run = await render();
  const bar = run(source("techno"), 2, ["{ square-it ( dup * ) 'not-a-word #t } enter", "bar square-it"]);
  expect(bar.results.at(-1).text).toBe("#u32 4");
  expect(bar.words).toEqual(expect.arrayContaining(["bar", "kick", "section", "seven", "square-it"]));
  expect(bar.words).not.toContain("not-a-word");
  expect(run(techno).words).not.toContain("square-it");
  expect(bar.results[prelude.length].text).toBe("134 bpm · A B C D E F G A");
  expect(bar.results[prelude.length + 1].text).toBe("A A [F] D");
  expect(bar.results.filter(r => r.plot)).toHaveLength(7);
  expect(run(techno, 2, ["bar"], true).score.steps.flat()).toEqual([]);
});

test("Form scales tune both melodic voices, including custom step intervals", async () => {
  const run = await render();
  const pitches = code => run(code + ' "1...8..." twice pluck', 0, starter).score.steps;
  const minor = pitches("A minor");
  expect(pitches('A "2122122" scale')).toEqual(minor);
  expect(pitches("Fs major")).toEqual(pitches("Gb major"));
  expect(minor[0][0][0].pitch.at(-1).value).toBe(440);
  expect(minor[4][0][0].pitch.at(-1).value).toBe(880);
  expect(pitches("C major")[0][0][0].pitch.at(-1).value).toBeCloseTo(523.25);
  expect(run('A minor "1..." four-times bass', 0, starter).score.steps[0][0][0].pitch.at(-1).value).toBe(55);
  expect(run("D dorian").results[prelude.length].text).toBe("D E F G A B C D");
  expect(() => run('A "012" scale')).toThrow("scale steps");
  expect(() => run('"109" progression')).toThrow("degrees");
});

test("STORM compiles oscillators, filters, envelopes and accents", async () => {
  const run = await render();
  const [kick, snare, hat, bass] = run(techno + audition).score.steps[0];
  expect(kick[0].wave).toBe("sine");
  expect(kick[0].pitch).toEqual([point("set", 0, 197.6), point("exponential", 0.045, 52)]);
  expect(kick[0].gain).toEqual([
    point("set", 0, 0), point("linear", 0.001, 0.32), point("set", expect.closeTo(0.026), 0.32), point("exponential", 0.34, 0.0001),
  ]);
  expect(snare[3]).toMatchObject({ wave: "noise", filter: "bandpass", cutoff: [point("set", 0, 3200)] });
  expect(hat[0].gain.at(-1).seconds).toBeCloseTo(0.22);
  expect(bass[0].gain[2].seconds - bass[0].gain[1].seconds).toBeCloseTo(0.56 * 15 / 134);
  const edit = "'pluck-sound layers saw #u32 800 lowpass #f64 0.1 gain #u32 90 ms mix set";
  const pluck = run(techno + audition, 0, [edit]).score.steps[0][4][0];
  expect(pluck).toMatchObject({ wave: "sawtooth", filter: "lowpass" });
  expect(pluck.gain.at(-1).seconds).toBe(0.09);
  expect(() => run(techno, 0, [edit.replace("0.1", "1.5")])).toThrow("level");
  expect(() => run(techno, 0, [edit.replace("90 ms", "90 hold #u32 90 ms")])).toThrow("Duration");
});

test("failed edits are isolated from later bars and browser bindings stay off", async () => {
  const run = await render();
  expect(() => run('"" kick')).toThrow("nonempty");
  expect(() => run("zero bpm")).toThrow("bpm");
  expect(() => run('"bad" js')).toThrow(/undefined symbol js/);
  expect(() => run('"/" fetch')).toThrow(/fetch/);
  expect(() => run("[ #t ] [ ] while")).toThrow("instruction limit");
  expect(() => run("[")).toThrow();
  expect(run('"X..." four-times kick', 0, starter).kick).toBe("X...".repeat(4));
});

test("the original sound palettes automate timbre, harmony and stereo space", async () => {
  const run = await render();
  const hits = run(techno + audition).score.steps[0];
  expect(hits[3][1]).toMatchObject({ wave: "sawtooth", resonance: 5.2 });
  expect(hits[3][1].cutoff).toEqual([point("set", 0, 750), point("exponential", 0.112, 128)]);
  expect(run(techno + audition, 7).score.steps[0][3][1].cutoff[0].value).toBeGreaterThan(750);
  const chord = key => run(key + ' "1..." four-times chord', 0, starter).score.steps[0][0];
  expect(chord("A minor")[1].pitch.at(-1).value).toBeCloseTo(220 * 2 ** (3 / 12));
  expect(chord("A major")[1].pitch.at(-1).value).toBeCloseTo(220 * 2 ** (4 / 12));
  expect(chord("A major")[2].pitch.at(-1).value).toBeCloseTo(220 * 2 ** (7 / 12));
  const dub = run(source("dub") + audition).score;
  const [direct, left, right] = dub.steps[0][4];
  expect(left.delay).toBeCloseTo(dub.seconds[0] * 3);
  expect(right.delay).toBeCloseTo(dub.seconds[0] * 6);
  expect(left.pan * right.pan).toBeLessThan(0);
  expect(direct.gain[1].value).toBeGreaterThan(left.gain[1].value);
  expect(left.gain[1].value).toBeGreaterThan(right.gain[1].value);
  const glass = run(source("glass") + audition).score.steps[0];
  expect(glass[4].map(l => l.pitch.at(-1).value)).toContainEqual(expect.closeTo(440 * 2 ** (3 / 12) * 2.756));
  expect(glass[5][0].gain[1].seconds).toBe(0.46);
  expect(glass[5][0].gain.at(-1).seconds).toBe(2.84);
  expect(glass[6][0].room).toBeGreaterThan(0.5);
});

test("the notebook computes loops, active tracks, standalone strips and envelope geometry", async () => {
  const run = await render();
  const bar = run(techno, 3, ["four loop", "'hat mute", '"13" five euclid']);
  expect(bar.score.next).toBe(0);
  expect(run(techno, 4).score.next).toBe(5);
  const hats = bar.results.flatMap(r => r.patterns).filter(p => p.voice === "hat");
  expect(hats.map(p => p.live)).toEqual([false, true]);
  expect(hats[0].cells).toContainEqual(["x", "on soft"]);
  expect(hats[1].cells[1]).toEqual(["", ""]);
  expect(bar.results.at(-1).patterns[0]).toMatchObject({ voice: "pattern", live: false });
  expect(bar.results.at(-1).patterns[0].writer).toBeUndefined();
  const { title, lines } = bar.plots.kick;
  expect(title).toBe("kick · sine + triangle + noise · 340 ms");
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/^0,29 [\d, ]+ 240,29$/);
});

test("the master block supplies a symmetric transfer and a fading stereo impulse", async () => {
  const run = await render();
  const { transfer, seconds, reflections } = run(techno).score.master;
  expect(transfer[64]).toBe(0);
  expect(transfer[96]).toBe(0.5);
  expect(transfer[128]).toBeCloseTo(0.75 + 0.25 * Math.tanh(1));
  expect(transfer[0]).toBe(-transfer[128]);
  expect(seconds).toBe(2);
  expect(reflections[0]).toBe(0);
  expect(reflections[64]).toBe(0.125);
  expect(reflections[128]).toBe(0);
});

test("the first hit supplies preview pitch, velocity and per-step duration after rests", async () => {
  const run = await render();
  const { score, plots } = run(`".xX." hat
    noise [ #u32 100 #u32 460 ] per-step ms #u32 120 accent 'hat patch!

    A minor [ . 5 1 . ] seq bass sine 'bass patch!`);
  expect(plots.hat.duration).toBe(0.46);
  expect(plots.hat.reference).toBeUndefined();
  const sustained = run("A minor [ 5 ] five slow bass fm-bell 'bass patch!", 1);
  expect(sustained.plots.bass.reference).toBe(true);
  expect(sustained.score.steps.flat()).toHaveLength(0);
  expect(plots.hat.patch).toEqual(score.steps[1][0]);
  expect(plots.bass.patch).toEqual(score.steps[4][0]);
  expect(plots.bass.patch[0].pitch[0].value).toBeCloseTo(55 * 2 ** (7 / 12));
});

test("a vocal preview keeps the first gate and layer delay, without the grid offset", async () => {
  const run = await render();
  const { score, plots } = run(`A minor [ . . 5 1 4 ] seq pluck
    sine "I am here" sing [ #f64 0.6 #f64 1 ] per-hit gate
      #u32 90 #u32 130 #f64 0.5 #u32 255 adsr one behind 'pluck patch!`);
  const [first] = score.steps.flat(2);
  // The first note starts 800 ms into the bar, 50 ms into the seventh grid step.
  expect(first.delay).toBeCloseTo(0.05 + 0.125);
  expect(first.duration).toBeCloseTo(0.4 * 0.6 + 0.255);
  expect(first.voice.lyric).toBe("i");
  expect(plots.pluck.patch).toEqual([{ ...first, delay: 0.125 }]);
  expect(plots.pluck.duration).toBeCloseTo(0.125 + first.duration);
});

test("the seed and the patch determine the noise in both playback and previews", async () => {
  const run = await render();
  const code = `"Xx.." four-times kick
    'kick-sound layers
      noise #f64 0.1 gain #u32 100 ms mix
      noise #f64 0.1 gain #u32 100 ms mix
      noise #f64 0.25 noise-at #f64 0.1 gain #u32 100 ms mix set 'patch 'kick set`;
  const { score, plots } = run(code);
  const [a, b, fixed] = score.steps[0][0];
  expect(plots.kick.patch).toEqual(score.steps[0][0]);
  expect(a.offset).not.toBe(b.offset);
  expect(a.offset).not.toBe(score.steps[1][0][0].offset);
  expect(fixed.offset).toBe(0.25);
  expect(run(code, 42).score).toMatchObject({ master: score.master, steps: score.steps });
  const changed = run("#u32 9 seed! " + code).score;
  expect(changed.master.noise.tables).not.toEqual(score.master.noise.tables);
  expect(changed.steps[0][0][0].offset).not.toBe(a.offset);
  expect(changed.steps[0][0][2].offset).toBe(fixed.offset);
  expect(() => run(code.replace("0.25 noise-at", "1.25 noise-at"))).toThrow("0 to 1");
});

test("user-defined noise must use bounded buffers and signed samples", async () => {
  const run = await render();
  const edit = plan => run(techno, 0, ["{ noise-plan " + plan + " } enter"]);
  const valid = "[ #f64 1 [ #u32 0 #u32 1 #u32 2 ] [ [ #i16 -1 ] ] ]";
  expect(edit(valid).score.master.noise).toEqual({ seconds: 1, offsets: [0, 1, 2], tables: [[-1]] });
  expect(() => edit(valid.replace("#f64 1", "#f64 5"))).toThrow("0.01 to 4");
  expect(() => edit(valid.replace("#i16 -1", "#u32 32768"))).toThrow("32767");
  expect(() => edit(valid.replace("#i16 -1", ""))).toThrow("nonempty");
  expect(() => edit(valid.replace("#u32 2", ""))).toThrow("three noise offsets");
});

test("an edited gain curve drives both the sound and its inline plot", async () => {
  const run = await render();
  const edit = `{ gain-curve (
    #f64 0 begin-curve
    'linear #f64 0.02 #f64 0.2 ramp
    'set #f64 0.1 #f64 0.1 ramp
    'linear #f64 0.2 #f64 0 ramp
  ) } enter`;
  const { score, plots } = run(techno, 0, [edit]);
  expect(score.steps[0][0][0].gain).toEqual([
    point("set", 0, 0), point("linear", 0.02, 0.2), point("set", 0.1, 0.1), point("linear", 0.2, 0),
  ]);
  expect(plots.kick.lines[0]).toBe("0,29 24,18 120,18 120,23 240,29");
});

test("replacing the sound compiler cannot bypass Web Audio limits", async () => {
  const run = await render();
  const ramp = steps => "{ pitch-curve ( #f64 440 begin-curve " + steps + " ) } enter";
  expect(() => run(techno, 0, [ramp("'bogus #f64 1 #f64 200 ramp")])).toThrow("Expected one of");
  expect(() => run(techno, 0, [ramp("'linear #f64 0 #f64 200 ramp")])).toThrow("increasing");
  expect(() => run(techno, 0, [ramp("'set #f64 inf #f64 200 ramp")])).toThrow("finite");
  expect(() => run(techno, 0, [ramp("'set #f64 -1 #f64 200 ramp")])).toThrow("nonnegative");
  expect(() => run(techno, 0, ["{ gain-curve ( #f64 0 begin-curve 'linear #f64 1 #f64 1 ramp ) } enter"]))
    .toThrow("0.5");
});

test("a bad layer or envelope points back to its preview block, even with a warm cache", async () => {
  const run = await render();
  const kick = `"X..." four-times kick
    'kick-sound layers sine #f64 0.2 gain #u32 240 ms mix set 'patch 'kick set`;
  for (const edit of [
    "{ signal-path ( [ 'out ] ) } enter",
    "{ gain-curve ( #f64 0 begin-curve 'linear #f64 1 #f64 1 ramp ) } enter",
  ]) {
    run(kick);
    expect(() => run(kick, 0, [edit])).toThrow(expect.objectContaining({ index: prelude.length }));
  }
});

test("STORM orders inserts and sends, and leaves silent layers visible in the plot", async () => {
  const run = await render();
  const code = `"X..." four-times kick
    'kick-sound layers
      sine #u32 850 lowpass #f64 0.2 gain #u32 240 ms
        #f64 -0.6 pan #f64 0.3 room mix
      noise zero gain #u32 120 ms mix set 'patch 'kick set`;
  const { score, plots } = run(code);
  const [tone, silent] = score.steps[0][0];
  expect(tone.route).toEqual(["filter", "gain", "room", "pan", "out"]);
  expect(tone.duration).toBe(tone.gain.at(-1).seconds);
  expect(silent.route).toEqual([]);
  expect(plots.kick.lines[1]).toBe("0,29 120,29");
  const wet = code.replace("room mix", "room [ 'gain 'pan 'room ] route mix");
  expect(run(wet).score.steps[0][0][0].route).toEqual(["gain", "pan", "room"]);
});

test("shared edits cannot bypass gain, duplicate stages or keep a source alive indefinitely", async () => {
  const run = await render();
  const code = `"X..." four-times kick 'kick-sound layers sine #f64 0.2 gain #u32 240 ms mix set`;
  const route = path => run(code, 0, ["{ signal-path ( [ " + path + " ] ) } enter"]);
  expect(() => route("'out")).toThrow("through gain");
  expect(() => route("'room 'gain 'out")).toThrow("through gain");
  expect(() => route("'gain 'pan 'pan 'out")).toThrow("at most once");
  expect(() => route("'filter 'gain 'out")).toThrow("Choose a filter");
  expect(() => route("'gain 'unknown 'out")).toThrow("Expected one of");
  expect(() => run(code, 0, ["{ source-length ( #f64 5 ) } enter"])).toThrow("gain envelope");
  expect(() => run(code, 0, ["{ source-length ( #f64 inf ) } enter"])).toThrow("finite");
});

test("meter sets the grid, pulse and bar duration with swing, including an odd last step", async () => {
  const run = await render();
  for (const [meter, steps, pulse] of [
    ["three four", 12, 4], ["seven eight", 14, 2], ["five sixteen", 5, 1],
    ["five four", 20, 4], ["one sixteen", 1, 1], ["sixteen four", 64, 4],
  ]) {
    const { score, results, hat } = run(meter + ' meter #u32 67 swing "x.." hat', 1, starter);
    expect(score.steps).toHaveLength(steps);
    expect(hat).toBe("x..".repeat(50).slice(steps, steps * 2));
    expect(score.seconds.reduce((a, b) => a + b)).toBeCloseTo(steps * 15 / 120);
    if (steps % 2) expect(score.seconds.at(-1)).toBe(15 / 120);
    const strip = results[prelude.length].patterns[0];
    for (const [i, [, style]] of strip.cells.entries()) {
      expect(style.includes("beat")).toBe(i % pulse === 0);
      expect(score.steps[i]).toHaveLength(hat[i] === "." ? 0 : 1);
    }
  }
  expect(() => run("zero four meter")).toThrow("meter");
  expect(() => run("five three meter")).toThrow("denominator");
  expect(() => run("five zero meter")).toThrow("denominator");
  expect(() => run("seven eight meter 'hat fifteen 'X hit")).toThrow("outside");
});

test("independent patterns run across bar lines, including a phrase longer than the bar", async () => {
  const run = await render();
  const code = 'A minor seven eight meter "X.." kick "1..3.5..7.8....4.2" bass "x" five euclid hat';
  const bars = Array.from({ length: 7 }, (_, i) => run(code, i, starter));
  for (const [voice, phrase] of [["kick", "X.."], ["bass", "1..3.5..7.8....4.2"]]) {
    expect(bars.map(b => b[voice]).join("")).toBe(phrase.repeat(40).slice(0, 98));
  }
  expect(bars.every(b => b.hat.replaceAll(".", "").length === 5)).toBe(true);
  expect(run(techno, 31, ["seven eight meter"]).score.steps).toHaveLength(14);
  expect(run("seven eight meter", 0, ["'hat fourteen 'X hit", ...starter]).hat).toBe(".".repeat(13) + "X");
  expect(() => run('one four meter "X...q" kick')).toThrow("drums");
});

test("Orbit cycles an eleven-bar melody over five- and nine-step patterns in 7/8", async () => {
  const run = await render(), code = source("orbit");
  const first = run(code);
  expect(first.score.steps).toHaveLength(14);
  expect(run(code, 11).pluck).toBe(first.pluck);
  expect(run(code, 11).air).not.toBe(first.air);
  expect(run(code, 55).chord).not.toBe(first.chord);
  const reunion = run(code, 495);
  for (const voice of ["air", "chord", "pluck"]) expect(reunion[voice]).toBe(first[voice]);
  expect(reunion.kick + reunion.snare + reunion.hat).not.toBe(first.kick + first.snare + first.hat);
});

test("spectrograms use the played patches and span the envelope including delayed layers", async () => {
  const run = await render();
  const { plots, score } = run(source("dub") + audition);
  for (const [i, voice] of ["kick", "snare", "hat", "bass", "pluck", "chord", "air"].entries()) {
    const { patch, duration } = plots[voice];
    expect(patch).toEqual(score.steps[0][i]);
    expect(duration).toBe(Math.max(...patch.map(layer => layer.delay + layer.gain.at(-1).seconds)));
  }
  expect(run(source("dub"), 0, ["hush"]).plots.pluck.patch).toEqual(plots.pluck.patch);
});

test("long notes keep the full envelope with an aligned, bounded offline spectrum", async () => {
  const run = await render();
  const { plots, score } = run('A minor "1..." pluck sine #u32 14000 ms \'pluck patch!');
  const plot = plots.pluck;
  expect(plot.patch).toEqual(score.steps[0][0]);
  expect(plot.duration).toBe(14);
  expect(plot.lines[0]).toMatch(/ 240,29$/);
  expect(plot.scan.duration).toBe(7);
  expect(plot.scan.frames).toBe(7 * plot.spectrum.rate + plot.spectrum.size);
  expect(spectrogramCursor(plot, 300, 65, 300, 130)).toBe("7000 ms · 566 Hz");
  const { voice, title, viewBox, lines, duration, scan } = plot;
  const [, panel, , , [, canvas]] = cursorVM.call("signal-view", {
    voice, title, viewBox, lines, duration, offset: scan.offset, captured: scan.duration,
  });
  expect(panel[panel.indexOf("data-duration") + 1]).toBe("FFT 0–7 s · 14 s");
  expect(canvas[canvas.indexOf("aria-label") + 1]).toContain("FFT 0–7 s");
  expect(canvas[canvas.indexOf("style") + 1]).toBe("left:0.0%;width:50.0%");

  const { plots: veryLong } = run('A minor "1..." pluck sine #u64 5000000000 ms \'pluck patch!');
  expect(veryLong.pluck.duration).toBe(5000000);
  expect(veryLong.pluck.title).toContain("5000000.0 s");
  expect(veryLong.pluck.scan).toEqual(plot.scan);
});

test("the spectrum skips a long silent lead-in without moving playback or the time axis", async () => {
  const run = await render();
  const { plots, score } = run(`A minor "1..." pluck
    layers sine #u32 80 behind #u32 500 ms mix
      triangle #u32 64 behind #u32 1000 ms mix
    'pluck patch!`);
  const plot = plots.pluck;
  expect(plot.patch).toEqual(score.steps[0][0]);
  expect(plot.patch.map(layer => layer.delay)).toEqual([10, 8]);
  expect(plot.duration).toBe(10.5);
  expect(plot.scan.offset).toBe(8);
  expect(plot.scan.duration).toBe(2.5);
  expect(plot.scan.frames).toBe(2.5 * plot.spectrum.rate + plot.spectrum.size);
  expect(spectrogramCursor(plot, 0, 65, 300, 130)).toBe("8000 ms · 566 Hz");
  expect(spectrogramCursor(plot, 300, 65, 300, 130)).toBe("10500 ms · 566 Hz");
  const { voice, title, viewBox, lines, duration, scan } = plot;
  const [, panel] = cursorVM.call("signal-view", {
    voice, title, viewBox, lines, duration, offset: scan.offset, captured: scan.duration,
  });
  expect(panel[panel.indexOf("data-duration") + 1]).toBe("FFT 8 s–10.5 s");
});

test("STORM shares 128 logarithmic frequency bands from 20 Hz to 16 kHz", async () => {
  const run = await render();
  const { plots } = run(techno);
  const { low, high, bins } = plots.kick.spectrum;
  expect([low, high]).toEqual([-95, -25]);
  expect(bins).toHaveLength(129);
  for (const [i, bin] of bins.entries()) {
    expect(bin).toBeCloseTo(20 * 800 ** (i / 128) * 2048 / 44100, 10);
  }
  for (const plot of Object.values(plots)) expect(plot.spectrum).toBe(plots.kick.spectrum);
});

test("editing the FFT block changes the sampling grid, frequency labels and palette together", async () => {
  const run = await render();
  const edit = `{ fft-size #u32 1024 sample-rate #u32 48000 column-limit #u32 48
    spectrum-rows #i32 60 low-hz #f64 40 high-hz #f64 12000
    palette [ [ #f64 0 "#000" ] [ #f64 1 "voice" ] ] } enter`;
  const { plots } = run(techno, 0, [edit]);
  const { kick } = plots;
  expect(kick.spectrum.bands).toHaveLength(61);
  expect(kick.spectrum.bands[0]).toEqual({ k: 0, mix: 40 * 1024 / 48000, label: "40 Hz" });
  expect(kick.spectrum.palette).toEqual([[0, "#000"], [1, "voice"]]);
  expect(spectrogramCursor(kick, 0, 0, 300, 130)).toBe("0 ms · 12000 Hz");
  for (const { duration, scan } of Object.values(plots)) {
    const frames = Math.ceil(duration * 48000);
    const hop = 128 * Math.ceil(frames / (128 * 48));
    expect(scan).toEqual({
      frames: frames + 1024, width: Math.ceil(frames / hop), start: 512.5 / 48000, stride: hop / 48000, offset: 0, duration,
    });
  }
});

test("replacing the FFT compiler cannot exceed browser buffer or scheduling limits", async () => {
  const run = await render();
  const edit = body => run(techno, 0, [`{ ${body} } enter`]);
  expect(() => edit("fft-size #u32 1023")).toThrow("power of two");
  expect(() => edit("spectrum-rows #i32 257")).toThrow("256 spectrum rows");
  expect(() => edit("scan ( drop [ #u32 1024 #u32 513 #f64 0 #f64 0.01 ] )")).toThrow("512");
  expect(() => edit("scan ( drop [ #u32 1024 #u32 2 #f64 0 #f64 0.1 ] )")).toThrow("outside");
  expect(() => edit("scan ( drop [ #u32 4096 #u32 1 #f64 0 #f64 0.1 #f64 0.01 ] )")).toThrow("first sound");
});

test("the spectrogram cursor stays on scale at fractional pixel edges", async () => {
  const run = await render();
  const { kick } = run(techno).plots;
  const cursor = (x, y) => spectrogramCursor(kick, x, y, 300, 130);
  expect(cursor(-0.67, -0.9375)).toBe("0 ms · 16000 Hz");
  expect(cursor(150, 65)).toBe("170 ms · 566 Hz");
  expect(cursor(299, 129.0625)).toBe("340 ms · 20 Hz");
  expect(cursor(300.6, 130.9)).toBe("340 ms · 20 Hz");
});

test("the trusted score reader rejects cycles even when an edit replaces both master nodes", async () => {
  const run = await render();
  const loop = "{ master-nodes [ [ 'clip 'shaper 'reverb ] [ 'reverb 'convolver 'clip ] ] } enter";
  expect(() => run(techno, 0, [loop])).toThrow("cycle");
  expect(run(techno).score.bpm).toBe(134);
});

test("each collapsed block previews its literal first line, including unfinished code", async () => {
  const ws = await editor();
  for (const firstLine of ['#c "Grooves and arpeggios"', '  #u32 2', '{', '"unfinished', '']) {
    expect(ws.call("fold-text", { open: true, firstLine })).toBe("collapse");
    expect(ws.call("fold-text", { open: false, firstLine })).toBe(firstLine);
  }
});

test("host audio opcodes are inaccessible from editable music", async () => {
  const run = await render();
  expect(() => run("[ ] audio-connect")).toThrow();
  expect(() => run("[ ] %128")).toThrow();
});

const melody = (layer, notes = "1...1...1...1...") => `#u32 100 bpm C minor "${notes}" chord
'chord-sound layers ${layer} #f64 0.22 gain #u32 300 hold #u32 510 ms mix set 'patch 'chord set`;

test("lyrics advance across repeated notes, skip rests and survive a seek", async () => {
  const run = await render(), lyrics = 'saw "we are the sound let it go now" chant';
  const words = bar => run(melody(lyrics), bar).score.steps.flat(2).map(layer => layer.voice.lyric);
  expect(words(0)).toEqual(["we", "are", "the", "sound"]);
  expect(words(1)).toEqual(["let", "it", "go", "now"]);
  expect(words(10)).toEqual(words(0));
  const { plots, score } = run(melody('saw "light" sing'));
  const { voice } = score.steps[0][0][0];
  expect(plots.chord.patch[0].voice).toEqual(voice);
  expect(voice).toMatchObject({ mode: "formant", lyric: "light", phones: ["l", "V", "t"] });
  expect(voice.from).not.toEqual(voice.to);
  const split = run(melody('saw "hel-lo" chant')).score.steps.flat(2);
  expect(split.map(l => l.voice.lyric)).toEqual(["hel", "lo", "hel", "lo"]);
  const natural = run(melody('saw "Hello, world!" lyrics')).score.steps.flat(2);
  expect(natural.map(l => l.voice.lyric)).toEqual(["hel", "lo", "world", "hel"]);
  expect(natural[0].voice.mode).toBe("formant");
  expect(() => run(melody('saw "..." chant'))).toThrow("at least one word");
});

test("vowel glides follow their three resonances and the preset sings with both engines", async () => {
  const run = await render();
  const bar = run(source("voices"));
  const lines = bar.score.steps.flat(2).filter(l => l.voice);
  for (const mode of ["vocoder", "formant"]) {
    const line = lines.filter(l => l.voice.mode === mode);
    expect(line.length).toBeGreaterThan(1);
    expect(line.every(l => l.voice.lyric && l.voice.phones.filter(p => p === "V").length === 1)).toBe(true);
  }
  expect(run(source("voices"), 11).score).not.toEqual(bar.score);
  const { voice } = run(melody("saw ah oo #u32 200 formant")).plots.chord.patch[0];
  const frame = elapsed => cursorVM.call("voice-frame", { voice, elapsed, duration: 1 });
  expect(frame(0)[1]).toEqual(voice.from);
  expect(frame(.1)[1]).toEqual(voice.from.map((f, i) => Math.round(Math.sqrt(f * voice.to[i]))));
  expect(frame(.4)[1]).toEqual(voice.to);
});

test("voice limits also apply to custom synthesis and malformed pronunciation plans", async () => {
  const run = await render();
  const tiny = "#u32 100 #u32 200 #u32 400";
  const layer = "saw ah oo #u32 220 vocode";
  expect(() => run(melody(layer + " [ " + tiny + " ] bands"))).toThrow("6 to 20");
  expect(() => run(melody(layer + " [ " + tiny + " " + tiny + " ] bands"))).toThrow("increasing");
  expect(() => run(melody("saw [ #u32 200 #u32 100 ] ah #u32 220 formant"))).toThrow("three formants");
  expect(() => run(melody("noise ah ee #u32 110 formant"))).toThrow("pitched carrier");
  expect(run(melody(layer + " #f64 0.2 gain #u32 370 ms mix " + layer)).plots.chord.patch).toHaveLength(2);
  const invalid = '{ voice-plan ( [ "vocoder" ] ah rpush oo rpush #f64 0.2 rpush #u32 120 rpush "test" rpush vocoder-bands rpush [ "t" "s" ] rpush ) } enter';
  expect(() => run(melody(layer), 0, [invalid])).toThrow("one vowel");
  expect(run(melody(layer)).plots.chord.patch[0].voice.bands).toHaveLength(16);
});

test("legato follows swung onsets through rests and the straight last sixteenth", async () => {
  const run = await render();
  const line = melody('saw "we are the sound" sing #f64 0.8 legato', "111...1");
  const { score, plots } = run(line, 0, ["#u32 60 swing seven sixteen meter"]);
  const notes = score.steps.flat(2);
  expect(notes.map(note => note.voice.lyric)).toEqual(["we", "are", "the", "sound"]);
  expect(score.steps.slice(3, 6)).toEqual([[], [], []]);
  // At 100 bpm a pair lasts 300 ms. The third note spans two pairs.
  for (const [i, span] of [0.18, 0.12, 0.6, 0.15].entries()) {
    const { duration, gain } = notes[i];
    expect(duration).toBeCloseTo(0.8 * span, 8);
    expect(gain[0]).toEqual(point("set", 0, 0));
    expect(gain.at(-1)).toEqual(point("linear", duration, 0));
    expect(gain.every((p, j) => !j || p.seconds > gain[j - 1].seconds)).toBe(true);
    const weight = notes[i].voice.lyric === "the" ? 0.83 : 1;
    expect(Math.max(...gain.map(p => p.value))).toBeCloseTo(0.22 * weight, 8);
  }
  expect(plots.chord.patch[0]).toEqual(notes[0]);
});

test("sung durations respect tempo, the layer limit and a fully rested bar", async () => {
  const run = await render();
  const layer = 'saw "one two" chant one legato';
  const phrase = melody(layer, "....1.....1.....");
  const slow = run(phrase).score.steps.flat(2);
  expect(slow.map(note => note.duration)).toEqual([0.51, 0.51]);
  const fast = run(phrase, 0, ["#u32 200 bpm"]).score.steps.flat(2);
  for (const note of fast) expect(note.duration).toBeCloseTo(0.45, 8);
  const rest = run(melody(layer, "................"));
  expect(rest.score.steps.flat()).toEqual([]);
  expect(rest.plots.chord.patch[0].voice.lyric).toBe("one");
  const free = run(melody('saw "one two" chant', "11.............."));
  expect(free.score.steps.flat(2).map(note => note.duration)).toEqual([0.51, 0.51]);
});

test("the preset hands the line from vocoder to formants and releases before the next bar", async () => {
  const run = await render();
  const { steps, clock } = run(source("voices")).score;
  const notes = steps.flatMap((step, i) => step.flat().filter(l => l.voice)
    .map(layer => ({ ...layer, at: clock.offsets[i] })));
  expect(notes.map(n => n.voice.lyric)).toEqual(["wake", "me", "up", "i", "am", "here"]);
  expect(notes.map(n => n.voice.mode)).toEqual([
    "vocoder", "vocoder", "vocoder", "formant", "formant", "formant",
  ]);
  for (const [i, note] of notes.entries()) {
    const next = notes[i + 1]?.at ?? clock.offsets.at(-1);
    expect(note.at + note.duration).toBeLessThan(next);
  }
  expect(notes.at(-1).at + notes.at(-1).duration).toBeLessThan(clock.offsets.at(-1));
  const next = run(source("voices"), 1).score.steps[0].flat().find(l => l.voice);
  expect(next.voice.lyric).toBe("call");
});

test("legato rejects invalid fractions and the next valid render recovers", async () => {
  const run = await render();
  const line = value => melody(`saw "come home" sing #f64 ${value} legato`, "11..............");
  for (const fraction of [-0.1, 0, 1.01]) expect(() => run(line(fraction))).toThrow("legato fraction");
  expect(run(line(1)).score.steps[0][0][0].duration).toBeCloseTo(0.15, 8);
});

test("vibrato defaults to 16 cents for lyrics, stays off for plain vowels and accepts overrides", async () => {
  const run = await render();
  const depth = layer => run(melody(layer)).score.steps[0][0][0].voice.vibrato;
  expect(depth('saw "sing" sing')).toBe(16);
  expect(depth('saw "sing" chant')).toBe(16);
  expect(depth("saw ah oo #u32 200 formant")).toBe(0);
  expect(depth('saw "sing" sing zero vibrato')).toBe(0);
  expect(depth('saw "sing" chant #f64 17.5 vibrato')).toBe(17.5);
  for (const cents of [-1, 101]) {
    expect(() => depth(`saw "sing" sing #f64 ${cents} vibrato`)).toThrow("0 to 100");
  }
  expect(depth("saw ah oo #u32 200 vocode #u32 100 vibrato")).toBe(100);
});

test("the workspace draws the checked spectra and highlights repeated words at audio time", async () => {
  const ws = await editor(), run = await render();
  const { controls, score, plots } = run(melody('saw "my my" sing one behind'));
  expect(plots.chord.patch[0].voice.meter).toBe("formant-chord-1");
  const page = navigate(ws);
  const update = ws.event("resolved", { id: command(page, "render")[0], info: { ...info, ...controls, clock: score.clock } });
  const [panel] = command(update, "meters");
  expect(panel.slice(0, 2)).toEqual(["figure", ["id", "formant-chord-1"]]);
  expect(panel.at(-1).slice(2).map(span => span[2])).toEqual(["my", "my", "my", "my"]);
  const values = Array(1024).fill(0);
  const read = now => ws.call("meter-frame", { id: "formant-chord-1", samples: values, rate: 48000, now });
  const [label, inactive, silent] = read(0);
  expect(label).toContain("Hz");
  expect(inactive).toBe(-1);
  expect(silent[0]).toBe("svg");
  values[48] = 220;
  expect(read(0)[2]).not.toEqual(silent);
  ws.event("play");
  ws.event("tick", { now: 1 });
  expect(read(1.05)[1]).toBe(-1);
  expect(read(1.2)[1]).toBe(0);
  expect(read(1.72)[1]).toBe(-1);
  expect(read(1.85)[1]).toBe(1);
  ws.event("stop");
  expect(read(1.85)[1]).toBe(-1);
});

test("the vocoder meter displays one bar per band, including when a preview has a low sample rate", async () => {
  const ws = await editor(), run = await render();
  const { controls, score, plots } = run(source("voices"));
  expect(plots.chord.patch[0].voice.meter).toBe("vocoder-chord-1");
  const page = navigate(ws);
  ws.event("resolved", { id: command(page, "render")[0], info: { ...info, ...controls, clock: score.clock } });
  const [label, , chart] = ws.call("meter-frame", { id: "vocoder-chord-1", samples: Array(1024).fill(100), rate: 8000, now: 0 });
  expect(label).toBe("16 bands · 115 Hz");
  const bars = chart.at(-1)[1].at(-1);
  expect(bars.match(/M/g)).toHaveLength(16);
  expect(bars).not.toMatch(/NaN|Infinity/);
});

test("every preset, library and premade block starts with a complete comment", () => {
  const builtins = ["techno", "voices", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "jam", "drone", "blank", "blocks"];
  for (const text of [...prelude, ...builtins.flatMap(parts)]) {
    expect(text.split("\n")[0]).toMatch(/^#c "[^"]+"$/);
  }
});

test("Jam plays six patterned voices, flipping the fourth bass bar", async () => {
  const run = await render(), jam = source("jam");
  const bars = Array.from({ length: 4 }, (_, bar) => run(jam, bar));
  for (const { score, kick, pluck, hat } of bars) {
    expect(score.bpm).toBe(114);
    expect(score.steps.flat().length).toBeGreaterThan(20);
    expect(kick).toBe("X.......X.....x.");
    expect(pluck).toHaveLength(16);
    expect(hat).toHaveLength(16);
  }
  expect(bars[0].pluck).not.toEqual(bars[1].pluck);
  // Reverse the durations of the nested subdivisions along with the notes.
  expect(bars[3].bass).toBe("..5.3.6...51..1.");
});

test("every word reference example runs as a block in Blank", async () => {
  const entries = cursorVM.call("entries stor>", { entries: source("reference") });
  const run = await render(), starter = source("blank"), names = new Set();
  for (const [word, category, signature, description, code] of entries) {
    expect(names.has(word), word).toBe(false);
    names.add(word);
    expect(category && signature && description && code, word).toBeTruthy();
    const example = '#c "' + category + " · " + word + '"\n' + code;
    const frame = run(starter, 0, [example]);
    expect(frame.score.steps.flat().length, word).toBeGreaterThan(0);
  }
  for (const word of ["adsr", "osc", "mod", "fm", "gate", "patch!", "layer!", "euclid-in"]) {
    expect(names.has(word), word).toBe(true);
  }
}, 20000);

test("each premade block can start a blank score", async () => {
  const run = await render();
  for (const block of parts("blocks")) {
    const { score, results } = run(source("blank"), 0, [block]);
    const preview = results.at(-1);
    expect(preview.text || preview.patterns.length, block).toBeTruthy();
    if (preview.patterns.length) expect(score.steps.flat().length, block).toBeGreaterThan(0);
  }
});

test("middle insertions keep stable drafts, execution order, selection scope and compact links", async () => {
  const ws = await editor(), first = prelude.length;
  const initial = navigate(ws);
  const { lines } = page(initial);
  ws.event("resolved", { id: command(initial, "render")[0], info });
  const a = lines.length, b = a + 1;
  change(ws, first, "unfinished");
  const extra = "four-on-the-floor";
  const added = ws.event("add", { before: first + 1, text: extra });
  const [id, count, , score, slots] = command(added, "render");
  expect(count).toBe(a + 1);
  expect(slots.slice(first, first + 3)).toEqual([first, a, first + 1]);
  expect(score).toBe(ws.call("compile", { lines: lines.toSpliced(first + 1, 0, extra), bar: 0, inspecting: false }));
  ws.event("resolved", { id, info });
  ws.event("add", { before: a, text: "" });
  change(ws, b, "bar");
  const selection = command(ws.event("block", { index: b, selection: "bar" }), "render");
  expect(selection[1]).toBe(first + 2);
  expect(selection[4].slice(first)).toEqual([first, b]);
  expect(selection[3]).toBe(ws.call("compile", { lines: lines.slice(0, first + 1).concat("bar"), bar: 0, inspecting: true }));
  const request = command(ws.event("block", { index: b, selection: "" }), "render");
  expect(request[4].slice(first, first + 4)).toEqual([first, b, a, first + 1]);
  const failure = ws.event("rejected", { id: request[0], index: a, message: "broken" });
  expect(command(failure, "status")).toEqual(["Check Block 3", "error"]);
  const edits = Object.fromEntries(command(ws.event("share"), "share")[0]);
  expect(edits).toEqual({ preset: "techno", p0: "unfinished", i17: "p1", p17: extra, i18: "p17", p18: "bar" });
  const reopened = navigate(ws, "techno", edits);
  expect(page(reopened).rows.slice(0, 4).map(row => row[0])).toEqual([first, b, a, first + 1]);
  expect(command(reopened, "render")[4]).toEqual(request[4]);
  expect(command(ws.event("reset"), "render")[4]).toEqual(lines.map((_, i) => i));
});

test("inserting at the top or among definitions keeps the two bootstrap slots first", async () => {
  const ws = await editor(), first = prelude.length;
  const { lines } = page(navigate(ws));
  const top = lines.length;
  ws.event("add", { before: first, text: "bar" });
  ws.event("add", { before: 2, text: "{ a #u8 1 } enter" });
  ws.event("add", { before: -1, text: "{ b #u8 2 } enter" });
  const render = command(ws.event("run"), "render");
  expect(render[4]).toEqual([0, 1, top + 1, ...lines.map((_, i) => i).slice(2, first), top + 2, top,
    ...lines.map((_, i) => i).slice(first)]);
  const params = Object.fromEntries(command(ws.event("share"), "share")[0]);
  expect(command(navigate(ws, "techno", params), "render")[4]).toEqual(render[4]);
});

test("old Blank scratchpads keep their instruments and new kit edits share independently", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, { blank: parts("blank") });
  const commands = navigate(ws, "blank", { p1: "four-on-the-floor" });
  const { rows } = page(commands);
  expect(rows.slice(0, 3).map(row => row[1])).toEqual([...parts("blank"), "four-on-the-floor"]);
  const [, count, , score] = command(commands, "render");
  const music = await runtime();
  music.recv(score);
  music.advance(barStepLimit);
  expect(readFrame(music.vm.result(0), count).score.steps.flat()).toHaveLength(4);
  change(ws, prelude.length + 1, "new kit");
  ws.event("add", { before: prelude.length + 1, text: "" });
  const edits = Object.fromEntries(command(ws.event("share"), "share")[0]);
  expect(edits).toEqual({ preset: "blank", kit: "new kit", p1: "four-on-the-floor", p2: "", i2: "kit" });
  expect(page(navigate(ws, "blank", edits)).rows.slice(0, 4).map(row => row[1]))
    .toEqual([parts("blank")[0], "", "new kit", "four-on-the-floor"]);
});

test("inserting again before a reply retains both blocks without running other drafts", async () => {
  const ws = await editor(), first = prelude.length;
  const initial = navigate(ws);
  const { lines } = page(initial);
  ws.event("resolved", { id: command(initial, "render")[0], info });
  change(ws, first, "unfinished");
  const one = ws.event("add", { before: first, text: "five shimmer" });
  const two = ws.event("add", { before: first, text: "four backbeat" });
  expect(ws.event("resolved", { id: command(one, "render")[0], info })).toEqual([]);
  expect(command(two, "render")[3]).toBe(ws.call("compile", {
    lines: lines.toSpliced(first, 0, "five shimmer", "four backbeat"), bar: 0, inspecting: false,
  }));
});

test("live removal ignores stale renders and restarts from the submitted blocks", async () => {
  const ws = await editor(), first = prelude.length;
  const initial = navigate(ws);
  const [preparing] = command(ws.event("resolved", { id: command(initial, "render")[0], info }), "render");
  ws.event("play");
  const index = first + 3;
  change(ws, index, "five heartbeat");
  const [writing] = command(ws.event("block", { index, selection: "" }), "render");
  change(ws, first, "unfinished-tempo");
  const [watching] = command(ws.event("block", { index, selection: "bar" }), "render");

  const removed = ws.event("remove", { index });
  expect(command(removed, "remove")).toEqual([index]);
  expect(command(removed, "stop")).toBeDefined();
  const [id, , , program, slots] = command(removed, "render");
  expect(slots).not.toContain(index);
  expect(program).not.toContain("unfinished-tempo");
  expect(program).not.toContain("five heartbeat");
  expect(ws.event("tick", { now: 1 })).toEqual([]);
  expect(ws.event("resolved", { id: preparing, info })).toEqual([]);
  expect(ws.event("resolved", { id: writing, info })).toEqual([]);
  expect(ws.event("rejected", { id: watching, index, message: "stale" })).toEqual([]);

  const restarted = ws.event("resolved", { id, info });
  expect(command(restarted, "present")).toBeDefined();
  expect(command(restarted, "start")).toBeDefined();
  expect(command(restarted, "queue")).toBeUndefined();
  expect(command(restarted, "dirty")[first]).toBe(true);
  expect(command(restarted, "render")[4]).toEqual(slots);
  expect(command(ws.event("tick", { now: 2 }), "hits")).toBeDefined();
  expect(command(ws.event("run"), "render")[3]).toContain("unfinished-tempo");
});

test("removing a dependency silences the queued bar and reports the surviving block", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: [...parts("blank"), "{ my-beat ( four-on-the-floor ) } enter", "my-beat"],
  });
  const [initial, , , , order] = command(navigate(ws, "blank"), "render");
  const [definition, caller] = order.slice(-2);
  const [next] = command(ws.event("resolved", { id: initial, info }), "render");
  ws.event("play");
  expect(command(ws.event("resolved", { id: next, info }), "queue")).toBeDefined();

  const removed = ws.event("remove", { index: definition });
  expect(command(removed, "stop")).toBeDefined();
  const [id, , , program, slots] = command(removed, "render");
  const music = await runtime();
  music.recv(program);
  music.advance(barStepLimit);
  const message = music.vm.error();
  expect(message).toBe("undefined symbol my-beat");
  const failed = ws.event("rejected", { id, index: slots.at(-1), message });
  expect(command(failed, "error")).toEqual([caller, message]);
  expect(command(failed, "start")).toBeUndefined();
  expect(command(ws.event("play"), "start")).toBeUndefined();
  expect(ws.event("tick", { now: 1 })).toEqual([]);
});

test("pattern and sound links follow stable slots across inserts, upcoming bars and removal", async () => {
  const first = prelude.length;
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: [
      "four-on-the-floor sine #f64 0.1 gain #u32 100 ms 'kick patch!",
      'bar one = [ "x..." kick triangle #f64 0.1 gain #u32 200 ms \'kick patch! ] when',
      '"X..."',
    ],
  });
  const renderBatch = async batch => {
    const [id, count, inspecting, program, slots] = command(batch, "render");
    const music = await runtime();
    music.recv(program);
    music.advance(barStepLimit);
    const frame = readFrame(music.vm.result(0), count, inspecting);
    assignSlots(frame, slots);
    const next = ws.event("resolved", { id, info: { ...info, ...frame.controls, rows: frame.results.length } });
    return { results: frame.results, next };
  };
  const checkLink = (row, slot, block) => {
    const [pattern] = row.patterns;
    expect(pattern).toMatchObject({ voice: "kick", live: false, writer: slot });
    const strip = ws.call("strip-view", { ...pattern, step: -1 });
    expect(strip[2][1]).toContain("strip kick preview");
    expect(strip[3][1]).toContain(String(slot));
    expect(strip[3][3][2]).toBe(block);
    expect(row.plot).toBeUndefined();
    expect(row.soundLink).toEqual({ voice: "kick", writer: slot });
    expect(ws.call("sound-link", row.soundLink)[3][2]).toBe(block);
  };
  await renderBatch(navigate(ws, "blank"));
  const added = ws.event("add", { before: first + 1, text: "rest kick square #f64 0.1 gain #u32 150 ms 'kick patch!" });
  const inserted = command(added, "add")[0][0];
  const current = await renderBatch(added);
  checkLink(current.results[first], inserted, "Block 2");
  expect(current.results[inserted].patterns[0].live).toBe(true);
  const upcoming = await renderBatch(current.next);
  checkLink(upcoming.results[first], first + 1, "Block 3");
  checkLink(upcoming.results[inserted], first + 1, "Block 3");
  const restored = await renderBatch(ws.event("remove", { index: inserted }));
  expect(restored.results[first].patterns[0].live).toBe(true);
  expect(restored.results[first].patterns[0].writer).toBeUndefined();
  expect(restored.results[first].plot.voice).toBe("kick");
  expect(restored.results[first].soundLink).toBeUndefined();
  checkLink((await renderBatch(restored.next)).results[first], first + 1, "Block 2");
});

test("removing the final kick override restores earlier hits and drops its slider", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: [...parts("blank"), "four-on-the-floor", "rest kick [ shuffle 50 75 1 % ] #u32 58 slider shuffle swing"],
  });
  const playFrame = async batch => {
    const [id, count, , program] = command(batch, "render");
    const music = await runtime();
    music.recv(program);
    music.advance(barStepLimit);
    const frame = readFrame(music.vm.result(0), count);
    ws.event("resolved", { id, info: { ...info, ...frame.controls } });
    return frame;
  };
  const initial = navigate(ws, "blank");
  const index = command(initial, "render")[4].at(-1);
  const muted = await playFrame(initial);
  expect(muted.score.steps.flat()).toHaveLength(0);
  expect(muted.results.at(-2).patterns[0].live).toBe(false);
  expect(muted.controls.sliders.at(-1)[1][0][0]).toBe("shuffle");
  const restored = await playFrame(ws.event("remove", { index }));
  expect(restored.score.steps.map(hits => hits.length).join("")).toBe("1000100010001000");
  expect(restored.results.at(-1).patterns[0]).toMatchObject({ voice: "kick", live: true });
  expect(ws.event("slider", { key: "shuffle", value: 60 })).toEqual([]);
});

test("shared removals survive preset changes and deleted anchors can be reused", async () => {
  const ws = await editor(), first = prelude.length;
  const { lines } = page(navigate(ws));
  const a = lines.length, b = a + 1;
  for (const index of [0, 1, -1, 200]) expect(ws.event("remove", { index })).toEqual([]);
  ws.event("add", { before: first, text: "one" });
  ws.event("add", { before: a, text: "two" });
  ws.event("add", { before: first, text: "three" });
  ws.event("remove", { index: a });
  ws.event("remove", { index: first });
  ws.event("remove", { index: 2 });
  expect(ws.event("remove", { index: 2 })).toEqual([]);
  const share = () => Object.fromEntries(command(ws.event("share"), "share")[0]);
  const link = share();
  expect(link.p17).toBeUndefined();
  expect(link.p18).toBe("two");
  const check = () => {
    const restored = page(navigate(ws, "techno", { ...share(), "x.d0": "1", "x.d1": "1" }));
    expect(restored.lines.slice(0, 2)).toEqual(lines.slice(0, 2));
    expect(restored.lines[2]).toBeUndefined();
    expect(restored.lines[first]).toBeUndefined();
    return restored.rows.slice(0, 3).map(([index]) => index);
  };
  ws.event("select", { requested: "dub" });
  ws.event("select", { requested: "techno" });
  expect(share()).toEqual(link);
  expect(check()).toEqual([b, b + 1, first + 1]);
  const insert = ws.event("add", { before: b + 1, text: "between" });
  expect(command(insert, "add")[0][0]).toBe(a);
  expect(check()).toEqual([b, a, b + 1]);
  expect(page(ws.event("reset")).lines).toEqual(lines);
});

test("removing any block makes room at the limit and a reused slot starts empty", async () => {
  const ws = await editor(), first = prelude.length;
  const initial = navigate(ws);
  const added = page(initial).lines.length;
  for (let i = added; i < 64; i++) ws.event("add", { before: first, text: "" });
  expect(ws.event("add")).toEqual([]);
  ws.event("remove", { index: first + 1 });
  expect(command(ws.event("add"), "add")[0][0]).toBe(64);
  const share = Object.fromEntries(command(ws.event("share"), "share")[0]);
  const reopened = navigate(ws, "techno", share);
  const [id, count, , , slots] = command(reopened, "render");
  expect(count).toBe(64);
  expect(slots).not.toContain(first + 1);
  expect(slots).toContain(64);
  ws.event("resolved", { id, info });
  for (let i = 0; i < 70; i++) {
    const removed = ws.event("remove", { index: added });
    ws.event("resolved", { id: command(removed, "render")[0], info });
    expect(command(ws.event("add"), "add")[0].slice(0, 2)).toEqual([added, ""]);
  }
  expect(command(ws.event("run"), "render")[1]).toBe(64);
});

test("the following bar is ready while stopped, follows a loop and becomes the current bar on advance", async () => {
  const ws = await editor();
  const ready = ws.event("resolved", { id: command(navigate(ws), "render")[0], info });
  const [id, , , program] = command(ready, "render");
  expect(program).toContain("bar #u32 1");
  const wrapped = { ...info, bar: "bar 1", next: 0 };
  expect(command(ws.event("resolved", { id, info: wrapped }), "queue")).toEqual(["bar 1"]);
  const second = ws.event("next");
  expect(command(second, "position")).toEqual([1]);
  expect(command(second, "advance")).toEqual([false]);
  const [loop, , , source] = command(second, "render");
  expect(source).toContain("bar #u32 0");
  expect(command(ws.event("resolved", { id: loop, info }), "queue")).toEqual(["bar 0"]);
  expect(command(ws.event("play"), "render")).toBeUndefined();
  ws.event("tick", { now: 0 });
  const back = ws.event("tick", { now: 0.1 });
  expect(command(back, "position")).toEqual([0]);
  expect(command(back, "render")[3]).toContain("bar #u32 1");
});

function resolveBar(ws, batch, bar, controls = {}) {
  const [id] = command(batch, "render");
  return ws.event("resolved", { id, info: {
    ...info, bar: "bar " + bar, prev: Math.max(0, bar - 1), next: bar + 1, ...controls,
  } });
}

test("live seeks keep playing until the submitted score validates and leave newer drafts alone", async () => {
  const ws = await editor(), index = prelude.length + 3;
  const initial = navigate(ws);
  const ready = resolveBar(ws, initial, 0);
  ws.event("play");
  change(ws, index, "five heartbeat");
  const edit = ws.event("run");
  change(ws, index, "unfinished");
  const seek = ws.event("seek", { bar: 401 });
  expect(command(seek, "stop")).toBeUndefined();
  expect(command(seek, "render")[3]).toBe(ws.call("compile", {
    lines: page(initial).lines.with(index, "five heartbeat"), bar: 401, inspecting: false,
  }));
  expect(resolveBar(ws, edit, 1)).toEqual([]);
  expect(command(ws.event("tick", { now: 0 }), "hits")).toEqual([[[0, 0.025]]]);
  const jumped = resolveBar(ws, seek, 401);
  expect(command(jumped, "stop")).toBeDefined();
  expect(command(jumped, "position")).toEqual([401]);
  expect(command(jumped, "start")).toBeDefined();
  expect(command(jumped, "dirty")[index]).toBe(true);
  expect(command(jumped, "render")[3]).toContain("bar #u32 402");
  expect(resolveBar(ws, ready, 1)).toEqual([]);
  const rewind = ws.event("rewind");
  expect(command(rewind, "render")[3]).toContain("bar #u32 0");
  expect(command(resolveBar(ws, rewind, 0), "start")).toBeDefined();
});

test("pause and stepping follow the visible bar while the scheduler is already across a loop", async () => {
  const ws = await editor();
  resolveBar(ws, navigate(ws), 0);
  const shown = { bar: 37, prev: 29, next: 2 };
  const controls = { bar: "Bridge", prev: 29, next: 2 };
  const bridge = resolveBar(ws, ws.event("seek", { bar: 37 }), 37, controls);
  expect(command(bridge, "counter")).toEqual([37, 29, 2, "Bridge", true]);
  resolveBar(ws, bridge, 2);
  ws.event("play");
  ws.event("tick", { now: 0 });
  expect(command(ws.event("tick", { now: 0.1 }), "position")).toEqual([2]);
  expect(command(ws.event("prev", { shown }), "render")[3]).toContain("bar #u32 29");
  const next = ws.event("next", { shown });
  expect(command(next, "render")[3]).toContain("bar #u32 2");
  const pause = ws.event("play", { shown });
  expect(command(pause, "stop")).toBeDefined();
  expect(command(pause, "render")[3]).toContain("bar #u32 37");
  expect(resolveBar(ws, next, 2)).toEqual([]);
  expect(command(resolveBar(ws, pause, 37, controls), "start")).toBeUndefined();
  expect(ws.event("tick", { now: 1 })).toEqual([]);
  const resume = ws.event("play");
  expect(command(resume, "counter")[0]).toBe(37);
  expect(command(resume, "start")).toBeDefined();
  resolveBar(ws, ws.event("stop"), 37, controls);
  const rewound = resolveBar(ws, ws.event("rewind"), 0);
  expect(command(rewound, "position")).toEqual([0]);
  expect(command(rewound, "start")).toBeUndefined();
});

test("seeks accept the full #u32 range and preserve playback on invalid, stale or failed jumps", async () => {
  const ws = await editor();
  const ready = resolveBar(ws, navigate(ws), 0);
  resolveBar(ws, ready, 1);
  ws.event("play");
  for (const bar of [-1, 0.5, 4294967296, "3", null]) expect(ws.event("seek", { bar })).toEqual([]);
  const last = ws.event("seek", { bar: 4294967295 });
  expect(command(last, "render")[3]).toContain("bar #u32 4294967295");
  const [id] = command(ws.event("seek", { bar: 0 }), "render");
  expect(resolveBar(ws, last, 4294967295, { next: 0 })).toEqual([]);
  const failed = ws.event("rejected", { id, index: prelude.length, message: "broken" });
  expect(command(failed, "error")).toEqual([prelude.length, "broken"]);
  expect(command(failed, "stop")).toBeUndefined();
  ws.event("tick", { now: 0 });
  expect(command(ws.event("tick", { now: 0.1 }), "position")).toEqual([1]);
  expect(command(ws.event("run"), "render")[3]).toContain("bar #u32 2");
});

test("a broken following bar previews the repeat without replacing the current score", async () => {
  const ws = await editor();
  const ready = ws.event("resolved", { id: command(navigate(ws), "render")[0], info });
  const [id] = command(ready, "render");
  const failure = ws.event("rejected", { id, index: prelude.length, message: "broken" });
  expect(command(failure, "repeat")).toEqual(["bar 0"]);
  expect(command(failure, "error")).toBeUndefined();
  expect(command(failure, "status")).toEqual(["Bar 1 · Block 1 · broken", "error"]);
  expect(command(ws.event("play"), "start")).toBeDefined();
  expect(command(ws.event("tick", { now: 0 }), "hits")).toBeDefined();
});

test("an accepted edit replaces the following bar and suspends source pulses only for changed blocks", async () => {
  const ws = await editor();
  const resolve = (batch, bar) => ws.event("resolved", { id: command(batch, "render")[0], info: { ...info, bar } });
  const ready = resolve(navigate(ws), "bar 0");
  expect(command(resolve(ready, "bar 1"), "queue")).toEqual(["bar 1"]);
  ws.event("play");
  const earlier = ws.event("run");
  const index = prelude.length + 3;
  change(ws, index, '"X..............." kick');
  const edit = ws.event("run");
  expect(resolve(earlier, "bar 1")).toEqual([]);
  expect(command(resolve(edit, "bar 1"), "queue")).toEqual(["bar 1", [index]]);
  expect(command(ws.event("tick", { now: 0 }), "hits")).toBeDefined();
  expect(command(ws.event("tick", { now: 0.1 }), "advance")).toBeDefined();
});

test("seq subdivides nested groups and compact strings before projecting the preview onto the meter", async () => {
  const run = await render();
  const groove = run("[ X [ x x ] . X ] seq kick", 0, starter);
  expect(groove.kick).toBe("X...x.x.....X...");
  expect(groove.score.steps.map(hits => hits.length).join("")).toBe("1000101000001000");
  const melody = run('A minor [ "12" [ . 3 ] 4 ] seq pluck', 0, starter);
  expect(melody.pluck).toBe("1..2....3..4....");
  expect(run("A minor seven eight meter [ 1 [ 2 3 ] 4 5 ] seq bass", 0, starter).bass).toBe("1...23.4...5..");
  // Half a bar is 1.5 steps, even when written as the midpoint of the fourth seventh.
  expect(run("three sixteen meter [ . . . [ . x ] . . . ] seq hat", 0, starter).hat).toBe("..x");
});

test("alt cycles by bar and stack keeps simultaneous hits even in the same voice", async () => {
  const run = await render();
  const code = `A minor [ [ 1 3 5 ] [ 8 . 6 3 ] ] alt pluck
    [ [ X . X . ] [ x x . x ] ] stack hat`;
  const first = run(code, 0, starter), answer = run(code, 1, starter);
  expect(first.pluck).toBe("1....3.....5....");
  expect(answer.pluck).toBe("8.......6...3...");
  expect(run(code, 12, starter).pluck).toBe(first.pluck);
  expect(first.hat).toBe("x...x...X...x...");
  expect(first.score.steps[0]).toHaveLength(3);
  expect(first.score.cues[0]).toEqual([["hat", 0], ["hat", 0], ["pluck", 0]]);
  expect(first.score.steps[8]).toHaveLength(1);
});

test("fast and slow change the pattern clock and every can reverse a single bar", async () => {
  const run = await render();
  const code = `A minor [ 1 2 3 4 ] seq two slow bass
    [ 1 2 3 4 ] two fast four every [ rev ] when one shift pluck`;
  const bars = [0, 1, 2, 3].map(bar => run(code, bar, starter));
  expect(bars.map(b => b.bass)).toEqual(["1.......2.......", "3.......4.......", "1.......2.......", "3.......4......."]);
  expect(bars[0].pluck).toBe(".2.3.4.1.2.3.4.1");
  expect(bars[2].pluck).toBe(bars[0].pluck);
  expect(bars[3].pluck).toBe(".3.2.1.4.3.2.1.4");
  expect(bars.every(b => b.score.bpm === 120 && b.score.steps.length === 16)).toBe(true);
});

test("fast can exceed 64 hits per voice while respecting the per-step audio budget", async () => {
  const run = await render();
  const { kick, score } = run("sixteen four meter [ x ] #u32 64 fast kick", 0, starter);
  expect(kick).toBe("x".repeat(64));
  expect(score.steps.flat()).toHaveLength(64);
  const dense = run("[ x ] #u32 128 fast kick", 0, starter);
  expect(dense.score.steps.flat()).toHaveLength(128);
  const pattern = dense.results[prelude.length].patterns[0];
  expect(pattern.markers).toHaveLength(128);
  expect(noteBoxes(await editor(), pattern)).toHaveLength(128);
  expect(sourceSteps("[ x ] #u32 128 fast kick", [pattern], 0)[0]).toEqual([[2, 1]]);
  expect(() => run("one sixteen meter [ x ] #u32 17 fast kick", 0, starter)).toThrow("16 sounds");
});

test("fractional onsets survive playback, swing, previews and per-hit settings", async () => {
  const run = await render();
  const code = `[ x X x ] seq hat
    'hat-sound layers noise #u32 80 ms #f64 0.1 gain
    [ #f64 -1 #f64 0 #f64 1 ] per-hit pan mix set`;
  const { score, results } = run(code);
  const hits = score.steps.flatMap((step, i) => step.map(([layer]) =>
    [score.clock.offsets[i] + layer.delay, layer.pan]));
  expect(hits).toHaveLength(3);
  hits.forEach(([at, pan], i) => {
    expect(at).toBeCloseTo(i * 2 / 3, 10);
    expect(pan).toBe(i - 1);
  });
  expect(results.at(-1).patterns[0].markers).toEqual([[0, "x", 1 / 3], [1 / 3, "X", 2 / 3], [2 / 3, "x", 1]]);
  const swung = run("#u32 75 swing " + code, 9).score;
  expect(swung.cues[5][0][1]).toBeCloseTo(0.0625 / 3, 10);
  expect(swung.steps[5][0][0].delay).toBeCloseTo(0.0625 / 3, 10);
  const close = run("[ x ] #u32 32 fast kick", 0, starter).score;
  expect(close.steps[0]).toHaveLength(2);
  expect(close.steps[0][1][0].delay).toBe(0.0625);
  expect(run("[ x x x ] seq", 0, [], true).results.at(-1).patterns[0].markers).toHaveLength(3);
});

test("degrade thins hits by decision, seed and bar while preserving rests and accents", async () => {
  const run = await render();
  const source = "X.xx".repeat(4);
  const hats = (percent, bar) => run(`"${source}" seven #u32 ${percent} degrade hat`, bar, starter).hat;
  expect(hats(0, 0)).toBe(source);
  expect(hats(100, 0)).toBe(".".repeat(16));
  const drops = run('[ seven + #u32 35 chance [ "x" ] [ "." ] if ] steps say', 7).results.at(-1).text;
  const expected = [...source].map((hit, i) => drops[i] === "x" ? "." : hit).join("");
  expect(hats(35, 7)).toBe(expected);
  expect(hats(35, 8)).not.toBe(expected);
  expect(run(`#u32 123 seed! "${source}" seven #u32 35 degrade hat`, 7, starter).hat).not.toBe(expected);
  expect(hats(35, 7)).toBe(expected);
});

test("pattern combinators reject invalid subdivisions, factors and probabilities", async () => {
  const run = await render();
  expect(() => run("[ X [ ] ] seq")).toThrow("nonempty");
  expect(() => run("[ X [ x ? ] ] seq")).toThrow("in seq");
  expect(() => run("[ X #t ] seq")).toThrow("symbols");
  expect(() => run("[ ] alt")).toThrow("at least one");
  expect(() => run("[ X ] zero slow")).toThrow("factor");
  expect(() => run("[ X ] zero fast")).toThrow("factor");
  expect(() => run("[ X ] seven #u32 101 degrade")).toThrow("percentage");
});

test("monitor mutes and solo change the sound while preserving the program and pattern strips", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: [...parts("blank"), "four-on-the-floor offbeat-hats"],
  });
  const first = navigate(ws, "blank");
  const check = async commands => {
    const [id, count, , program] = command(commands, "render");
    const music = await runtime();
    music.recv(program);
    music.advance(barStepLimit);
    const frame = readFrame(music.vm.result(0), count);
    ws.event("resolved", { id, info: { ...info, ...frame.controls } });
    expect(frame.results.at(-1).patterns.map(p => p.voice)).toEqual(["kick", "hat"]);
    return frame.score.steps.map(step => step.length).join("");
  };
  const mix = (voice, isolate = false) => ws.event("mix", { voice, isolate });
  const together = "1010101010101010";
  expect(await check(first)).toBe(together);
  expect(await check(mix("kick"))).toBe("0010001000100010");
  expect(await check(mix("kick", true))).toBe("1000100010001000");
  expect(await check(mix("kick", true))).toBe("0010001000100010");
  expect(Object.fromEntries(command(ws.event("share"), "share")[0])).toEqual({ preset: "blank" });
  expect(await check(mix(""))).toBe(together);
});

test("removing a slider immediately forgets only its manual value", async () => {
  const ws = await editor(), first = prelude.length;
  const sliders = [first, first + 1].map((id, i) => [id, [["s" + i, 0, 100, 1, "", 70, "slider"]]]);
  const resolve = batch => ws.event("resolved", { id: command(batch, "render")[0], info: { ...info, sliders } });
  resolve(navigate(ws));
  resolve(ws.event("slider", { key: "s0", value: 70 }));
  resolve(ws.event("slider", { key: "s1", value: 70 }));
  ws.event("remove", { index: first });
  const params = Object.fromEntries(command(ws.event("share"), "share")[0]);
  expect(params["v.s0"]).toBeUndefined();
  expect(params["v.s1"]).toBe("70");
});

test("a supersaw carrier can be pitched an octave down and sing a different line per bar", async () => {
  const run = await render();
  const block = parts("blocks").find(s => s.startsWith('#c "Voice · Supersaw'));
  for (let bar = 0; bar < 3; bar++) {
    const { score, plots } = run("A minor\n\n" + block, bar);
    expect(score.steps.flat()).toHaveLength(5);
    expect(plots.chord.patch[0]).toMatchObject({
      wave: "sawtooth", unison: 16, voice: { mode: "vocoder", clarity: 0 },
    });
    expect(plots.chord.patch).toEqual(score.steps[0][0]);
    // The line opens on degree five in A minor, a fifth above the lowered root.
    expect(plots.chord.patch[0].pitch[0].value).toBeCloseTo(110 * 2 ** (7 / 12));
  }
  expect(() => run(melody("saw #u32 101 unison"))).toThrow("0 to 100");
  expect(() => run(melody("noise five unison"))).toThrow("pitched oscillator");
  expect(() => run(melody("saw #f64 0.2 gain #u32 300 ms mix #f64 0.5 pitch"))).toThrow("after mix");
});

test("every line of every vocal block has one syllable per note", async () => {
  const run = await render();
  const voices = parts("blocks").filter(s => s.startsWith('#c "Voice ·'));
  expect(voices.length).toBeGreaterThanOrEqual(7);
  for (const block of voices) {
    const lineLengths = ["", "seven eight meter", "three four meter"].map(meter => {
      const { score } = run(source("blank"), 0, [meter, block]);
      return score.steps.flat().filter(patch => patch.some(layer => layer.voice)).length;
    });
    const lines = [...block.split(/\bchord\n/)[1].matchAll(/"([^"]+)"/g)];
    expect(lines.length).toBeGreaterThan(0);
    for (const [line] of lines) {
      const count = Number(run(line + " lyric-words size >str say").results.at(-1).text);
      expect(lineLengths, line).toEqual([count, count, count]);
    }
  }
});

function noteBoxes(ws, pattern) {
  const view = ws.call("strip-view", { ...pattern, step: 0 });
  return view.slice(2).filter(child => child[0] === "b").map(([, attrs, span]) => {
    const attr = name => attrs[attrs.indexOf(name) + 1];
    return { start: +attr("data-step"), end: +attr("data-end"), style: attr("style"),
      kind: attr("class"), glyph: span[2] };
  });
}

test("the strip gives overlapping notes independent ends and reuses free lanes", async () => {
  const run = await render(), ws = await editor();
  const pattern = run("A minor [ [ 1 3 5 ] [ 8 . ] ] stack pluck", 0, starter).results[prelude.length].patterns[0];
  const notes = noteBoxes(ws, pattern);
  expect(notes.map(n => [n.glyph, n.start, n.end])).toEqual([
    ["1", 0, 16 / 3], ["8", 0, 8], ["3", 16 / 3, 32 / 3], ["5", 32 / 3, 16],
  ]);
  expect(notes.map(n => n.style.split("--lane:")[1])).toEqual(["0", "1", "0", "0"]);
  expect(notes[1].style).toContain("width:50.0%");
  expect(noteBoxes(ws, { ...pattern, markers: [[0, "X"]] })[0].end).toBe(1);
});

test("a held note extends through successive previews without adding attacks or obscuring new notes", async () => {
  const run = await render(), ws = await editor();
  const music = "A minor [ 1 5 ] five slow pluck";
  const bars = [0, 1, 2, 3].map(bar => run(music, bar, starter));
  for (let i = 1; i < bars.length; i++) continueNotes(bars[i - 1], bars[i]);
  const parts = bars.map(({ results }) => noteBoxes(ws, results[prelude.length].patterns[0]));
  expect(parts.map(notes => notes.map(n => [n.glyph, n.start, n.end]))).toEqual([
    [["1", 0, 16]], [["1", 0, 16]], [["1", 0, 8], ["5", 8, 16]], [["5", 0, 16]],
  ]);
  expect(parts[0][0].kind).toBe("onset continues");
  expect(parts[1][0].kind).toBe("onset held continues");
  expect(parts[2][0].kind).toBe("onset held");
  const mixed = run('A minor "8..." pluck', 1, starter);
  continueNotes(bars[0], mixed);
  const notes = noteBoxes(ws, mixed.results[prelude.length].patterns[0]);
  expect(notes.map(n => n.glyph)).toEqual(["1", "8", "8", "8", "8"]);
  expect(notes[1].end).toBe(1);
  expect(bars.map(b => b.score.steps.flat().length)).toEqual([1, 0, 1, 0]);
});

test("stepping back restores a tie while changing programs clears it", async () => {
  const run = await render(), history = noteTrail();
  const bar = i => run("A minor [ 5 ] three slow bass", i, starter);
  const a = bar(0), b = bar(1), c = bar(2);
  history.present(a);
  history.preview(b);
  history.advance(b, true);
  history.preview(c);
  history.advance(c, true);
  const previous = bar(1);
  history.present(previous);
  expect(previous.results[prelude.length].patterns[0].held).toEqual([[-1, "5", 2]]);
  history.reset();
  const fresh = bar(1);
  history.present(fresh);
  expect(fresh.results[prelude.length].patterns[0].held).toBeUndefined();
});

test("per-step controls on a seven-beat meter stay on the grid after a seek", async () => {
  const run = await render();
  const { score } = run(`seven eight meter [ x x x x x x x ] seq hat
    'hat-sound layers noise [ #f64 0.1 #f64 0.2 ] per-step gain #u32 80 ms mix set`, 15);
  expect(score.steps.map(step => step.length).join("")).toBe("10101010101010");
  expect(score.steps.flat(2).map(layer => layer.gain[1].value)).toEqual(Array(7).fill(0.074));
});

test("two vocoders on the same chord have independent analysers, lyrics and modulators", async () => {
  const run = await render(), ws = await editor();
  const duet = parts("blocks").find(s => s.startsWith('#c "Voice · Two vocoders'));
  const { score, controls } = run("A minor\n\n" + duet);
  const ids = ["vocoder-chord-1", "vocoder-chord-2"];
  expect(Object.keys(controls.meters)).toEqual(ids);
  expect(score.steps[0][0].map(layer => layer.voice.meter)).toEqual(ids);
  const page = navigate(ws);
  const changes = ws.event("resolved", { id: command(page, "render")[0], info: { ...info, ...controls, clock: score.clock } });
  const panels = command(changes, "meters");
  expect(panels.map(panel => panel.at(-1).slice(2).map(s => s[2]).join(" ")))
    .toEqual(["come and sing with me", "we can shake the sky"]);
  expect(ids.map(id => ws.call("meter-frame", { id, samples: [], rate: 48000, now: 0 })[0]))
    .toEqual(["16 bands · 115 Hz", "16 bands · 170 Hz"]);
  const audio = ws.audio("audio-step", { graph: score.master.graph, patches: score.steps[0], rate: 48000 });
  expect(audio.filter(c => c[2] === "tap").map(c => c[3])).toEqual(ids);
  const crowded = duet.replace('"5...3.1.5...8..." seq', '[ [ . 1 ] [ . 3 ] [ . 5 ] [ . 8 ] ] stack');
  expect(() => run("A minor\n\n" + crowded)).toThrow(/Step 9 starts 8 vocal layers .*chord 1, chord 2/);
});

test("the air playhead follows the actual branch, phrase and rotation across the entire Chiptune cycle", async () => {
  const run = await render(), blocks = parts("chiptune");
  const row = blocks.findIndex(s => s.startsWith('#c "Air · grab'));
  const code = blocks[row];
  const choices = [...code.matchAll(/"([xX.]+)"/g)].map(m => m.index + 1);
  const seen = new Set();
  for (let bar = 0; bar < 24; bar++) {
    const { patterns } = run(source("chiptune"), bar).results[prelude.length + row];
    const [{ notes, decisions }] = patterns;
    const branch = bar < 8 || bar >= 20 ? 4 : bar < 12 ? 3 : bar < 16 ? 4 : 1;
    expect(decisions[0]).toEqual(["cond", branch]);
    const phrase = branch === 1 ? decisions[1][1] : branch === 3 ? 2 : 3;
    const original = code.slice(choices[phrase], choices[phrase] + 16);
    const shift = (original + original).indexOf(notes);
    expect(shift).toBeGreaterThanOrEqual(0);
    if (branch === 1) expect(shift).toBe(bar % 4);
    seen.add(phrase);
    const route = [], steps = sourceSteps(code, patterns, bar, route);
    const active = route.map(([start, len]) => code.slice(start, start + len));
    expect(active).toEqual(expect.arrayContaining(["cond", "air", branch === 1 ? "shift" : "vary"]));
    expect(active.includes("boss?")).toBe(branch === 1);
    expect(active.includes("choose")).toBe(branch === 1);
    expect(active.includes("secret?")).toBe(branch === 3);
    for (let i = 0; i < 16; i++) {
      const start = choices[phrase] + (i + shift) % 16;
      expect(steps[i]).toEqual([[start, 1]]);
      expect(code[start]).toBe(notes[i]);
    }
  }
  expect(seen.size).toBe(4);
});

// Jungle's phrases have distinct rhythms. Match the bass by rhythm so a
// change of chord root still points at the original scale degree.
function jungleOffsets(code, notes, spliced) {
  const rhythm = text => text.replace(/[1-8]/g, "#");
  const phrases = spliced ? [notes.slice(0, 8), notes.slice(8)] : [notes];
  return phrases.flatMap(phrase => {
    const start = rhythm(code).indexOf('"' + rhythm(phrase) + '"') + 1;
    expect(start, phrase).toBeGreaterThan(0);
    return Array.from(phrase, (_, i) => [[start + i, 1]]);
  });
}

test("the Jungle snare follows both spliced halves, half-time and fills across all 32 bars", async () => {
  const run = await render(), piece = source("jungle"), blocks = parts("jungle");
  const row = blocks.findIndex(s => s.startsWith('#c "Snare · dodge'));
  const code = blocks[row];
  for (let bar = 0; bar < 32; bar++) {
    const { patterns } = run(piece, bar).results[prelude.length + row];
    const [{ notes }] = patterns;
    const halfTime = bar >= 16 && bar < 24;
    const fill = bar % 8 === 7;
    const route = [], spliced = !halfTime && !fill;
    expect(sourceSteps(code, patterns, bar, route), `bar ${bar}: ${notes}`).toEqual(jungleOffsets(code, notes, spliced));
    const active = route.map(([start, len]) => code.slice(start, start + len));
    expect(active.includes("splice")).toBe(spliced);
    expect(active.includes("three")).toBe(spliced);
    expect(active.includes("four")).toBe(!halfTime && fill);
  }
});

test("the Jungle hat follows repeats, shifted Euclidean hits, lace and fills across all 32 bars", async () => {
  const run = await render(), piece = source("jungle"), blocks = parts("jungle");
  const row = blocks.findIndex(s => s.startsWith('#c "Hat · shift'));
  const code = blocks[row];
  const [first, euclid, third, base, ornaments, fill] = [...code.matchAll(/"[.xX]+"/g)].map(m => m.index + 1);
  // Ask Form to play the same decisions with distinct glyphs. This identifies
  // the original x in XxxxX and even a rest replaced by another rest in lace.
  const probes = ['"12345" eleven euclid cut shift', '"1.3." four-times "5678" #u32 20 #u32 70 lace'];
  for (let bar = 0; bar < 32; bar++) {
    const { results } = run(piece, bar, probes);
    const { patterns } = results[prelude.length + row];
    const steps = sourceSteps(code, patterns, bar);
    const [pulses, lace] = results.slice(-2).map(result => result.patterns[0].notes);
    for (let i = 0; i < 16; i++) {
      let at;
      if (bar % 8 === 7) at = fill + i;
      else if (bar < 8) at = first + i % 8;
      else if (bar < 16) {
        if (pulses[i] === ".") {
          expect(steps[i]).toEqual([[code.indexOf("euclid"), "euclid".length]]);
          continue;
        }
        at = euclid + Number(pulses[i]) - 1;
      } else if (bar < 24) at = third + i % 8;
      else at = (Number(lace[i]) > 4 ? ornaments : base) + i % 4;
      expect(code[at]).toBe(patterns[0].notes[i]);
      expect(steps[i], `bar ${bar}, step ${i}`).toEqual([[at, 1]]);
    }
  }
});

test("the Jungle kick and bass track spliced phrases through when, fills and harmony", async () => {
  const run = await render(), piece = source("jungle"), blocks = parts("jungle");
  const rows = ["Kick · splice", "Bass · lock"].map(title => blocks.findIndex(s => s.includes(title)));
  for (let bar = 0; bar < 32; bar++) {
    const { results } = run(piece, bar);
    const spliced = (bar < 16 || bar >= 24) && bar % 8 !== 7;
    for (const row of rows) {
      const { patterns } = results[prelude.length + row];
      const [{ voice, notes }] = patterns;
      if (notes === ".".repeat(16)) continue; // Generated rest has no written glyphs.
      const expected = jungleOffsets(blocks[row], notes, spliced);
      expect(sourceSteps(blocks[row], patterns, bar), `${voice} bar ${bar}: ${notes}`).toEqual(expected);
    }
  }
});

test("Orbit's groups move identical phrases with their written positions in 7/8", async () => {
  const run = await render(), piece = source("orbit"), blocks = parts("orbit");
  const row = blocks.findIndex(s => s.startsWith('#c "Hat · start'));
  const code = blocks[row], left = code.indexOf("X.x."), right = code.indexOf("X.x.", left + 1);
  for (const bar of [0, 4, 8]) {
    const { patterns } = run(piece, bar).results[prelude.length + row];
    const steps = sourceSteps(code, patterns, bar);
    expect(steps).toHaveLength(14);
    for (let i = 0; i < 8; i++) {
      expect(steps[(bar === 4 ? 6 : 0) + i]).toEqual([[(i < 4 ? left : right) + i % 4, 1]]);
    }
  }
});

test("euclid-in pulses written notes and rests and marks generated rests on the fitted grid", async () => {
  const run = await render();
  for (const [phrase, expected] of [
    ['"358" three seven euclid-in', "3--5-8-"],
    ['"35." five seven euclid-in two fast', "3-5.-353-5.-35"],
  ]) {
    const code = phrase + " pluck", route = [];
    const { patterns } = run("A minor\n\n" + code, 2, starter).results[prelude.length + 1];
    const steps = sourceSteps(code, patterns, 2, route);
    const rest = [code.indexOf("euclid-in"), "euclid-in".length];
    expect(route).toContainEqual(rest);
    expect(Object.keys(steps)).toHaveLength(expected.length);
    for (const [i, glyph] of [...expected].entries()) {
      const step = Math.round(i * 16e6 / expected.length) / 1e6;
      expect(steps[step]).toEqual([glyph === "-" ? rest : [code.indexOf(glyph), 1]]);
    }
  }
});

test("selectors inside helpers preserve the chosen literal through swap and concatenation", async () => {
  const run = await render();
  const code = '[ "X." "X." ] take "x." swap + kick';
  const base = '{ take ( two one held ) } enter';
  const direct = code.replace("take", "two one held");
  for (const bar of [0, 2, 4, 6]) {
    const { results } = run([base, direct, code].join("\n\n"), bar, starter);
    const { patterns } = results[prelude.length + 2];
    const choice = results[prelude.length + 1].patterns[0].decisions[0][1];
    const steps = sourceSteps(code, patterns, bar);
    expect(steps[0]).toEqual([[code.indexOf("x."), 1]]);
    expect(steps[2]).toEqual([[choice ? code.lastIndexOf("X.") : code.indexOf("X."), 1]]);
  }
});

test("a renamed helper selects the actual ending even with identical alternatives and a local override", async () => {
  const run = await render();
  const code = '"x..." [ "X..." "X..." ] finish kick';
  const base = '{ finish ( one get + ) } enter';
  for (const [definition, at] of [
    [base, code.lastIndexOf("X")],
    [base + ' { finish ( zero get + ) } enter', code.indexOf("X")],
  ]) {
    const { patterns } = run(definition + "\n\n" + code, 0, starter).results[prelude.length + 1];
    const steps = sourceSteps(code, patterns, 0);
    expect(steps[4]).toEqual([[at, 1]]);
    expect(steps[15]).toEqual([[at + 3, 1]]);
  }
});

test("playback follows identical branches, nested eval and literal arms without changing the program", async () => {
  const run = await render();
  for (const [code, last] of [
    ['#f [ "1." ] [ "1." ] if bass', true],
    ['#f [ "1." bass ] [ "1." bass ] if', true],
    ['[ [ #t [ "1." ] [ "2." ] if ] ] zero get eval bass', false],
    ['[ "1." "1." ] #i32 1 get bass', true],
    ['#t "1." "1." if bass', false],
    ['#t "1." when bass', false],
    ['#f #u when "1." bass', false],
    ['literal if drop "1." bass', false],
  ]) {
    const { patterns } = run("C major\n\n" + code, 0, starter).results[prelude.length + 1];
    const steps = sourceSteps(code, patterns, 0);
    const start = (last ? code.lastIndexOf('"1.') : code.indexOf('"1.')) + 1;
    expect(steps[0], code).toEqual([[start, 1]]);
    expect(steps[1], code).toEqual([[start + 1, 1]]);
  }
});

test("the notebook starts silent and only loads an example when selected or linked", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: parts("blank"), techno: parts("techno"), jam: parts("jam"),
  });
  const first = page(navigate(ws, ""));
  expect(first.name).toBe("blank");
  expect(first.lines.slice(prelude.length)).toEqual(parts("blank"));
  change(ws, prelude.length, "A minor");
  expect(page(ws.event("select", { requested: "jam" })).name).toBe("jam");
  expect(page(ws.event("select", { requested: "blank" })).lines[prelude.length]).toBe("A minor");
  expect(page(navigate(ws, "techno", { p0: "D major" })).lines[prelude.length]).toBe("D major");
  expect(page(navigate(ws, "unknown")).name).toBe("blank");
});

test("the blank notebook explains silence and Play Jam keeps edits and starts after rendering", async () => {
  const ws = createWorkspace((await runtime()).vm, source("workspace"), prelude, {
    blank: parts("blank"), jam: parts("jam"),
  });
  const blank = resolveBar(ws, navigate(ws, ""), 0, { notes: false });
  expect(command(blank, "status")[0]).toContain("no notes");
  expect(command(ws.event("play"), "status")[0]).toContain("no new notes");
  change(ws, prelude.length, "A minor");
  const jam = ws.event("play-jam");
  expect(page(jam).name).toBe("jam");
  expect(command(jam, "unlock")).toBeDefined();
  expect(command(jam, "start")).toBeUndefined();
  expect(command(resolveBar(ws, jam, 0), "start")).toBeDefined();
  expect(page(ws.event("select", { requested: "blank" })).lines[prelude.length]).toBe("A minor");
});

test("Play during a seek unlocks immediately and an audio error allows a retry", async () => {
  const ws = await editor();
  resolveBar(ws, navigate(ws), 0);
  const seek = ws.event("seek", { bar: 23 });
  expect(command(ws.event("play"), "unlock")).toBeDefined();
  expect(command(resolveBar(ws, seek, 23), "start")).toBeDefined();
  const error = ws.event("audio-error", { message: "Sound blocked" });
  expect(command(error, "playing")).toEqual([false]);
  expect(command(error, "stop")).toBeDefined();
  expect(command(error, "status")).toEqual(["Audio · Sound blocked", "error"]);
  expect(ws.event("tick", { now: 1 })).toEqual([]);
  const retry = ws.event("play");
  expect(command(retry, "counter")[0]).toBe(23);
  expect(command(retry, "start")).toBeDefined();
});
