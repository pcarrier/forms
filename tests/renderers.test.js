import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { stork } from "../wat/harness.mjs";
import { signalNames } from "../src/picture/signals";
import { run } from "../src/studio-run";

const source = name => readFileSync("src/" + name + ".stor", "utf8");
const library = [stork, source("picture/library")].join("\n");
const compiler = [library, source("picture/pack")].join("\n");
const setup = [compiler, source("plot/sliders"), source("picture/controls")].join("\n");
const width = 193, height = 101;
const signals = signalNames.map(() => 0.5);

afterEach(() => {
  vi.doUnmock("../src/picture/webgpu");
  vi.doUnmock("../src/picture/gpu");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("the entire 4K instruction budget fits in bounded VM calls and only pixels signal progress", () => {
  // Count advances without spending billions of instructions on a stalled shader.
  let spent = 0, rgb;
  const progress = [];
  const vm = {
    init() {},
    recv() {},
    bindFunctions(words) { rgb = words.rgb; },
    advance(_, steps) {
      expect(steps).toBeGreaterThan(0);
      expect(steps).toBeLessThanOrEqual(0x7fffffff);
      if (!spent) rgb(0, 0, 0);
      spent += steps;
    },
    status: () => 0,
    result: () => '[[0,"RUN"],[0,""],[]]',
  };
  expect(() => run(vm, { program: "", width: 3840, height: 2160 }, count => progress.push(count)))
    .toThrow("Too many instructions.");
  expect(spent).toBe(500_000 + 3840 * 2160 * 512);
  expect(progress).toEqual([1]);
});

test("the worker prefers WebGPU, honors overrides and falls back at native concert resolution", async () => {
  // Run the real compiler and VM, substituting only the two graphics devices.
  const gpu = vi.fn(() => "webgpu"), gl = vi.fn(() => "webgl");
  vi.doMock("../src/picture/webgpu", () => ({ renderer: async () => gpu }));
  vi.doMock("../src/picture/gpu", async importOriginal => ({ ...await importOriginal(), renderer: () => gl }));
  vi.stubGlobal("fetch", async () => new Response(readFileSync("wasm/storm.wasm")));
  let frame;
  vi.stubGlobal("self", { postMessage: result => { frame = result; } });
  vi.stubGlobal("onmessage", null);
  await import("../src/studio-worker");

  async function render(renderer) {
    frame = undefined;
    await onmessage({ data: {
      program: `{ 'code "x y kick" } prepare`, width, height, signals,
      picture: { library, compiler, setup, renderer },
    } });
    expect(frame.width).toBe(width);
    return frame;
  }
  expect(await render()).toMatchObject({ result: "webgpu", wgsl: true });
  expect(gl).not.toHaveBeenCalled();
  expect(await render("webgl")).toMatchObject({ result: "webgl", wgsl: false });
  const wasm = (await render("wasm")).result;
  expect(wasm).toHaveLength(width * height * 4);
  expect([...wasm.slice(-4)]).toEqual([255, 0, 128, 255]);
  expect(gpu).toHaveBeenCalledTimes(1);
  expect(gl).toHaveBeenCalledTimes(1);

  vi.spyOn(console, "warn").mockImplementation(() => {});
  gpu.mockRejectedValueOnce(Error("device lost"));
  expect(await render()).toMatchObject({ result: "webgl", wgsl: false });
  gl.mockRejectedValueOnce(Error("context lost"));
  expect((await render()).result).toEqual(wasm);
  expect(gpu).toHaveBeenCalledTimes(2);
  expect(gl).toHaveBeenCalledTimes(3);
});
