import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { run, stork } from "../wat/harness.mjs";
import step from "../src/life-step.stor?raw";
import { checkLifeFrame, generation, randomBoard } from "./life-reference";

afterEach(() => {
  vi.doUnmock("../src/life");
  vi.unstubAllGlobals();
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

test("Life runs compiled previews, steps in Form and resumes from the same board", async () => {
  // Spy on the real compiled step to distinguish it from the debugger's path.
  let compiled;
  vi.doMock("../src/life", async importOriginal => {
    const { compileLife } = await importOriginal();
    return { compileLife: compile => (compiled = vi.fn(compileLife(compile))) };
  });
  vi.stubGlobal("fetch", async url => new Response(url === "/stork.stor" ? stork :
    readFileSync("wasm/" + new URL(url).pathname.split("/").pop())));
  let packet, snapshot;
  vi.stubGlobal("self", { postMessage(message) {
    if (typeof message === "string") packet.resolve(JSON.parse(message));
    else if (message.debug) snapshot = message.debug;
  } });
  vi.stubGlobal("onmessage", null);
  await import("../src/canvas-worker");
  async function frame(data) {
    packet = Promise.withResolvers();
    await onmessage({ data });
    const [status, error, result] = await packet.promise;
    expect(status, error).toBe("YIELDED");
    return result;
  }

  const first = await frame({ sources: [readFileSync("public/life.stor", "utf8")] });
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
      expect(snapshot[1][1]).toBe("RUNNING");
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
