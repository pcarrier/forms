import { afterEach, expect, test, vi } from "vitest";
import { clock } from "../src/ants/clock";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  // Deliver posted messages separately so a pause or rate change can happen in between.
  const messages = [];
  vi.stubGlobal("MessageChannel", class {
    port1 = {};
    port2 = { postMessage: () => messages.push(() => this.port1.onmessage()) };
  });
  const tick = vi.fn();
  return { tick, rate: clock(tick), messages };
}

test.each([1, 20, 30, 240])("the clock keeps %i ticks per second across fractional delays", speed => {
  const { tick, rate } = setup();
  rate(speed);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenCalledTimes(speed);
});

test("a late timer catches up ticks due while the browser was painting", () => {
  const { tick, rate } = setup();
  rate(240);
  const now = vi.spyOn(performance, "now").mockReturnValue(18);
  vi.advanceTimersByTime(5);
  expect(tick).toHaveBeenCalledTimes(4);
  now.mockRestore();
});

test("switching rates cancels the old deadline and pausing cancels the next tick", () => {
  const { tick, rate } = setup();
  rate(1);
  vi.advanceTimersByTime(900);
  expect(tick).not.toHaveBeenCalled();
  rate(20);
  vi.advanceTimersByTime(100);
  expect(tick).toHaveBeenCalledTimes(2);
  rate(0);
  vi.advanceTimersByTime(5000);
  expect(tick).toHaveBeenCalledTimes(2);
  rate(1);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenCalledTimes(3);
});

test("unbounded speed ticks once per delivered message with only one message outstanding", () => {
  const { tick, rate, messages } = setup();
  rate(30);
  rate(Infinity);
  rate(0);
  rate(Infinity);
  vi.advanceTimersByTime(1000);
  expect(tick).not.toHaveBeenCalled();
  for (let i = 1; i <= 3; i++) {
    expect(messages).toHaveLength(1);
    messages.shift()();
    expect(tick).toHaveBeenCalledTimes(i);
  }
  expect(messages).toHaveLength(1);
});

test("a stale unbounded message cannot tick or restart a paused or timed clock", () => {
  const { tick, rate, messages } = setup();
  for (const speed of [0, 10]) {
    rate(Infinity);
    rate(speed);
    messages.shift()();
    expect(tick).not.toHaveBeenCalled();
    expect(messages).toHaveLength(0);
  }
  vi.advanceTimersByTime(100);
  expect(tick).toHaveBeenCalledTimes(1);
});

test("changing rates from inside a tick leaves only one clock running", () => {
  const { tick, rate } = setup();
  tick.mockImplementationOnce(() => rate(2));
  rate(1);
  vi.advanceTimersByTime(1500);
  expect(tick).toHaveBeenCalledTimes(2);
  rate(0);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenCalledTimes(2);
});
