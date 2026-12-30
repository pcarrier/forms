import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return compile.callable(source, signature);
}
const menu = kernel("menu"), settings = kernel("settings"), panel = kernel("panel");
const ready = 0, playing = 1, paused = 2, ended = 3;
const toggle = 6, restart = 7, counterclockwise = 9, lower = 12, higher = 13, music = 14, sfx = 16;
const previous = 17, next = 18, options = 19, cancel = 20, skip = 23, load = 25, apply = 26;
const navigate = 27, share = 28, save = 29, address = 30;

test("menu navigation wraps rows and choices, steps sliders and forwards level changes", () => {
  expect(menu(previous, paused, 0, 7, 2, 6)).toEqual([navigate, 6, 2, 0]);
  expect(menu(next, paused, 6, 7, 2, 6)).toEqual([navigate, 0, 2, 0]);
  expect(menu(lower, ready, 3, 8, 0, 6)).toEqual([navigate, 3, 5, -1]);
  expect(menu(higher, ready, 3, 8, 5, 6)).toEqual([navigate, 3, 0, 1]);
  for (const [command, step] of [[lower, -1], [higher, 1]]) {
    expect(menu(command, paused, 1, 7, 0, 0)).toEqual([navigate, 1, 0, step]);
    expect(menu(command, paused, 2, 7, 0, 1)).toEqual([command, 2, 0, 0]);
  }
});

test("the open menu routes apply, cancel, restart and audio without sending piece inputs", () => {
  for (const [command, expected] of [
    [toggle, apply], [options, apply], [cancel, cancel], [counterclockwise, cancel],
    [restart, restart], [music, music], [sfx, sfx], [5, skip], [10, skip],
  ]) {
    expect(menu(command, paused, 2, 7, 1, 2)).toEqual([expected, 2, 1, 0]);
  }
  expect(menu(restart, ready, 0, 7, 0, 2)[0]).toBe(skip);
});

const entropy = 456, dealSeed = 123;
function board(mode) {
  const state = new Uint32Array(112);
  state[77] = mode;
  state[101] = dealSeed;
  return state;
}

function rules({ duel = 0, ghost = 1, hold = 1, preview = 5, pieces = 0, best = 1, keybar = 0, seed } = {}) {
  const kind = seed === undefined ? 0 : seed === null ? 2 : 1;
  return [duel, ghost, hold, preview, pieces, best, keybar, kind, seed ?? 0];
}
function commit(action, current, draft, mode = ready, level = 0) {
  return settings(rules(current), [...rules(draft), level], board(mode), action, entropy);
}

test("an unpinned link keeps local rules but takes the player count from the link", () => {
  const saved = { ghost: 0, hold: 0, preview: 2, pieces: 1, keybar: 1 };
  for (const seed of [undefined, null]) {
    expect(commit(load, saved, { duel: 1, seed }, ready, 9)).toEqual([
      ...rules({ ...saved, duel: 1 }), restart, entropy, 0, false,
    ]);
  }
});

test("a pinned link overrides saved rules and restores level without overwriting local preferences", () => {
  const saved = { ghost: 0, hold: 0, preview: 0, pieces: 1, keybar: 1 };
  for (const [seed, level, expected] of [[0, 15, 15], [0xffff_ffff, 7, 7], [42, 0, 1], [42, 16, 1]]) {
    expect(commit(load, saved, { seed }, playing, level)).toEqual([
      ...rules({ seed, keybar: 1 }), restart, seed, expected, false,
    ]);
  }
});

test("changing players, sequence or seed deals again, while other edits preserve the board", () => {
  for (const change of [{ duel: 1 }, { pieces: 1 }]) {
    expect(commit(apply, {}, change)).toEqual([...rules(change), restart, dealSeed, 0, !!change.pieces]);
  }
  expect(commit(apply, {}, { seed: 0 })).toEqual([...rules({ seed: 0 }), restart, 0, 0, false]);
  expect(commit(apply, { seed: 1 }, { seed: 0 })).toEqual([...rules({ seed: 0 }), restart, 0, 0, false]);
  expect(commit(apply, { seed: 0 }, {})).toEqual([...rules(), restart, dealSeed, 0, false]);
  expect(commit(restart, {}, {})).toEqual([...rules(), restart, entropy, 0, false]);
  for (const change of [{ ghost: 0 }, { hold: 0 }, { preview: 0 }, { keybar: 1 }]) {
    expect(commit(apply, {}, change)).toEqual([...rules(change), apply, entropy, 0, !change.keybar]);
  }
});

test("resume preserves the active deal, but restart accepts the proposed players and generator", () => {
  const current = { seed: 0 };
  const visible = { ghost: 0, hold: 0, preview: 1, keybar: 1 };
  const draft = { ...visible, duel: 1, pieces: 1, seed: 99 };
  expect(commit(apply, current, draft, paused)).toEqual([...rules({ ...visible, seed: 0 }), toggle, 0, 0, true]);
  expect(commit(restart, current, draft, paused)).toEqual([...rules({ ...draft, seed: 0 }), restart, 0, 0, true]);
  expect(commit(apply, {}, { duel: 1, pieces: 1, seed: dealSeed }, paused)).toEqual([
    ...rules(), toggle, entropy, 0, false,
  ]);
});

function project(current, { draft = current, mode = ready, pads = 0, controller = false } = {}) {
  return panel(rules(current), rules(draft), board(mode), pads, controller);
}

test("device hints and the key bar follow the live match independently of the draft", () => {
  expect(project({}).slice(0, 5)).toEqual([1, false, false, 0, 3]);
  expect(project({}, { controller: true })[2]).toBe(true);
  expect(project({ keybar: 1 })[2]).toBe(true);
  const duel = { duel: 1 };
  expect(project(duel).slice(0, 5)).toEqual([2, true, true, 0, 3]);
  expect(project(duel, { pads: 1 }).slice(0, 5)).toEqual([2, false, true, 0, 1]);
  expect(project(duel, { pads: 2 }).slice(0, 5)).toEqual([2, false, true, 1, 2]);
  expect(project(duel, { mode: paused }).slice(5, 10)).toEqual([true, true, true, true, false]);
  expect(project(duel, { mode: paused, pads: 1 })[8]).toBe(false);
  expect(project({}, { mode: ended })[5]).toBe(true);
});

test("the panel distinguishes auto, fixed, invalid and locked seeds and prioritizes restart hints", () => {
  expect(project({}).slice(10)).toEqual([false, false, 0, 0, false]);
  expect(project({ seed: 0, pieces: 1 }).slice(10)).toEqual([false, true, 1, 1, true]);
  expect(project({}, { draft: { seed: null } }).slice(10)).toEqual([true, true, 1, 0, false]);
  expect(project({}, { draft: { duel: 1 } })[13]).toBe(3);
  expect(project({}, { draft: { duel: 1 }, pads: 1 })[13]).toBe(2);
  for (const draft of [{ duel: 1 }, { pieces: 1 }]) {
    expect(project({}, { mode: paused, draft }).slice(9)).toEqual([true, false, false, 2, 4, true]);
  }
});

const link = kernel("link"), events = kernel("events");

test("addresses, shared deals and saved options have distinct scopes", () => {
  const match = board(ready);
  match[109] = 4;
  const draft = { duel: 1, ghost: 0, preview: 2, pieces: 1, keybar: 1 };
  expect(link(rules(draft), match, address)).toEqual([false, dealSeed, 4, 1, -1, -1, -1, -1, 1]);
  expect(link(rules(draft), match, share)).toEqual([true, dealSeed, 4, 1, 0, 1, 2, 1, 1]);
  for (const seed of [0, 0xffff_ffff]) {
    const fixed = rules({ ...draft, seed });
    expect(link(fixed, match, address)).toEqual([true, seed, 4, 1, 0, 1, 2, 1, 1]);
    expect(link(fixed, match, share)).toEqual(link(fixed, match, address));
    expect(link(fixed, match, save)).toEqual([false, seed, 4, -1, 0, 1, 2, 1, 1]);
  }
});

test("publish a change of starting level once for a fixed seed, even from the level select", () => {
  const match = board(ready), select = 11;
  match[109] = 4;
  expect(events(rules({ seed: 0 }), match, select, ready, 1, false)).toEqual([false, false, true, false, select]);
  expect(events(rules({ seed: 0 }), match, select, ready, 4, false)[2]).toBe(false);
  expect(events(rules(), match, select, ready, 1, false)[2]).toBe(false);
});

test("opening, dismissing and resuming a game respect its mode and live audio settings", () => {
  const update = (mode, command, before, opened) => events(rules(), board(mode), command, before, 1, opened);
  expect(update(ready, options, ready, false)).toEqual([true, false, false, false, 11]);
  expect(update(paused, toggle, playing, false)).toEqual([true, false, false, false, cancel]);
  expect(update(playing, toggle, paused, true)).toEqual([false, true, false, false, 11]);
  expect(update(ready, restart, ready, true)[1]).toBe(true);
  for (const command of [music, sfx]) {
    expect(update(paused, command, paused, true)).toEqual([false, false, false, true, cancel]);
  }
});

test("series length travels with Versus links and changes only between matches", () => {
  const match = board(ready), duel = { duel: 1 }, five = { ...duel, best: 2 };
  expect(link(rules(five), match, share).at(-1)).toBe(2);
  expect(link(rules(five), match, address).at(-1)).toBe(2);
  expect(link(rules({ best: 2 }), match, share).at(-1)).toBe(-1);
  expect(commit(apply, duel, five)).toEqual([...rules(five), restart, dealSeed, 0, true]);
  expect(commit(apply, duel, five, paused)).toEqual([...rules(duel), toggle, entropy, 0, false]);
  expect(commit(restart, duel, five, paused)).toEqual([...rules(five), restart, dealSeed, 0, true]);
  expect(project(duel, { draft: five, mode: paused, pads: 1 })[9]).toBe(true);
});
