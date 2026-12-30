import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { encode } from "../src/prism/soundtrack";
import { music } from "../src/prism/music";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
function kernel(name) {
  const { source, signature } = prismProgram(name);
  return new WebAssembly.Module(compile(source, signature).bytes);
}
const transport = kernel("transport"), sequence = kernel("sequence");
const { run: room } = new WebAssembly.Instance(kernel("room")).exports;
const { run: mixer } = new WebAssembly.Instance(kernel("mixer")).exports;
const { run: noise } = new WebAssembly.Instance(kernel("noise")).exports;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const hit = (...pitches) => [
  pitches.map(hz => ({ shape: [2, 0, 0, 0, 0, 0, 0.1, 5, 0, 250, 0, 0, 0], tone: [hz, 0] })),
  [], [], [], [], [], [],
];

test("the packed score preserves silence, layer order and the full range of hit IDs", () => {
  const { memory, run } = new WebAssembly.Instance(sequence).exports;
  const chord = hit(1, 2, 3);
  const bars = Array.from({ length: 16 }, (_, bar) => Array.from({ length: 16 }, (_, step) => {
    const note = 16 * bar + step;
    return note === 0 ? hit() : note === 255 ? chord : hit(note);
  }));
  const score = () => encode({ tick: 100, swing: 0, effects: Array.from({ length: 6 }, () => hit()), bars });
  new Uint8Array(memory.buffer, 8192).set(score());
  const at = step => run(0, 0, 8192, 16 + step, 0, 1, 0);
  expect(at(0)).toEqual([0, 0]);
  for (let i = 1; i < 255; i++) expect(at(i)).toEqual([1, i]);
  expect(at(255)).toEqual([0x010101, 0x030201]);
  bars[0][0] = hit(2, 1);
  expect(score).toThrow("Prism score bank full");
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
    createBuffer: vi.fn(() => ({ getChannelData: () => new Float32Array(20) })), createBufferSource: () => ({ connect() {}, start() {} }),
    async resume() { this.state = "running"; this.onstatechange?.(); },
    async suspend() { this.state = "suspended"; this.onstatechange?.(); },
    async close() { this.state = "closed"; this.onstatechange?.(); },
    createGain: () => ({ gain: gains.shift(), connect() {} }),
  };
  vi.stubGlobal("window", { setTimeout });
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  // Observe the actual scheduled oscillators and which bus they feed.
  const apply = vi.fn(), effects = vi.fn(), failed = vi.fn();
  class Node {
    connect(node) { this.next = node; return node; }
  }
  class Gain extends Node {
    gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  }
  class Oscillator extends Node {
    frequency = { setValueAtTime: hz => this.hz = hz };
    start(at) {
      let node = this;
      while (node.next) node = node.next;
      (node.gain === gain ? apply : effects)(this.hz, at);
    }
    stop() {}
  }
  vi.stubGlobal("OscillatorNode", Oscillator);
  vi.stubGlobal("GainNode", Gain);
  vi.stubGlobal("WaveShaperNode", Node);
  vi.stubGlobal("ConvolverNode", Node);
  // Give each optional part a distinct pitch to identify scheduled layers.
  const songStep = (_, i) => [...hit(1 + i % 4), ...[12, 88, 8, 4].map(hz => hit(hz)[0])];
  const bytes = encode({
    tick: 250, swing: 0, bars: [Array.from({ length: 16 }, songStep)],
    effects: [hit(1), hit(3), hit(4), hit(4, 2), hit(), hit()],
  });
  // The production linker gives these functions one shared memory.
  const clock = new WebAssembly.Instance(transport).exports;
  const song = new WebAssembly.Instance(sequence).exports;
  for (const { memory } of [clock, song]) new Uint8Array(memory.buffer, 8192, bytes.length).set(bytes);
  const player = music({ memory: song.memory, transport: clock.run, sequence: song.run, mixer, room, noise }, failed);
  return { ctx, gain, sfxGain, apply, effects, player, failed };
}

test("pause fades out before suspending and resume fades in on the same clock", () => {
  const { ctx, gain, player } = setup();
  player.play(0, 0);
  expect(AudioContext).not.toHaveBeenCalled();
  expect(ctx.createBuffer).not.toHaveBeenCalled();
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
  expect(ctx.createBuffer).toHaveBeenCalledTimes(2);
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
  const ids = command => view(state, command).slice(14, 16);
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
    [1, 0.12], [4, 0.13], [2, 0.13],
    [3, 0.15], [4, 0.15], [2, 0.15],
  ]);
  expect(apply.mock.calls).toEqual([]);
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
  expect(apply.mock.calls).toEqual([[3, 0.53]]);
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
  expect(apply).toHaveBeenCalledWith(1, 0.03);
  ctx.state = "interrupted";
  ctx.onstatechange();
  ctx.currentTime = 0.4;
  player.unlock();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledWith(3, 0.53);
  expect(AudioContext).toHaveBeenCalledOnce();
});

test("the transport skips missed attacks and schedules each upcoming step just once", () => {
  const { ctx, apply, player } = setup();
  ctx.currentTime = 2;
  player.play(0.5, 0.5);
  expect(apply.mock.calls).toEqual([[1, 2.03], [2, 2.28]]);
  apply.mockClear();
  ctx.currentTime = 9.7;
  vi.advanceTimersByTime(200);
  expect(apply.mock.calls).toEqual([[4, expect.closeTo(9.78)]]);
  ctx.currentTime = 9.8;
  vi.advanceTimersByTime(100);
  expect(apply.mock.calls.at(-1)).toEqual([1, expect.closeTo(10.03)]);
});

test("gravity and stack height change the arrangement on the next step without restarting the song", () => {
  const { ctx, apply, effects, player } = setup();
  player.intensity(3, false);
  player.play(0.5, 0.5);
  expect(apply.mock.calls).toEqual([[1, 0.03], [2, 0.28]]);
  function next(level, danger, ...pitches) {
    apply.mockClear();
    player.intensity(level, danger);
    ctx.currentTime += 0.25;
    vi.advanceTimersByTime(100);
    expect(apply.mock.calls).toEqual(pitches.map(hz => [hz, expect.closeTo(ctx.currentTime + 0.28)]));
  }
  next(4, false, 3, 4);
  next(8, false, 4, 8, 4);
  next(12, false, 1, 12, 8, 4);
  next(19, true, 2, 12, 88, 8, 4);
  player.land(1, -1);
  expect(effects.mock.calls).toEqual([[3, ctx.currentTime]]);
  next(1, true, 3, 88);
  next(1, false, 4);
  expect(AudioContext).toHaveBeenCalledOnce();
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

test("failed audio setup closes the device and notifies the controller", () => {
  const { ctx, player, failed } = setup();
  const error = Error("Missing audio buffers");
  ctx.createBuffer.mockImplementation(() => { throw error; });
  player.play(0.5, 0.5);
  expect(ctx.state).toBe("closed");
  expect(failed).toHaveBeenCalledWith(error);
});
