import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return compile.callable(source, signature);
}
const turn = kernel("turn"), resolve = kernel("resolve");
const ready = 0, playing = 1, paused = 2, ended = 3;
const pulse = 0, drop = 5, toggle = 6, restart = 7, hold = 10, cancel = 20;
const garbage = 21, finish = 22, skip = 23, mirror = 24;
const blocked = [skip, skip, false], none = [skip, skip, 0, 0];

function board(mode = playing, attack = 0) {
  const state = new Uint32Array(112);
  state[77] = mode;
  state[103] = attack;
  return state;
}

function route(command, { mode = playing, targets = 0, pads = 1, duel = true, allowHold = true } = {}) {
  return turn(board(mode), command, 0, targets, pads, duel, allowHold);
}

test("solo ignores the other board and respects the hold setting", () => {
  expect(route(drop, { duel: false, pads: 0 })).toEqual([drop, skip, false]);
  expect(route(hold, { duel: false, allowHold: false })).toEqual(blocked);
  expect(route(restart, { duel: false })).toEqual([restart, skip, true]);
  expect(route(toggle, { duel: false, mode: ended })).toEqual([toggle, skip, true]);
});

test("versus copies the first deal only on restart or replay", () => {
  expect(route(restart, { pads: 0 })).toEqual([restart, mirror, true]);
  expect(route(toggle, { mode: ended })).toEqual([toggle, mirror, true]);
  for (const command of [pulse, toggle, 8, 11, 12, 13, 14, 15, 16, 19, cancel]) {
    expect(route(command, { targets: 2, pads: 2 })).toEqual([command, command, false]);
  }
});

test("versus waits for a pad to start, resume or replay", () => {
  for (const mode of [ready, paused, ended]) {
    expect(route(toggle, { mode, pads: 0 })).toEqual(blocked);
  }
  expect(route(cancel, { mode: paused, pads: 0 })).toEqual(blocked);
  expect(route(drop, { mode: ready, pads: 0 })).toEqual(blocked);
  expect(route(hold, { mode: ready, allowHold: false })).toEqual(blocked);
});

test("a first move starts the countdown for both boards with no movement", () => {
  expect(route(drop, { mode: ready })).toEqual([toggle, toggle, false]);
  expect(route(drop, { mode: ready, targets: 1 })).toEqual([toggle, toggle, false]);
  expect(route(drop, { mode: ready, pads: 2, targets: 3 })).toEqual([toggle, toggle, false]);
  expect(route(drop, { mode: ready, pads: 2 })).toEqual(blocked);
});

test("one pad controls player two and a second pad replaces the keyboard", () => {
  for (const command of [1, 2, 3, 4, drop, 9, hold]) {
    expect(route(command)).toEqual([command, skip, false]);
    expect(route(command, { targets: 1 })).toEqual([skip, command, false]);
    expect(route(command, { pads: 2 })).toEqual(blocked);
    expect(route(command, { pads: 2, targets: 1 })).toEqual([command, skip, false]);
    expect(route(command, { pads: 2, targets: 2 })).toEqual([skip, command, false]);
    expect(route(command, { pads: 2, targets: 3 })).toEqual([command, command, false]);
  }
});

test("only attacks produced on this turn participate in cancellation", () => {
  const quad = board(playing, 4), triple = board(playing, 2);
  expect(resolve(quad, triple, pulse, pulse, true, playing)).toEqual([skip, garbage, 2, 0]);
  expect(resolve(triple, quad, drop, drop, true, playing)).toEqual([garbage, skip, 2, 0]);
  expect(resolve(quad, quad, drop, drop, true, playing)).toEqual(none);
  expect(resolve(quad, triple, skip, drop, true, playing)).toEqual([garbage, skip, 2, 0]);
  expect(resolve(quad, triple, drop, skip, true, playing)).toEqual([skip, garbage, 4, 0]);
  expect(resolve(quad, triple, skip, skip, true, playing)).toEqual(none);
  expect(resolve(board(ready), triple, restart, mirror, true, playing)).toEqual(none);
  expect(resolve(quad, triple, drop, skip, false, playing)).toEqual(none);
});

test("a top-out overrides attacks and finishes the winner only once", () => {
  const lost = board(ended), live = board(playing, 4);
  expect(resolve(lost, live, drop, drop, true, playing)).toEqual([skip, finish, 0, 2]);
  expect(resolve(live, lost, drop, drop, true, playing)).toEqual([finish, skip, 0, 1]);
  expect(resolve(lost, lost, pulse, pulse, true, playing)).toEqual([skip, skip, 0, 3]);
  expect(resolve(lost, lost, pulse, pulse, true, ended)).toEqual(none);
  expect(resolve(lost, live, drop, skip, false, playing)).toEqual(none);
});

const series = kernel("series");
test.each([1, 2, 3])("first to %i wins, with draws and instant rematches", goal => {
  const play = (a, b, result, reset = false) => series(goal - 1, a, b, result, reset);
  const tie = goal - 1;
  expect(play(tie, tie, 3)).toEqual([tie, tie, false, goal]);
  expect(play(tie, tie, 1)).toEqual([goal, tie, true, goal]);
  expect(play(tie, tie, 2)).toEqual([tie, goal, true, goal]);
  expect(play(goal, tie, 0)).toEqual([0, 0, false, goal]);
  expect(play(tie, tie, 0)).toEqual([tie, tie, false, goal]);
  expect(play(tie, tie, 0, true)).toEqual([0, 0, false, goal]);
});

test("music follows the faster board and either high stack in Versus", () => {
  const intensity = kernel("intensity"), a = board(), b = board();
  a[80] = 4;
  b[80] = 12;
  b[24] = 1;
  expect(intensity(a, b, false)).toEqual([4, false]);
  expect(intensity(a, b, true)).toEqual([12, true]);
  b[24] = 0;
  b[25] = 42;
  expect(intensity(a, b, true)).toEqual([12, false]);
  a[20] = 1;
  expect(intensity(a, b, false)).toEqual([4, true]);
  expect(intensity(b, a, true)).toEqual([12, true]);
});
