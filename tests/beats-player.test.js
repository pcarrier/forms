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
  const [, , [tag, attrs], svg, canvas] = ws.call("signal-view", {
    voice: "hat", title: "hat · noise · 200 ms", viewBox: "0 0 240 30", lines: ["0,29 240,29"],
  });
  expect([tag, svg[0], canvas[0]]).toEqual(["button", "svg", "canvas"]);
  expect(attrs[attrs.indexOf("aria-label") + 1]).toBe("Audition hat");
  expect(attrs[attrs.indexOf("aria-pressed") + 1]).toBe("false");
});

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  const gain = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { setTargetAtTime: vi.fn() } });
  const ctx = { currentTime: 3, destination: {}, resume: vi.fn(), createGain: gain };
  const master = gain();
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  vi.stubGlobal("GainNode", vi.fn(function () { return master; }));
  createSynth.mockImplementation(() => vi.fn());
  const audio = vi.fn(), tick = vi.fn(), highlight = vi.fn(() => new Set()), tap = vi.fn();
  const transport = player(audio, tick, highlight, [25, 0.01, 0.005, 50], tap);
  return { ctx, master, transport, audio, tick, highlight, tap };
}

const plan = { seconds: 2 };
const patch = [
  { delay: 0, duration: 0.1, pan: -1, route: ["gain", "pan", "out"] },
  { delay: 0.25, duration: 0.5, pan: 1, route: ["gain", "room", "pan", "out"] },
];

test("a stopped audition plays the complete stereo patch at master volume, including delay and room", () => {
  const { ctx, master, transport, audio, tick, highlight } = setup();
  const ended = vi.fn();
  transport.setVolume(0.35);
  transport.audition(plan, patch, ended);
  expect(GainNode).toHaveBeenCalledWith(ctx, { gain: 0.35 });
  const bus = createSynth.mock.calls[0][1];
  expect(bus.connect).toHaveBeenCalledWith(master);
  expect(createSynth).toHaveBeenCalledWith(ctx, bus, plan, audio);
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
  expect(createSynth).toHaveBeenNthCalledWith(2, ctx, bus, plan, audio, tap);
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
