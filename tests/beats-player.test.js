import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { player } from "../src/beats/player";
import { createWorkspace } from "../src/beats/session";
import { createSynth } from "../src/synth";

vi.mock("../src/synth", () => ({ createSynth: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("the signal includes a named toggle alongside the envelope and spectrogram", async () => {
  const source = readFileSync("src/beats/workspace.stor", "utf8");
  const ws = createWorkspace((await runtime()).vm, source, [stork], {});
  const [, panel, [tag, attrs], svg, canvas] = ws.call("signal-view", {
    voice: "hat", title: "hat · noise · 200 ms", viewBox: "0 0 240 30", lines: ["0,29 240,29"],
    duration: 0.2, captured: 0.2, offset: 0,
  });
  expect(panel[panel.indexOf("data-duration") + 1]).toBe("200 ms");
  expect(canvas[1]).not.toContain("style");
  expect([tag, svg[0], canvas[0]]).toEqual(["button", "svg", "canvas"]);
  expect(attrs[attrs.indexOf("aria-label") + 1]).toBe("Audition hat");
  expect(attrs[attrs.indexOf("aria-pressed") + 1]).toBe("false");
});

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  const gain = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { setTargetAtTime: vi.fn() } });
  const start = Date.now();
  const ctx = { get currentTime() { return 3 + (Date.now() - start) / 1000; },
    destination: {}, state: "running", resume: vi.fn(async () => { ctx.state = "running"; }), createGain: gain };
  const master = gain();
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  vi.stubGlobal("GainNode", vi.fn(function () { return master; }));
  createSynth.mockImplementation(() => vi.fn());
  const audio = vi.fn(), tick = vi.fn(), highlight = vi.fn(() => new Set()), tap = vi.fn();
  const failed = vi.fn(() => {
    transport.stopAudition();
    transport.stop();
  });
  const transport = player(audio, tick, highlight, [25, 0.01, 0.005, 50], tap, failed);
  return { ctx, master, transport, audio, tick, highlight, tap, failed };
}

const plan = { seconds: 2 };
const patch = [
  { delay: 0, duration: 0.1, pan: -1, route: ["gain", "pan", "out"] },
  { delay: 0.25, duration: 0.5, pan: 1, route: ["gain", "room", "pan", "out"] },
];

test("a deferred start unlocks in the gesture and schedules only once the device runs", async () => {
  const { ctx, transport, tick, failed } = setup();
  const start = Promise.withResolvers();
  ctx.state = "suspended";
  ctx.resume.mockReturnValueOnce(start.promise);
  transport.unlock();
  expect(ctx.resume).toHaveBeenCalledOnce();
  transport.play(plan);
  vi.advanceTimersByTime(75);
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(tick).not.toHaveBeenCalled();
  ctx.state = "running";
  start.resolve();
  await vi.advanceTimersByTimeAsync(25);
  expect(tick).toHaveBeenCalledOnce();
  ctx.state = "interrupted";
  ctx.onstatechange();
  await vi.advanceTimersByTimeAsync(25);
  expect(ctx.resume).toHaveBeenCalledTimes(2);
  expect(tick).toHaveBeenCalledTimes(2);
  expect(failed).not.toHaveBeenCalled();
});

test("closed devices stop both buses and a fresh device can play at the chosen volume", () => {
  const { ctx, transport, tick, failed } = setup();
  const ended = vi.fn();
  transport.play(plan);
  transport.audition(plan, patch, ended);
  transport.setVolume(0.25);
  ctx.state = "closed";
  ctx.onstatechange();
  expect(failed).toHaveBeenCalledOnce();
  expect(ended).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(100);
  expect(tick).toHaveBeenCalledOnce();
  const replacement = { ...ctx, state: "running" };
  AudioContext.mockImplementationOnce(function () { return replacement; });
  transport.play(plan);
  ctx.onstatechange();
  expect(failed).toHaveBeenCalledOnce();
  expect(GainNode).toHaveBeenLastCalledWith(replacement, { gain: 0.25 });
  expect(tick).toHaveBeenCalledTimes(2);
});

test("a blocked device reports an error and late failures cannot stop a later play", async () => {
  const { ctx, transport, tick, failed } = setup();
  const pending = Promise.withResolvers();
  ctx.state = "suspended";
  ctx.resume.mockRejectedValueOnce(new Error("blocked")).mockReturnValueOnce(pending.promise);
  transport.play(plan);
  await vi.advanceTimersByTimeAsync(0);
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: "blocked" }));
  transport.play(plan);
  await vi.advanceTimersByTimeAsync(3500);
  expect(failed).toHaveBeenCalledTimes(2);
  expect(tick).not.toHaveBeenCalled();
  transport.play(plan);
  pending.reject(new Error("old attempt"));
  await vi.advanceTimersByTimeAsync(50);
  expect(failed).toHaveBeenCalledTimes(2);
  expect(tick).toHaveBeenCalled();
});

test("later scheduler failures stop the clock and surface the original cause", () => {
  const { transport, tick, failed } = setup();
  transport.play(plan);
  const cause = new Error("invalid patch");
  tick.mockImplementationOnce(() => { throw cause; });
  vi.advanceTimersByTime(100);
  expect(failed).toHaveBeenCalledWith(cause);
  expect(tick).toHaveBeenCalledTimes(2);
});

test("a stopped audition plays the complete stereo patch at master volume, including delay and room", () => {
  const { ctx, master, transport, audio, tick, highlight } = setup();
  const ended = vi.fn();
  transport.setVolume(0.35);
  transport.audition(plan, patch, ended);
  expect(GainNode).toHaveBeenCalledWith(ctx, { gain: 0.35 });
  const bus = createSynth.mock.calls[0][1];
  expect(bus.connect).toHaveBeenCalledWith(master);
  expect(createSynth).toHaveBeenCalledWith(ctx, bus, plan, audio, undefined, expect.any(Set));
  expect(createSynth.mock.results[0].value).toHaveBeenCalledWith([patch], 3.01);
  transport.setVolume(0.1);
  expect(master.gain.setTargetAtTime).toHaveBeenCalledWith(0.1, 3, 0.01);
  vi.advanceTimersByTime(2750);
  expect(ended).not.toHaveBeenCalled();
  vi.advanceTimersByTime(70);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(bus.disconnect).toHaveBeenCalledTimes(1);
  expect(tick).not.toHaveBeenCalled();
  expect(highlight).not.toHaveBeenCalled();
});

test("replacing or stopping an audition leaves the transport and live meter bus intact", () => {
  const { ctx, master, transport, audio, tap, tick } = setup();
  const first = vi.fn(), second = vi.fn();
  const stopFirst = transport.audition(plan, patch, first);
  const bus = transport.play(plan);
  const stopSecond = transport.audition(plan, patch, second);
  expect(AudioContext).toHaveBeenCalledTimes(1);
  expect(GainNode).toHaveBeenCalledTimes(1);
  expect(bus.connect).toHaveBeenCalledWith(master);
  expect(createSynth).toHaveBeenNthCalledWith(2, ctx, bus, plan, audio, tap, expect.any(Set));
  expect(first).toHaveBeenCalledTimes(1);
  stopFirst();
  expect(second).not.toHaveBeenCalled();
  stopSecond();
  expect(second).toHaveBeenCalledTimes(1);
  const step = [[patch[0]]];
  transport.hit({ steps: [step], cues: [[]], seconds: [0.125] }, 0, 3);
  expect(createSynth.mock.results[1].value).toHaveBeenCalledWith(step, 3);
  vi.advanceTimersByTime(100);
  expect(tick.mock.calls.length).toBeGreaterThan(1);
  expect(bus.gain.setTargetAtTime).not.toHaveBeenCalled();
  expect(bus.disconnect).not.toHaveBeenCalled();
  transport.stop();
  vi.runAllTimers();
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
});

test("auditions outlasting a browser timer wait for their audio deadline", () => {
  const { transport } = setup();
  const ended = vi.fn();
  transport.audition(plan, [{ ...patch[0], duration: 2 ** 31 / 1000 }], ended);
  vi.advanceTimersByTime(2 ** 31);
  expect(ended).not.toHaveBeenCalled();
  vi.advanceTimersByTime(12);
  expect(ended).toHaveBeenCalledOnce();
});

test("stopping one bus retires its lingering sources across master changes after fading out", () => {
  const { transport } = setup();
  const voice = { stop: vi.fn() }, preview = { stop: vi.fn() };
  transport.play(plan);
  const sources = createSynth.mock.calls[0][5];
  sources.add(voice);
  transport.connect({ ...plan });
  expect(createSynth.mock.calls[1][5]).toBe(sources);
  transport.audition(plan, patch, vi.fn());
  createSynth.mock.calls[2][5].add(preview);
  transport.stop();
  expect(voice.stop).not.toHaveBeenCalled();
  vi.advanceTimersByTime(50);
  expect(voice.stop).toHaveBeenCalledOnce();
  expect(sources.size).toBe(0);
  expect(preview.stop).not.toHaveBeenCalled();
  transport.stopAudition();
  vi.advanceTimersByTime(50);
  expect(preview.stop).toHaveBeenCalledOnce();
});
