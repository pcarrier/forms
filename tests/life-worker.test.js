import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { run, stork } from "../wat/harness.mjs";
import step from "../src/life-step.stor?raw";
import { checkLifeFrame, generation, randomBoard } from "./life-reference";

afterEach(() => {
  vi.doUnmock("../src/life");
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("the debugger's sparse tally counts each wrapped neighbor", async () => {
  for (const [cols, rows, density] of [[11, 9, 0], [9, 13, .14], [23, 11, .43], [9, 9, 1]]) {
    const live = randomBoard(cols, rows, cols + rows, density);
    const cells = [...live].map(i => "#u32 " + i).join(" ");
    const { status, error, data } = await run(`${step}
      { cols #u32 ${cols} rows #u32 ${rows}
        cells [ ${cells} ] population #u32 ${live.size} } enter tally`);
    expect(status, error).toBe("HALT");
    const [scores] = data;
    const counts = new Uint8Array(cols * rows);
    for (let i = 1; i < scores.length; i += 2) {
      const cell = Number(scores[i][1]);
      counts[cell] = Number(scores[i + 1][1]) - (live.has(cell) ? 9 : 0);
    }
    expect(counts).toEqual(generation(cols, rows, live).neighbors);
  }
});

async function worker(sizes) {
  // Spy on the real compiled step to distinguish it from the debugger's path.
  let compiled;
  vi.doMock("../src/life", async importOriginal => {
    const { compileLife } = await importOriginal();
    return { compileLife: compile => (compiled = vi.fn(compileLife(compile))) };
  });
  vi.stubGlobal("fetch", async url => new Response(url === "/stork.stor" ? stork :
    readFileSync("wasm/" + new URL(url).pathname.split("/").pop())));
  let packet, snapshot;
  vi.stubGlobal("self", { postMessage(message, transfer) {
    if (typeof message === "string") packet.resolve(message);
    else if (message.debug) snapshot = message.debug;
    else if (message.packet) {
      // Simulate postMessage detaching the buffer on the worker side.
      packet.resolve(structuredClone(message, transfer));
      expect(message.cells.buffer.detached).toBe(true);
    }
  } });
  vi.stubGlobal("onmessage", null);
  await import("../src/canvas-worker");
  async function frame(data) {
    packet = Promise.withResolvers();
    await onmessage({ data });
    const message = await packet.promise;
    const [status, error, result] = JSON.parse(message.packet ?? message);
    expect(status, error).toBe("YIELDED");
    if (data?.debug === "run") {
      expect(typeof message).toBe("string");
      return result;
    }
    expect(message.cells).toBeInstanceOf(Uint32Array);
    return { ...result, cells: message.cells, scale: message.scale };
  }

  const first = await frame({ sizes, sources: [readFileSync("public/life.stor", "utf8")] });
  return { frame, first, compiled, snapshot: () => snapshot };
}

test("linked dimensions apply to the very first generation", async () => {
  const { first, compiled } = await worker([33, 17, 5]);
  expect(compiled).toHaveBeenCalledTimes(1);
  const live = new Set(compiled.mock.lastCall[0]);
  expect(live.size).toBeGreaterThan(0);
  checkLifeFrame(first, 33, 17, live, 5);
});

test("Life runs compiled previews, steps in Form and resumes from the same board", async () => {
  const { frame, first, compiled, snapshot } = await worker();
  expect(compiled).toHaveBeenCalledTimes(1);
  checkLifeFrame(first, 128, 128, new Set(compiled.mock.lastCall[0]));
  for (const [cols, rows, scale, density] of [
    [9, 13, 1, .2], [15, 11, 4, .45], [9, 9, 24, 1], [512, 192, 2, .0002],
  ]) {
    await frame(["clear"]);
    await frame(["width", cols]);
    await frame(["height", rows]);
    let preview = await frame(["scale", scale]);
    let live = randomBoard(cols, rows, cols, density);
    for (const i of live) {
      preview = await frame(["click", i % cols * scale, Math.floor(i / cols) * scale]);
    }
    for (let t = 0; t < 5; t++) {
      expect(Object.fromEntries(preview.labels).generation).toBe(String(t));
      const { next } = checkLifeFrame(preview, cols, rows, live, scale);
      compiled.mockClear();
      await onmessage({ data: { debug: "open" } });
      await onmessage({ data: { debug: "step", count: 1 } });
      expect(snapshot()[1][1]).toBe("RUNNING");
      const interpreted = await frame({ debug: "run" });
      checkLifeFrame(interpreted, cols, rows, live, scale);
      expect(compiled).not.toHaveBeenCalled();
      await onmessage({ data: { debug: "close" } });
      preview = await frame(["step"]);
      expect(compiled).toHaveBeenCalledTimes(1);
      expect(new Set(compiled.mock.lastCall[0])).toEqual(next);
      live = next;
    }
  }
});

test("transferred previews stay independent of playback, editing and debugging", async () => {
  const { frame, first, compiled } = await worker();
  let live = new Set(compiled.mock.lastCall[0]);
  let preview = first;
  for (let t = 0; t < 24; t++) {
    expect(Object.fromEntries(preview.labels).generation).toBe(String(t));
    live = checkLifeFrame(preview, 128, 128, live).next;
    preview.cells.fill(0xffffffff);
    preview = await frame(null);
  }
  const { next } = checkLifeFrame(preview, 128, 128, live);
  await onmessage({ data: { debug: "open" } });
  const interpreted = await frame({ debug: "run" });
  live = checkLifeFrame(interpreted, 128, 128, next).next;
  await onmessage({ data: { debug: "close" } });
  checkLifeFrame(await frame(null), 128, 128, live);

  const paused = await frame(["pause"]);
  expect(paused.delay).toBe(-1);
  expect(Object.fromEntries(paused.labels).generation).toBe("26");
  checkLifeFrame(paused, 128, 128, live);
  checkLifeFrame(await frame(["scale", 2]), 128, 128, live, 2);
  const [i] = live;
  live.delete(i);
  const edited = await frame(["click", i % 128 * 2, Math.floor(i / 128) * 2]);
  live = checkLifeFrame(edited, 128, 128, live, 2).next;
  checkLifeFrame(await frame(["step"]), 128, 128, live, 2);

  // Shrink a packed board. Keep the overlap and recompute row offsets.
  live = new Set([...live].filter(i => i % 128 < 87).map(i => Math.floor(i / 128) * 87 + i % 128));
  checkLifeFrame(await frame(["width", 87]), 87, 128, live, 2);
  const reset = await frame(["reset"]);
  expect(reset.delay).toBe(0);
  expect(Object.fromEntries(reset.labels).generation).toBe("0");
  checkLifeFrame(reset, 87, 128, new Set(compiled.mock.lastCall[0]), 2);
});

test("a wrapped stamp on a packed board adds each cell only once and a click can remove it", async () => {
  const { frame } = await worker([9, 9, 24]);
  await frame(["clear"]);
  await frame(["step"]);
  await frame(["template", "block"]);
  const corners = new Set([0, 8, 72, 80]);
  const stamp = ["click", 215, 215];
  checkLifeFrame(await frame(stamp), 9, 9, corners, 24);
  checkLifeFrame(await frame(stamp), 9, 9, corners, 24);
  checkLifeFrame(await frame(["step"]), 9, 9, corners, 24);
  await frame(["template", "cell"]);
  corners.delete(80);
  checkLifeFrame(await frame(stamp), 9, 9, corners, 24);
  checkLifeFrame(await frame(["height", 10]), 9, 10, corners, 24);
});
