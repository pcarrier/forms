import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { stork } from "../wat/harness.mjs";
import { signalNames } from "../src/picture/signals";
import { raster } from "./raster";

const source = name => readFileSync("src/" + name + ".stor", "utf8");
const library = source("picture/library");
const compiler = [stork, library, source("picture/pack")].join("\n");
const setup = [compiler, source("plot/sliders"), source("picture/controls")].join("\n");
const width = 193, height = 101;
const signals = signalNames.map(() => 0.5);

afterEach(() => {
  vi.doUnmock("../src/picture/webgpu");
  vi.doUnmock("../src/picture/gpu");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("compiled shaders draw 4K in strips, then reuse the module at a different size and time", () => {
  const shader = raster({ code: "x y t" });
  const progress = [];
  const large = shader.draw(3840, 2160, 500, undefined, count => progress.push(count));
  expect(large.length).toBe(3840 * 2160 * 4);
  expect([...large.slice(-4)]).toEqual([255, 0, 128, 255]);
  expect(progress.length).toBeGreaterThan(1);
  expect(progress.every((i, k) => i % 3840 === 0 && i < 3840 * 2160 && i > (progress[k-1] ?? 0))).toBe(true);
  expect([...shader.draw(1, 1, 1000)]).toEqual([0, 0, 255, 255]);
  expect([...large.slice(0, 4)]).toEqual([0, 255, 128, 255]);
});

test("the worker prefers WebGPU, honors overrides and falls back at native concert resolution", async () => {
  // Run the real compiler and VM, substituting only the two graphics devices.
  const gpu = vi.fn(() => "webgpu"), gl = vi.fn(() => "webgl");
  vi.doMock("../src/picture/webgpu", () => ({ renderer: async () => gpu }));
  vi.doMock("../src/picture/gpu", async importOriginal => ({ ...await importOriginal(), renderer: () => gl }));
  vi.stubGlobal("fetch", async url => new Response(readFileSync(String(url).includes("compiler") ? "wasm/compiler.wasm" : "wasm/storm.wasm")));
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
  const { getCompiler } = await import("../src/compiler");
  const compile = vi.spyOn(await getCompiler(), "shader");
  const { result: wasm, wasm: binary } = await render("wasm");
  expect(binary.type).toBe("application/wasm");
  const { instance } = await WebAssembly.instantiate(await binary.arrayBuffer(), { math: Math });
  instance.exports.run(1, 1, 0, 0, 1);
  expect([...new Uint8Array(instance.exports.memory.buffer, 1120, 4)]).toEqual([0, 0, 0, 255]);
  expect(compile).toHaveBeenCalledTimes(1);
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
  expect(compile).toHaveBeenCalledTimes(1);
  signals[2] = 1;
  expect([...(await render("wasm")).result.slice(-4)]).toEqual([255, 0, 255, 255]);
  expect(compile).toHaveBeenCalledTimes(1);

  // The gallery omits the GPU compiler. It still uses compiled Wasm.
  const gallery = code => onmessage({ data: {
    program: `{ 'code "${code}" } prepare`, width, height, picture: { library, setup },
  } });
  await gallery("x y t");
  expect(frame.wasm.size).toBeGreaterThan(0);
  expect(compile).toHaveBeenCalledTimes(2);
  // A dynamic string operation would run in the interpreter.
  await gallery("x >str drop x y t");
  expect(frame.error).toMatch(/unsupported/);
  expect(frame.result).toBeUndefined();
});
