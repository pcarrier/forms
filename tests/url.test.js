import { afterEach, expect, test, vi } from "vitest";
import { urlSync } from "../src/url";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function page() {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("location", new URL("https://formic.id/plot?test=1#preset=vortex"));
  const state = { key: 1 };
  const replaceState = vi.fn((_, title, next) => location.href = next.href);
  vi.stubGlobal("history", { state, replaceState });
  return replaceState;
}

test("a drag writes only the latest settings without replacing the path, query or history state", () => {
  const write = page();
  const values = new URLSearchParams(location.hash.slice(1));
  const read = vi.fn(() => values);
  const link = urlSync(read);
  link.update();
  values.set("v.lines", "700");
  vi.advanceTimersByTime(100);
  values.set("v.lines", "900");
  link.update();
  expect(read).not.toHaveBeenCalled();
  vi.advanceTimersByTime(50);
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(history.state, "", new URL("https://formic.id/plot?test=1#preset=vortex&v.lines=900"));
  link.update();
  vi.runAllTimers();
  expect(write).toHaveBeenCalledTimes(1);
});

test("a pending edit cannot overwrite a navigation, even before hashchange fires", () => {
  const write = page();
  const link = urlSync(() => "preset=dragon");
  link.update();
  location.hash = "preset=koch";
  link.flush();
  expect(write).not.toHaveBeenCalled();
  link.update();
  window.dispatchEvent(new Event("hashchange"));
  vi.runAllTimers();
  expect(write).not.toHaveBeenCalled();
});

test("leaving the page flushes edits, skipping any state the workspace cannot share", () => {
  const write = page();
  let draft;
  const link = urlSync(() => draft);
  link.update();
  link.flush();
  expect(write).not.toHaveBeenCalled();
  draft = new URLSearchParams({ code: '#c "a + b & π"' });
  link.update();
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(new URLSearchParams(location.hash.slice(1)).get("code")).toBe('#c "a + b & π"');
  window.dispatchEvent(new Event("pagehide"));
  vi.runAllTimers();
  expect(write).toHaveBeenCalledTimes(1);
});
