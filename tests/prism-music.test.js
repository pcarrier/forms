import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { createOutput } from "../src/beats/audio";
import { music } from "../src/prism/music";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("transport");
const { bytes } = compile(source, signature);
const transport = new WebAssembly.Module(bytes);

vi.mock("../src/beats/audio", () => ({ createOutput: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const gain = {
    value: 0, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
  };
  const ctx = {
    currentTime: 0, state: "suspended",
    async resume() { this.state = "running"; this.onstatechange?.(); },
    async suspend() { this.state = "suspended"; this.onstatechange?.(); },
    async close() { this.state = "closed"; this.onstatechange?.(); },
    createGain: () => ({ gain, connect() {} }),
  };
  vi.stubGlobal("window", { setTimeout });
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  const score = vi.fn(() => JSON.stringify({
    master: {}, buses: ["bus"], duration: 1, notes: [["a"], ["b"], ["c"], ["d"]],
    offsets: [0, 0.25, 0.5, 0.75], steps: [[0], [1], [2], [3]],
    effects: [[2], [3], [3, 1]],
  }));
  const apply = vi.fn(), failed = vi.fn();
  createOutput.mockReturnValue({ apply });
  const { memory, run } = new WebAssembly.Instance(transport).exports;
  const player = music(memory, run, score, failed);
  return { ctx, gain, score, apply, player, failed };
}

test("pause fades out before suspending and resume fades in on the same clock", () => {
  const { ctx, gain, score, player } = setup();
  player.play(false);
  expect(AudioContext).not.toHaveBeenCalled();
  expect(score).not.toHaveBeenCalled();
  player.play(true);
  expect(ctx.state).toBe("running");
  player.play(false);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.16);
  vi.advanceTimersByTime(160);
  expect(ctx.state).toBe("running");
  vi.advanceTimersByTime(20);
  expect(ctx.state).toBe("suspended");
  expect(vi.getTimerCount()).toBe(0);
  ctx.currentTime = 0.18;
  player.play(true);
  expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.5, 0.42);
  expect(AudioContext).toHaveBeenCalledOnce();
  expect(score).toHaveBeenCalledOnce();
});

test("quick resume reverses the fade without a late suspension", () => {
  const { ctx, gain, player } = setup();
  player.play(true);
  player.play(false);
  vi.advanceTimersByTime(80);
  ctx.currentTime = 0.08;
  gain.value = 0.25;
  player.play(true);
  expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.08);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(0.25, 0.08);
  vi.advanceTimersByTime(300);
  expect(ctx.state).toBe("running");
});

test("landings and clear chords sound immediately between music steps", () => {
  const { ctx, apply, player } = setup();
  player.play(true);
  apply.mockClear();
  ctx.currentTime = 0.12;
  player.land(0);
  ctx.currentTime = 0.15;
  player.land(2);
  expect(apply.mock.calls).toEqual([[["c"], 0.12], [["c"], 0.15], [["d"], 0.15], [["b"], 0.15]]);
});

test("the transport skips missed attacks and schedules each upcoming step just once", () => {
  const { ctx, apply, player } = setup();
  ctx.currentTime = 2;
  player.play(true);
  expect(apply.mock.calls).toEqual([[["bus"], 0], [["a"], 2.03], [["b"], 2.28]]);
  apply.mockClear();
  ctx.currentTime = 4.7;
  vi.advanceTimersByTime(200);
  expect(apply.mock.calls).toEqual([[["d"], expect.closeTo(4.78)]]);
  ctx.currentTime = 4.8;
  vi.advanceTimersByTime(100);
  expect(apply.mock.calls.at(-1)).toEqual([["a"], expect.closeTo(5.03)]);
});

test("a gesture retries blocked playback but never unmutes a suspended game", () => {
  const { ctx, player } = setup();
  vi.spyOn(ctx, "resume").mockResolvedValueOnce();
  player.play(true);
  expect(ctx.state).toBe("suspended");
  player.unlock();
  expect(ctx.state).toBe("running");
  player.play(false);
  player.unlock();
  vi.advanceTimersByTime(200);
  expect(ctx.state).toBe("suspended");
});

test("failed score loading closes the device and notifies the controller", () => {
  const { ctx, player, score, failed } = setup();
  const error = Error("Missing score");
  score.mockImplementation(() => { throw error; });
  player.play(true);
  expect(ctx.state).toBe("closed");
  expect(failed).toHaveBeenCalledWith(error);
});
