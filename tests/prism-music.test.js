import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { createOutput } from "../src/beats/audio";
import { music } from "../src/prism/music";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return new WebAssembly.Module(compile(source, signature).bytes);
}
const transport = kernel("transport");
const { run: room } = new WebAssembly.Instance(kernel("room")).exports;
const { run: mixer } = new WebAssembly.Instance(kernel("mixer")).exports;

vi.mock("../src/beats/audio", () => ({ createOutput: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const makeGain = () => ({
    value: 0, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
  });
  const gain = makeGain(), sfxGain = makeGain();
  const gains = [gain, sfxGain];
  const ctx = {
    currentTime: 0, state: "suspended", sampleRate: 44100,
    createBuffer: vi.fn(), createBufferSource: () => ({ connect() {}, start() {} }),
    async resume() { this.state = "running"; this.onstatechange?.(); },
    async suspend() { this.state = "suspended"; this.onstatechange?.(); },
    async close() { this.state = "closed"; this.onstatechange?.(); },
    createGain: () => ({ gain: gains.shift(), connect() {} }),
  };
  vi.stubGlobal("window", { setTimeout });
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  const score = vi.fn(() => JSON.stringify({
    master: {}, samples: 129, buses: ["bus"], duration: 1, templates: [[[null]]],
    voices: [[0, "a"], [0, "b"], [0, "c"], [0, "d"]],
    gaps: [0, 250000, 250000, 250000], steps: [[0], [1], [2], [3]],
    effects: [[0], [2], [3], [3, 1]],
  }));
  const apply = vi.fn(), effects = vi.fn(), failed = vi.fn();
  createOutput.mockReturnValueOnce({ apply }).mockReturnValueOnce({ apply: effects });
  const { memory, run } = new WebAssembly.Instance(transport).exports;
  const player = music({ memory, transport: run, mixer, room }, score, failed);
  return { ctx, gain, sfxGain, score, apply, effects, player, failed };
}

test("pause fades out before suspending and resume fades in on the same clock", () => {
  const { ctx, gain, score, player } = setup();
  player.play(0, 0);
  expect(AudioContext).not.toHaveBeenCalled();
  expect(score).not.toHaveBeenCalled();
  player.play(0.5, 0.5);
  expect(AudioContext).toHaveBeenCalledWith({ latencyHint: 0 });
  expect(ctx.state).toBe("running");
  player.play(0, 0);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.16);
  vi.advanceTimersByTime(160);
  expect(ctx.state).toBe("running");
  vi.advanceTimersByTime(20);
  expect(ctx.state).toBe("suspended");
  expect(vi.getTimerCount()).toBe(0);
  ctx.currentTime = 0.18;
  player.play(0.5, 0.5);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.5, 0.42);
  expect(AudioContext).toHaveBeenCalledOnce();
  expect(score).toHaveBeenCalledOnce();
});

test("quick resume reverses the fade without a late suspension", () => {
  const { ctx, gain, player } = setup();
  player.play(0.5, 0.5);
  player.play(0, 0);
  vi.advanceTimersByTime(80);
  ctx.currentTime = 0.08;
  gain.value = 0.25;
  player.play(0.5, 0.5);
  expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.08);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(0.25, 0.08);
  vi.advanceTimersByTime(300);
  expect(ctx.state).toBe("running");
});

test("the view packs impacts and chimes in score order, including delayed clears", () => {
  const { source, signature } = prismProgram("view");
  const view = compile.callable(source, signature);
  const state = new Uint32Array(112);
  const ids = command => view(state, command).slice(-9, -7);
  expect(ids(0)).toEqual([-1, -1]);
  state[99] = 1; // Contact before lock.
  expect(ids(0)).toEqual([0, -1]);
  state[108] = 1;
  expect(ids(5)).toEqual([1, -1]);
  for (let rows = 1; rows <= 4; rows++) {
    state[100] = rows;
    state[99] = 0;
    expect(ids(0)).toEqual([rows + 1, -1]);
    state[99] = 1;
    expect(ids(5)).toEqual([1, rows + 1]);
  }
  state[111] = 2;
  expect(ids(5)).toEqual([-1, -1]);
});

test("SFX play simultaneous cues on one clock and never schedule muted music", () => {
  const { ctx, apply, effects, player } = setup();
  player.play(0, 0.5);
  expect(ctx.state).toBe("running");
  effects.mockClear();
  player.land(-1, -1);
  ctx.currentTime = 0.12;
  player.land(0, -1);
  ctx.currentTime = 0.13;
  player.land(3, -1);
  ctx.currentTime = 0.15;
  player.land(1, 3);
  expect(effects.mock.calls).toEqual([
    [[["a"]], 0.12], [[["d"]], 0.13], [[["b"]], 0.13],
    [[["c"]], 0.15], [[["d"]], 0.15], [[["b"]], 0.15],
  ]);
  expect(apply.mock.calls).toEqual([[["bus"], 0]]);
  expect(vi.getTimerCount()).toBe(0);
});

test("each mute switch leaves the other channel running", () => {
  const { ctx, gain, sfxGain, player, apply } = setup();
  player.play(0.5, 0.5);
  player.play(0.5, 0);
  expect(sfxGain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.015);
  expect(gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  player.play(0, 0.5);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.16);
  expect(sfxGain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.5, 0.015);
  apply.mockClear();
  ctx.currentTime = 0.4;
  vi.advanceTimersByTime(400);
  expect(ctx.state).toBe("running");
  expect(apply).not.toHaveBeenCalled();
  player.play(0.5, 0.5);
  expect(apply.mock.calls).toEqual([[[["c"]], 0.53]]);
  expect(sfxGain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
});

test("the two volumes apply to the first sound and to the fades after a pause", () => {
  const { player, gain, sfxGain } = setup();
  player.play(0.35, 0.9);
  expect(gain.value).toBe(0.35);
  expect(sfxGain.value).toBe(0.9);
  player.play(0, 0);
  vi.advanceTimersByTime(200);
  player.play(0.75, 0.1);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.75, 0.24);
  expect(sfxGain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.1, 0.015);
  player.play(0, 0.1);
  expect(sfxGain.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
});

test("the playback session is released after the fade", () => {
  const { player, ctx } = setup();
  const audioSession = { type: "auto" };
  vi.stubGlobal("navigator", { audioSession });
  player.play(0.5, 0);
  expect(audioSession.type).toBe("playback");
  player.play(0, 0);
  expect(audioSession.type).toBe("playback");
  vi.advanceTimersByTime(200);
  expect(ctx.state).toBe("suspended");
  expect(audioSession.type).toBe("auto");
  audioSession.type = "ambient";
  player.play(0, 0.5);
  expect(audioSession.type).toBe("ambient");
});

test("a gesture recovers blocked or interrupted audio without requiring a statechange event", async () => {
  const { ctx, player, apply, failed } = setup();
  vi.spyOn(ctx, "resume")
    .mockRejectedValueOnce(new DOMException("Tap required", "NotAllowedError"))
    .mockImplementation(async () => { ctx.state = "running"; });
  player.play(0.3, 0.4);
  await Promise.resolve();
  expect(failed).not.toHaveBeenCalled();
  expect(ctx.state).toBe("suspended");
  apply.mockClear();
  player.unlock();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledWith([["a"]], 0.03);
  ctx.state = "interrupted";
  ctx.onstatechange();
  ctx.currentTime = 0.4;
  player.unlock();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledWith([["c"]], 0.53);
  expect(AudioContext).toHaveBeenCalledOnce();
});

test("the transport skips missed attacks and schedules each upcoming step just once", () => {
  const { ctx, apply, player } = setup();
  ctx.currentTime = 2;
  player.play(0.5, 0.5);
  expect(apply.mock.calls).toEqual([[["bus"], 0], [[["a"]], 2.03], [[["b"]], 2.28]]);
  apply.mockClear();
  ctx.currentTime = 4.7;
  vi.advanceTimersByTime(200);
  expect(apply.mock.calls).toEqual([[[["d"]], expect.closeTo(4.78)]]);
  ctx.currentTime = 4.8;
  vi.advanceTimersByTime(100);
  expect(apply.mock.calls.at(-1)).toEqual([[["a"]], expect.closeTo(5.03)]);
});

test("a gesture retries blocked playback but never unmutes a suspended game", () => {
  const { ctx, player } = setup();
  vi.spyOn(ctx, "resume").mockResolvedValueOnce();
  player.play(0.5, 0.5);
  expect(ctx.createBuffer).toHaveBeenCalledWith(1, 1, 44100);
  expect(ctx.state).toBe("suspended");
  player.unlock();
  expect(ctx.state).toBe("running");
  player.play(0, 0);
  player.unlock();
  vi.advanceTimersByTime(200);
  expect(ctx.state).toBe("suspended");
});

test("failed score loading closes the device and notifies the controller", () => {
  const { ctx, player, score, failed } = setup();
  const error = Error("Missing score");
  score.mockImplementation(() => { throw error; });
  player.play(0.5, 0.5);
  expect(ctx.state).toBe("closed");
  expect(failed).toHaveBeenCalledWith(error);
});
