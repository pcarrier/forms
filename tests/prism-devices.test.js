import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return compile.callable(source, signature);
}
const devices = kernel("devices"), buttons = kernel("buttons");
const ready = 0, playing = 1, paused = 2, ended = 3;

function connect([oldOne = 0, oldTwo = 0], [one = 0, two = 0], duel = true, mode = playing, menu = false) {
  return devices({ "old-one": oldOne, "old-two": oldTwo, one, two, duel, mode, menu });
}

test("solo ignores extra gamepads and keeps the first pad on switching to Versus", () => {
  expect(connect([2], [2, 4], false)).toEqual([2, 0, 1, false, false, playing]);
  expect(connect([2, 4], [2, 4], false)).toEqual([2, 0, 1, true, false, playing]);
  expect(connect([2], [2])).toEqual([2, 0, 1, false, false, playing]);
  expect(connect([2], [], false)).toEqual([0, 0, 0, true, false, playing]);
});

test("only reassignment in a running duel pauses and polls the replacement pads in menu mode", () => {
  expect(connect([], [2])).toEqual([2, 0, 1, true, false, playing]);
  expect(connect([2], [2, 4])).toEqual([2, 4, 2, true, true, paused]);
  expect(connect([2, 4], [4])).toEqual([4, 0, 1, true, true, paused]);
  expect(connect([4], [2])).toEqual([2, 0, 1, true, true, paused]);
  expect(connect([2], [])).toEqual([0, 0, 0, true, true, paused]);
  expect(connect([2], [4], true, ready)).toEqual([4, 0, 1, true, false, ready]);
  expect(connect([4], [4], true, ready, true)).toEqual([4, 0, 1, false, false, paused]);
});

const left = 1, rotate = 3, drop = 5, start = 6, raise = 13, next = 18, apply = 19;
function poll(one, two) {
  const mask = commands => commands.reduce((bits, command) => bits | 1 << command, 0);
  return (previous = 0, mode = playing, opened = false, menu = opened) =>
    buttons({ one: mask(one), two: mask(two), previous, mode, opened, menu });
}

test("both physical pads share one priority order and simultaneous commands keep both targets", () => {
  const dispatch = poll([left, drop], [rotate, drop]);
  expect(dispatch()).toEqual([drop, 3]);
  expect(dispatch(drop)).toEqual([rotate, 2]);
  expect(dispatch(rotate)).toEqual([left, 1]);
  expect(dispatch(left)).toEqual([0, 0]);
  expect(poll([], [])()).toEqual([0, 0]);
});

test("menu navigation precedes adjustment and applying options consumes the rest of the poll", () => {
  const dispatch = poll([next, apply], [raise, start]);
  expect(dispatch(0, paused, true)).toEqual([next, 1]);
  expect(dispatch(next, paused, true)).toEqual([raise, 2]);
  expect(dispatch(raise, paused, true)).toEqual([apply, 1]);
  expect(dispatch(apply, playing, true, false)).toEqual([0, 0]);
  expect(poll([start, left], [])(start, paused, false, true)).toEqual([0, 0]);
});

test("game over stops the current poll but accepts replay on the next one", () => {
  const dispatch = poll([drop], [start]);
  expect(dispatch()).toEqual([drop, 1]);
  expect(dispatch(drop, ended)).toEqual([0, 0]);
  expect(poll([], [start])(0, ended)).toEqual([start, 2]);
});
