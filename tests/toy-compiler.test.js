import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import examples from "../src/examples";
import { run } from "../wat/harness.mjs";
import createVM from "../wat/runtime.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/toy-compiler-worker.ts?worker");
  vi.resetModules();
});

async function worker(failedPath) {
  const replies = [];
  vi.stubGlobal("fetch", async ({ pathname }) => {
    if (pathname === failedPath) return new Response(null, { status: 503 });
    if (pathname === "/automaton.stor" || pathname === "/rule30.cbor") {
      return new Response(readFileSync("public" + pathname), {
        headers: { "content-type": pathname.endsWith(".cbor") ? "application/cbor+form" : "text/plain" },
      });
    }
    for (const asset of ["wasm/compiler.wasm", "wasm/runtime.wasm"]) {
      if (pathname.endsWith("/" + asset)) return new Response(readFileSync(asset));
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("self", { location: { origin: "https://formic.id" }, postMessage: reply => replies.push(reply) });
  vi.stubGlobal("onmessage", null);
  await import("../src/toy-compiler-worker");
  async function submit(data) {
    replies.length = 0;
    await onmessage({ data });
    return replies.at(-1);
  }
  return { submit, replies };
}

test("the toy worker downloads a standalone module and displays its exact Form result", async () => {
  const { submit, replies } = await worker();
  expect(await submit(examples.factorial)).toEqual({ text: "#u64 2432902008176640000" });
  const { file } = replies[0];
  expect(replies[0].includesStorm).toBe(false);
  expect(file.type).toBe("application/wasm");
  const { module, instance } = await WebAssembly.instantiate(await file.arrayBuffer());
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(instance.exports.run(0, 0)).toBe(2432902008176640000n);
  const { text } = await submit(examples.squares);
  expect((await run(text)).data).toEqual((await run(examples.squares)).data);
  expect(await submit("#f32 0.1")).toEqual({ text: "#f32 0.1" });
  expect(await submit("#f16 0.1 #u16 2049 >f16")).toEqual({ text: "Stack [ #f16 0.1 #f16 2048.0 ]" });
  expect(replies[0].includesStorm).toBe(false);
  const vectors = "[ #f16 2049 #f16 -0 ] [ #u64 18446744073709551615 ] [ #i32 -2147483648 ] [ #t #f ]";
  expect(await submit(vectors)).toEqual({
    text: "Stack [ [ #f16 2048.0 #f16 -0.0 ] [ #u64 18446744073709551615 ] [ #i32 -2147483648 ] [ #t #f ] ]",
  });
  expect(replies[0].includesStorm).toBe(false);
  expect(await submit("[ ] #f64 -0 rpush")).toEqual({ text: "[ #f64 -0.0 ]" });
  expect(await submit("{ } #u32 12 #u32 5 set #u32 3 #u32 9 set")).toEqual({ text: "{ #u32 12 #u32 5 #u32 3 #u32 9 }" });
  expect(await submit("#u8 255 #u8 1 +")).toEqual({ text: "#u8 0" });
});

test("fixed result stacks download as native Wasm and retain the original Form widths", async () => {
  const { submit, replies } = await worker();
  const result = await submit("#i16 -21 #i16 4 /% #t #f32 0.1 #u64 18446744073709551615");
  expect(result).toEqual({ text: "Stack [ #i16 -5 #i16 -1 #t #f32 0.1 #u64 18446744073709551615 ]" });
  expect(replies[0].includesStorm).toBe(false);
  expect(await submit("#u8 3 drop")).toEqual({ text: "Empty stack" });
  expect(replies[0].includesStorm).toBe(false);
});

test("dynamic downloads include STORM and distinguish one result from a stack", async () => {
  const { submit, replies } = await worker();
  const vector = "[ #i8 -2 'green ]";
  expect(await submit(vector)).toEqual({ text: vector });
  expect(replies[0].includesStorm).toBe(true);
  const vm = await createVM(await replies[0].file.arrayBuffer());
  expect(JSON.parse(vm.runCompiled())[0][1]).toBe("HALT");
  expect(vm.compiledStack()).toBe("[ " + vector + " ]");
  expect(await submit("#i8 -2 'green")).toEqual({ text: "Stack " + vector });
  expect(await submit(examples.numerals)).toEqual({ text: "Stack [ #u16 43 #u16 2 ]" });
  expect(await submit("#u8 3 drop")).toEqual({ text: "Empty stack" });
  expect(await submit(examples.fibonacci)).toEqual({ text: "#u64 75025" });
  expect(replies[0].includesStorm).toBe(false);
  expect(await submit(examples.sum)).toEqual({ text: "{ 'sum #u64 333283335000 }" });
  expect(replies[0]).toMatchObject({ includesStorm: true, nativeRegions: 1 });
  expect(await submit(examples.doublings)).toEqual({
    text: "Stack [ [ dup + dup + dup + dup + ] #u32 48 ]",
  });
  expect(replies[0].includesStorm).toBe(true);
});

test.each(["fizzbuzz", "prng"])("compiled %s returns the same stack as STORM", async name => {
  const { submit } = await worker();
  const { text } = await submit(examples[name]);
  expect(text).toMatch(/^Stack /);
  expect((await run(text.slice(6))).data).toEqual([[11, ...(await run(examples[name])).data]]);
});

test.each([90, 30])("compiled Rule %i resumes after fetching and draws every row", async rule => {
  const { submit, replies } = await worker();
  const { text, multiline } = await submit(examples["rule" + rule]);
  expect(replies[0].includesStorm).toBe(true);
  let cells = 1 << 15, picture = "";
  for (let i = 0; i < 16; i++) {
    picture += cells.toString(2).padStart(31, "0").replaceAll("0", " ").replaceAll("1", "█") + "\n";
    const left = cells >>> 1, right = cells << 1;
    cells = left ^ (rule === 90 ? right : cells | right);
  }
  expect((await run(text)).data).toEqual([[9, picture]]);
  expect(multiline).toEqual(picture);
});

test.each(["/rule30.cbor", "/automaton.stor"])("compiled fetch returns an error map for %s", async path => {
  const { submit } = await worker(path);
  const { text } = await submit(examples.rule30);
  expect((await run(text)).data).toEqual([[12, [9, "error"], [9, "HTTP 503 for " + path]]]);
});

test("compiled programs cannot fetch across origins or run page JavaScript", async () => {
  const { submit, replies } = await worker();
  const { text } = await submit("'//example.org fetch");
  expect((await run(text)).data).toEqual([[12, [9, "error"], [9, "expected a same-origin URL"]]]);
  expect(await submit("'hello js")).toEqual({
    error: true, text: expect.stringMatching(/Execution failed.*JavaScript disabled/),
  });
  expect(replies).toHaveLength(2);
});

test("an unknown word faults at execution after the binary is available", async () => {
  const { submit, replies } = await worker();
  expect(await submit("missing-toy-word")).toEqual({
    error: true, text: expect.stringMatching(/Execution failed.*undefined symbol missing-toy-word/),
  });
  expect(replies).toHaveLength(2);
  expect(replies[0].includesStorm).toBe(true);
  expect(WebAssembly.validate(await replies[0].file.arrayBuffer())).toBe(true);
});

test.each(["timeout", "fault"])("a %s keeps the download until the next edit", async reason => {
  vi.useFakeTimers();
  const worker = { postMessage: vi.fn(), terminate: vi.fn() };
  vi.doMock("../src/toy-compiler-worker.ts?worker", () => ({ default: class { constructor() { return worker; } } }));
  const { compileToy } = await import("../src/toy-compiler");
  let state;
  const dispose = compileToy("#u32 0 [ #t ] [ ] while", next => { state = next; });
  worker.onmessage({ data: { file: new Blob(["module"]), includesStorm: true } });
  const { download } = state;
  expect(download.includesStorm).toBe(true);
  expect(state.busy).toBe(true);
  if (reason === "timeout") vi.advanceTimersByTime(5000);
  else worker.onmessage({ data: { error: true, text: "Execution failed" } });
  expect(worker.terminate).toHaveBeenCalled();
  expect(state).toMatchObject({ error: true, download });
  expect((await fetch(download.url)).ok).toBe(true);
  dispose();
  await expect(fetch(download.url)).rejects.toThrow();
});
