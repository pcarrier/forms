import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler, instantiate } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { handling } from "../src/prism/handling";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("gamepad");
const { bytes, resultKind } = compile(source, signature);
const gamepad = instantiate(bytes, signature, resultKind);
const ready = 0, playing = 1, paused = 2, ended = 3;

function poller(das = 250, arr = 80, soft = 80) {
  const history = new Uint32Array(4);
  return ({ mode = playing, buttons = [], x = 0, y = 0, now = 0 } = {}) => {
    const mask = buttons.reduce((bits, i) => bits | 1 << i, 0);
    const result = gamepad.prepare({ history, mode, buttons: mask, x, y, now, das, arr, soft, repeating: true }).run();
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

test("custom repeats stay on time across late frames without a burst after a stall", () => {
  const poll = poller(120, 50, 30);
  const move = now => poll({ x: -1, buttons: [13], now });
  const left = 1 << 1, soft = 1 << 4;
  expect(move(0)).toBe(left | soft);
  expect(move(119)).toBe(0);
  expect(move(127)).toBe(left | soft);
  expect(move(149)).toBe(0);
  expect(move(150)).toBe(soft);
  expect(move(170)).toBe(left);
  expect(move(399)).toBe(left | soft);
  expect(move(400)).toBe(0);
  expect(move(420)).toBe(left | soft);
});

test("zero initial delay repeats on the next poll and a reversal starts fresh", () => {
  const poll = poller(0, 10, 20);
  expect(poll({ x: 1, now: 100 })).toBe(1 << 2);
  expect(poll({ x: 1, now: 116 })).toBe(1 << 2);
  expect(poll({ x: 1, now: 119 })).toBe(0);
  expect(poll({ x: -1, now: 119 })).toBe(1 << 1);
});

afterEach(() => vi.restoreAllMocks());

function virtual(das = 100) {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const { memory, run } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  const address = 96;
  const history = new Uint32Array(memory.buffer, address + 8, 4);
  new Uint32Array(memory.buffer)[address / 4] = history.length;
  const cmd = { left: 1, right: 2, "soft-drop": 4 };
  const pressed = [];
  const held = handling(run, cmd, history, () => [das, 50, 20], command => pressed.push(command));
  return { held, pressed, clock };
}

test("zero delay waits for a frame before repeating, even across a second press and release", () => {
  const { held, pressed } = virtual(0);
  held.key({ code: "KeyJ" }, 1);
  held.key({ code: "KeyL" }, 4);
  held.release("KeyJ");
  expect(pressed).toEqual([1, 4]);
  held.frame(16);
  expect(pressed).toEqual([1, 4, 4]);
});

test("keyboard and key bar share independent repeat clocks and ignore OS repeat", () => {
  const { held, pressed, clock } = virtual();
  const cap = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
  expect(held.bind(cap, 4)).toBe(true);
  expect(held.bind({}, 5)).toBe(false);
  expect(held.key({ code: "KeyJ" }, 1)).toBe(true);
  expect(held.key({ code: "KeyF" }, 3)).toBe(false);
  clock.mockReturnValue(30);
  cap.onpointerdown({ button: 0, pointerId: 7, preventDefault() {} });
  expect(cap.setPointerCapture).toHaveBeenCalledWith(7);
  held.key({ code: "KeyJ", repeat: true }, 1);
  held.frame(99);
  expect(pressed).toEqual([1, 4]);
  held.frame(100);
  held.frame(130);
  held.frame(150);
  expect(pressed).toEqual([1, 4, 1, 4, 1, 4]);
  clock.mockReturnValue(160);
  cap.onpointercancel({ pointerId: 7 });
  held.frame(200);
  expect(pressed).toEqual([1, 4, 1, 4, 1, 4, 1]);
  held.reset();
  held.key({ code: "KeyJ", repeat: true }, 1);
  held.frame(500);
  expect(pressed).toHaveLength(7);
});

test("releasing one of two pointers keeps the other held and click never double-fires", () => {
  const { held, pressed } = virtual();
  const cap = Object.assign(new EventTarget(), { setPointerCapture() {} });
  held.bind(cap, 2);
  for (const pointerId of [1, 2]) cap.onpointerdown({ button: 0, pointerId, preventDefault() {} });
  cap.onpointerup({ pointerId: 1 });
  cap.onclick({ detail: 1 });
  held.frame(150);
  expect(pressed).toEqual([2, 2]);
  cap.onlostpointercapture({ pointerId: 2 });
  held.frame(500);
  cap.onclick({ detail: 0 });
  expect(pressed).toEqual([2, 2, 2]);
});

test("repeating controls cancel native touch gestures without suppressing click-only buttons", () => {
  const { held, pressed } = virtual();
  for (const command of [1, 2, 3, 4, 5, 9]) {
    const cap = new EventTarget();
    held.bind(cap, command);
    const touch = new Event("touchstart", { cancelable: true });
    cap.dispatchEvent(touch);
    expect(touch.defaultPrevented).toBe([1, 2, 4].includes(command));
  }
  expect(pressed).toEqual([]);
});
