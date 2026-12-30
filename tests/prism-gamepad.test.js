import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler, instantiate } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("gamepad");
const { bytes, resultKind } = compile(source, signature);
const gamepad = instantiate(bytes, signature, resultKind);
const ready = 0, playing = 1, paused = 2, ended = 3;

function poller() {
  const history = new Uint32Array(4);
  return ({ mode = playing, buttons = [], x = 0, y = 0, now = 0 } = {}) => {
    const mask = buttons.reduce((bits, i) => bits | 1 << i, 0);
    const result = gamepad.prepare({ history, mode, buttons: mask, x, y, now }).run();
    const commands = result.pop();
    history.set(result);
    return commands;
  };
}

test("face buttons, shoulders, triggers, Back and Start fire once per press", () => {
  const poll = poller();
  for (const [command, buttons] of [
    [3, [0, 5]], [9, [1, 4]], [10, [3, 6, 7]], [14, [2]], [7, [8]], [6, [9]],
  ]) {
    for (const button of buttons) {
      expect(poll({ buttons: [button] })).toBe(1 << command);
      expect(poll({ buttons: [button], now: 500 })).toBe(0);
      poll();
    }
  }
  expect(poll({ buttons: [0, 5, 6, 7] })).toBe((1 << 3) | (1 << 10));
  expect(poll({ buttons: [6, 7, 12] })).toBe(1 << 5);
  expect(poll({ buttons: [6, 7] })).toBe(0);
});

test("L3 opens options once before play and leaves Start unchanged", () => {
  const poll = poller();
  expect(poll({ mode: ready, buttons: [10] })).toBe(1 << 19);
  expect(poll({ mode: ready, buttons: [10] })).toBe(0);
  expect(poll({ mode: ready, buttons: [9] })).toBe(1 << 6);
  for (const mode of [playing, paused, ended]) {
    poll({ mode });
    expect(poll({ mode, buttons: [10] })).toBe(0);
  }
});

test("A opens options once while paused and RB keeps its rotation binding", () => {
  const poll = poller();
  expect(poll({ mode: paused, buttons: [0] })).toBe(1 << 19);
  expect(poll({ mode: paused, buttons: [0, 5] })).toBe(1 << 3);
  expect(poll({ buttons: [0] })).toBe(0);
  poll();
  expect(poll({ buttons: [0] })).toBe(1 << 3);
  expect(poll({ mode: paused, buttons: [0] })).toBe(0);
});

test("paused X and Y toggle music and effects without holding a piece on resume", () => {
  const poll = poller();
  expect(poll({ mode: paused, buttons: [2] })).toBe(1 << 14);
  expect(poll({ mode: paused, buttons: [2, 3] })).toBe(1 << 16);
  expect(poll({ mode: paused, buttons: [3] })).toBe(0);
  expect(poll({ buttons: [3] })).toBe(0);
  poll();
  expect(poll({ buttons: [3] })).toBe(1 << 10);
  expect(poll({ mode: paused, buttons: [3] })).toBe(0);
});

test("D-pad level selection before play does not hard drop on Start", () => {
  const poll = poller();
  expect(poll({ mode: ready, buttons: [13] })).toBe(1 << 13);
  expect(poll({ mode: ready, buttons: [12] })).toBe(1 << 12);
  expect(poll({ mode: ready, buttons: [12, 9] })).toBe(1 << 6);
  expect(poll({ buttons: [12] })).toBe(0);
  expect(poll({ y: -1 })).toBe(0);
  expect(poll({ y: -0.5 })).toBe(0);
  expect(poll({ y: -1 })).toBe(1 << 5);
  expect(poll({ buttons: [12], now: 500 })).toBe(0);
});

test.each([
  ["up", { buttons: [12] }, { y: -1 }, 17, 5],
  ["down", { buttons: [13] }, { y: 1 }, 18, 4],
])("paused %s selects once per press and never drops a piece on resume", (_, pad, stick, setting, drop) => {
  const poll = poller();
  expect(poll(pad)).toBe(1 << drop);
  expect(poll({ mode: paused, ...pad })).toBe(0);
  poll({ mode: paused });
  expect(poll({ mode: paused, ...stick })).toBe(1 << setting);
  expect(poll({ mode: paused, ...stick, now: 500 })).toBe(0);
  poll({ mode: paused });
  expect(poll({ mode: paused, ...pad })).toBe(1 << setting);
  expect(poll({ ...pad, now: 1000 })).toBe(0);
  expect(poll({ ...stick, now: 1500 })).toBe(0);
  poll();
  expect(poll(stick)).toBe(1 << drop);
});

test("paused level changes wait for a new direction and require release before moving", () => {
  const poll = poller();
  expect(poll({ x: 1 })).toBe(1 << 2);
  expect(poll({ mode: paused, x: 1, now: 500 })).toBe(0);
  expect(poll({ mode: paused, x: -1 })).toBe(1 << 12);
  expect(poll({ mode: paused, buttons: [15] })).toBe(1 << 13);
  expect(poll({ mode: paused, buttons: [9, 15] })).toBe(1 << 6);
  expect(poll({ buttons: [15], now: 1000 })).toBe(0);
  poll();
  expect(poll({ buttons: [15] })).toBe(1 << 2);
});

test("horizontal movement and soft drop repeat independently after 250 ms and every 80 ms", () => {
  const poll = poller();
  const left = 1 << 1, right = 1 << 2, soft = 1 << 4;
  expect(poll({ x: -0.5, y: 0.5 })).toBe(0);
  expect(poll({ x: -1 })).toBe(left);
  expect(poll({ buttons: [14, 13], now: 80 })).toBe(soft);
  expect(poll({ x: -1, y: 1, now: 249 })).toBe(0);
  expect(poll({ x: -1, y: 1, now: 250 })).toBe(left);
  expect(poll({ x: -1, y: 1, now: 329 })).toBe(0);
  expect(poll({ x: -1, y: 1, now: 330 })).toBe(left | soft);
  expect(poll({ x: 1, now: 331 })).toBe(right);
  expect(poll({ x: 1, buttons: [14], now: 332 })).toBe(0);
});

test("the repeat deadline can cross the U32 clock wrap", () => {
  const poll = poller();
  expect(poll({ x: 1, now: 0xffffffff - 99 })).toBe(1 << 2);
  expect(poll({ x: 1, now: 0xffffffff })).toBe(0);
  expect(poll({ x: 1, now: 149 })).toBe(0);
  expect(poll({ x: 1, now: 150 })).toBe(1 << 2);
});
