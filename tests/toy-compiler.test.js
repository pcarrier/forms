import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import examples from "../src/examples";
import { run } from "../wat/harness.mjs";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/toy-compiler-worker.ts?worker");
});

test("the toy worker downloads a standalone module and displays its exact Form result", async () => {
  const replies = [];
  vi.stubGlobal("fetch", async () => new Response(readFileSync("wasm/compiler.wasm")));
  vi.stubGlobal("self", { postMessage: reply => replies.push(reply) });
  vi.stubGlobal("onmessage", null);
  await import("../src/toy-compiler-worker");
  async function submit(data) {
    replies.length = 0;
    await onmessage({ data });
    return replies.at(-1);
  }

  expect(await submit(examples.factorial)).toEqual({ text: "#u64 2432902008176640000" });
  const { file } = replies[0];
  expect(file.type).toBe("application/wasm");
  const { module, instance } = await WebAssembly.instantiate(await file.arrayBuffer());
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(instance.exports.run(0, 0)).toBe(2432902008176640000n);
  const { text } = await submit(examples.squares);
  expect((await run(text)).data).toEqual((await run(examples.squares)).data);
  expect(await submit("#f32 0.1")).toEqual({ text: "#f32 0.1" });
  expect(await submit("[ ] #f64 -0 rpush")).toEqual({ text: "[ #f64 -0.0 ]" });
  expect(await submit("fetch")).toEqual({ error: true, text: expect.stringMatching(/Compilation failed.*fetch/) });
  expect(replies).toHaveLength(1);
  expect(await submit("#u8 255 #u8 1 +")).toEqual({ text: "#u8 0" });
});

test("timing out a loop keeps the download until the next edit", async () => {
  vi.useFakeTimers();
  const worker = { postMessage: vi.fn(), terminate: vi.fn() };
  vi.doMock("../src/toy-compiler-worker.ts?worker", () => ({ default: class { constructor() { return worker; } } }));
  const { compileToy } = await import("../src/toy-compiler");
  let state;
  const dispose = compileToy("#u32 0 [ #t ] [ ] while", next => { state = next; });
  worker.onmessage({ data: { file: new Blob(["module"]) } });
  const { download } = state;
  expect(state.busy).toBe(true);
  vi.advanceTimersByTime(5000);
  expect(worker.terminate).toHaveBeenCalled();
  expect(state).toMatchObject({ error: true, download });
  expect((await fetch(download.url)).ok).toBe(true);
  dispose();
  await expect(fetch(download.url)).rejects.toThrow();
});
