import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createOutput } from "../src/beats/audio";
import { music } from "../src/prism/music";

vi.mock("../src/beats/audio", () => ({ createOutput: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const storage = new Map(), label = {}, button = { setAttribute: vi.fn() };
  const ctx = {
    currentTime: 0, state: "suspended",
    async resume() { this.state = "running"; this.onstatechange?.(); },
    async suspend() { this.state = "suspended"; this.onstatechange?.(); },
    createGain: () => ({ gain: {}, connect() {} }),
  };
  vi.stubGlobal("window", { setTimeout, addEventListener() {} });
  vi.stubGlobal("document", { querySelectorAll: () => [button], querySelector: () => label });
  vi.stubGlobal("localStorage", { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
  vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
  const track = JSON.parse(readFileSync("wasm/prism-music.json", "utf8"));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => track })));
  const apply = vi.fn();
  createOutput.mockReturnValue({ apply });
  return { ctx, label, button, track, apply };
}

test("music defaults on, waits for Play and remembers muting while paused", () => {
  const { ctx, label, button } = setup();
  const player = music();
  expect(label.textContent).toBe("On");
  expect(AudioContext).not.toHaveBeenCalled();
  player.play(true);
  expect(ctx.state).toBe("running");
  player.play(false);
  player.toggle();
  expect(label.textContent).toBe("Off");
  expect(button.setAttribute).toHaveBeenLastCalledWith("aria-pressed", "false");
  player.play(true);
  expect(ctx.state).toBe("suspended");
  music().play(true);
  expect(AudioContext).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

test("a late score waits for resume and repeats on the same audio clock", async () => {
  const { ctx, track, apply } = setup();
  const player = music();
  player.play(true);
  player.play(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(apply.mock.calls).toEqual([[track.buses, 0]]);
  player.play(true);
  const [, first] = apply.mock.calls;
  expect(first[0]).toBe(track.notes[track.steps[0][1][0]]);
  expect(track.notes.flat()).toContainEqual([0, "source", "oscillator", "square"]);
  apply.mockClear();
  ctx.currentTime += track.duration;
  vi.advanceTimersByTime(100);
  expect(apply.mock.calls[0]).toEqual([first[0], first[1] + track.duration]);
  player.play(false);
  expect(vi.getTimerCount()).toBe(0);
});
