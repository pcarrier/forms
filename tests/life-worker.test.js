import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createFrames } from "../wat/frames.js";
import { life, run, runtime } from "../wat/harness.mjs";
import { readFrame } from "../src/life";
import step from "../src/life-step.stor?raw";
import { checkLifeFrame, generation, randomBoard } from "./life-reference";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("The Form tally counts each wrapped neighbor", async () => {
  for (const [cols, rows, density] of [[11, 9, 0], [9, 13, .14], [23, 11, .43], [9, 9, 1]]) {
    const live = randomBoard(cols, rows, cols + rows, density);
    const cells = [...live].map(i => "#u32 " + i).join(" ");
    const { status, error, data } = await run(`${step}
      { cols #u32 ${cols} rows #u32 ${rows}
        cells [ ${cells} ] } enter tally`);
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

// Read the seeded board from the interpreter's rectangles, independently
// of the packed worker preview. Only yellow and white are currently alive.
async function seededBoard(sizes, ...events) {
  const vm = await runtime();
  vm.bootstrap();
  vm.canvas();
  vm.enableJS(1);
  vm.recv(life);
  let frame;
  for (const event of [sizes, ...events]) {
    vm.event(event);
    const [status, error, result] = JSON.parse(vm.frame());
    expect(status, error).toBe("YIELDED");
    frame = result;
  }
  const scale = parseInt(Object.fromEntries(frame.labels).scale);
  const live = new Set();
  for (const [x, y, , , color] of frame.rects) {
    if (color === "#ffff00" || color === "#ffffff") live.add(y / scale * (frame.width / scale) + x / scale);
  }
  return live;
}

async function worker(sizes = [128, 128, 4]) {
  const requests = [];
  vi.stubGlobal("fetch", async url => {
    requests.push(url.pathname);
    return new Response(readFileSync("wasm/life.wasm"), { headers: { "Content-Type": "application/wasm" } });
  });
  let packet;
  vi.stubGlobal("self", { postMessage(message, transfer) {
    if (typeof message === "string") packet.resolve(message);
    else if (message.packet) {
      // Simulate postMessage detaching the buffer on the worker side.
      packet.resolve(structuredClone(message, transfer));
      expect(message.packet.buffer.detached).toBe(true);
    }
  } });
  vi.stubGlobal("onmessage", null);
  await import("../src/canvas-worker");
  async function frame(data) {
    packet = Promise.withResolvers();
    await onmessage({ data });
    const message = await packet.promise;
    expect(requests).toEqual([expect.stringMatching(/\/life\.wasm$/)]);
    expect(message.packet, typeof message === "string" ? message : "").toBeInstanceOf(Uint32Array);
    return readFrame(message.packet);
  }

  const first = await frame({ sizes });
  return { frame, first };
}

test("one Life module starts at the linked dimensions and matches the interpreted seed", async () => {
  const sizes = [33, 17, 5];
  const { first } = await worker(sizes);
  const live = await seededBoard(sizes);
  expect(live.size).toBeGreaterThan(0);
  checkLifeFrame(first, 33, 17, live, 5);
});

test("frame calls keep state, isolate returned data and reject overlapping input", async () => {
  const js = vi.fn();
  const next = await createFrames(readFileSync("wasm/life.wasm"), {
    output: "canvas.present", batchSize: 1_000,
    words: { js: [1, args => js(args.string(0))] },
  });
  const first = next([9, 9, 24]);
  await expect(next(["pause"])).rejects.toThrow("in progress");
  const packet = await first;
  expect(js).toHaveBeenCalledOnce();
  expect(packet.slice(1, 5)).toEqual(Uint32Array.of(9, 9, 24, 0));
  const copy = packet.slice();
  expect((await next())[4]).toBe(1);
  expect(packet).toEqual(copy);
  expect(js).toHaveBeenCalledOnce();
});

test("manual grants preserve the event and any output until the frame yields", async () => {
  const js = vi.fn();
  const next = await createFrames(readFileSync("wasm/life.wasm"), {
    output: "canvas.present", words: { js: [1, js] },
  });
  await expect(next.step()).rejects.toThrow(RangeError);
  const first = next.step(2, [9, 9, 24]);
  await expect(next()).rejects.toThrow("in progress");
  expect(await first).toEqual({ done: false, steps: 2 });
  expect(js).not.toHaveBeenCalled();
  await expect(next.step(0)).rejects.toThrow(RangeError);
  await expect(next.step(5, ["pause"])).rejects.toThrow("partial frame");
  await expect(next(["pause"])).rejects.toThrow("partial frame");
  expect(await next.step(1)).toEqual({ done: false, steps: 1 });
  expect(js).toHaveBeenCalledOnce();
  const start = await next.step(40_000);
  expect(start.done).toBe(true);
  expect(start.steps).toBeGreaterThan(0);
  expect(start.steps).toBeLessThan(40_000);
  expect(start.value.slice(1, 5)).toEqual(Uint32Array.of(9, 9, 24, 0));

  // Stop between the native presentation and yield-frame.
  let result;
  for (let i = 0; i < 1_000 && !result?.done; i++) {
    result = await next.step(1);
    expect(result.steps).toBe(1);
  }
  expect(result.done).toBe(true);
  expect(result.value[4]).toBe(1);
  expect((await next.step(1, ["pause"])).done).toBe(false);
  expect(readFrame(await next()).delay).toBe(-1);
  expect(js).toHaveBeenCalledOnce();
});

test("the frame cap spans grants and also applies when finishing automatically", async () => {
  for (const manual of [true, false]) {
    const js = vi.fn();
    const next = await createFrames(readFileSync("wasm/life.wasm"), {
      output: "canvas.present", words: { js: [1, js] }, steps: 2,
    });
    expect(await next.step(1, [9, 9, 24])).toEqual({ done: false, steps: 1 });
    await expect(manual ? next.step(100) : next()).rejects.toThrow("step budget");
    await expect(next.step(1)).rejects.toThrow("step budget");
    expect(js).not.toHaveBeenCalled();
  }
});

test("the first frame's step budget includes startup and spans batches", async () => {
  const bytes = readFileSync("wasm/life.wasm");
  const js = vi.fn();
  const options = { output: "canvas.present", words: { js: [1, js] } };
  await expect(createFrames(bytes, { ...options, steps: 0 })).rejects.toThrow(RangeError);
  // Two steps push the first string and resolve js, but cannot call it.
  const next = await createFrames(bytes, { ...options, batchSize: 1, steps: 2 });
  await expect(next([9, 9, 24])).rejects.toThrow("step budget");
  await expect(next()).rejects.toThrow("step budget");
  expect(js).not.toHaveBeenCalled();

  // Each frame fits, but the whole sequence costs more than 40,000 steps.
  const play = await createFrames(bytes, { ...options, steps: 40_000, maxMemoryBytes: 16 * 1024 * 1024 });
  expect((await play([9, 9, 24]))[4]).toBe(0);
  for (let generation = 1; generation <= 100; generation++) expect((await play())[4]).toBe(generation);
  expect(js).toHaveBeenCalledOnce();
});

test("a frame memory cap applies before startup and a trap stops the instance", async () => {
  const bytes = readFileSync("wasm/life.wasm");
  const options = { output: "canvas.present", words: { js: [1, () => {}] } };
  await expect(createFrames(bytes, { ...options, maxMemoryBytes: 65536 })).rejects.toThrow(RangeError);
  const next = await createFrames(bytes, { ...options, maxMemoryBytes: 2 * 65536 });
  await expect(next([9, 9, 24])).rejects.toThrow(WebAssembly.RuntimeError);
  await expect(next()).rejects.toThrow(WebAssembly.RuntimeError);
});

test("only explicit bindings run and oversized UTF-8 input leaves the frame untouched", async () => {
  const bytes = readFileSync("wasm/life.wasm");
  const output = "canvas.present";
  const unbound = await createFrames(bytes, { output });
  await expect(unbound([9, 9, 24])).rejects.toThrow("undefined symbol js");
  const next = await createFrames(bytes, { output, words: { js: [1, () => {}] } });
  await expect(next("🐜".repeat(127))).rejects.toThrow("508 UTF-8 bytes");
  expect((await next([9, 9, 24]))[4]).toBe(0);
  await expect(next(["speed", 10, "x".repeat(508)])).rejects.toThrow("508 UTF-8 bytes");
  expect((await next())[4]).toBe(1);
});

test("steady playback crosses from Wasm into JS only to present the frame", async () => {
  const instantiate = WebAssembly.instantiate;
  const calls = [];
  vi.spyOn(WebAssembly, "instantiate").mockImplementation((bytes, imports) => {
    for (const [module, words] of Object.entries(imports)) {
      for (const [name, fn] of Object.entries(words)) {
        words[name] = (...args) => {
          calls.push(module + "." + name);
          return fn(...args);
        };
      }
    }
    return instantiate(bytes, imports);
  });
  const { frame } = await worker();
  for (let i = 0; i < 10; i++) {
    calls.length = 0;
    await frame(null);
    expect(calls).toEqual(["canvas.present"]);
  }
  const slow = await frame(["speed", 10]);
  expect(slow.delay).toBe(100);
  expect(Object.fromEntries(slow.labels).fps).toBe("10/s");
  expect((await frame(["pause"])).delay).toBe(-1);
  expect((await frame(["step"])).delay).toBe(-1);
  expect((await frame(["pause"])).delay).toBe(100);
  expect((await frame(["speed", 21])).delay).toBe(0);
});

test("compiled previews match the reference for sparse, dense and wrapping boards", async () => {
  const { frame, first } = await worker();
  checkLifeFrame(first, 128, 128, await seededBoard([128, 128, 4]));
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
      preview = await frame(["step"]);
      live = next;
    }
    checkLifeFrame(preview, cols, rows, live, scale);
  }
});

test("transferred previews stay independent of playback and editing", async () => {
  const sizes = [128, 128, 4];
  const { frame, first } = await worker(sizes);
  let live = await seededBoard(sizes);
  let preview = first;
  for (let t = 0; t < 24; t++) {
    expect(Object.fromEntries(preview.labels).generation).toBe(String(t));
    live = checkLifeFrame(preview, 128, 128, live).next;
    preview.cells.fill(0xffffffff);
    preview = await frame(null);
  }
  const { next } = checkLifeFrame(preview, 128, 128, live);
  live = checkLifeFrame(await frame(null), 128, 128, next).next;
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
  checkLifeFrame(reset, 87, 128, await seededBoard(sizes, ["width", 87], ["reset"]), 2);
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

test("the largest board preserves all four packed corner indices through a step and crop", async () => {
  const { frame } = await worker([9, 9, 24]);
  await frame(["clear"]);
  await frame(["step"]);
  const side = 4096, edge = side * 24 - 1;
  await frame(["width", side]);
  await frame(["height", side]);
  await frame(["template", "block"]);
  const stable = [0, side - 1, side * (side - 1), side * side - 1].map(i => i * 4 + 3);
  for (const event of [["click", edge, edge], ["step"]]) {
    const preview = await frame(event);
    expect([...preview.cells].sort((a, b) => a - b)).toEqual(stable);
  }
  await frame(["width", 9]);
  checkLifeFrame(await frame(["height", 9]), 9, 9, new Set([0]), 24);
});
