import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { compileFunction, createSession, resume, run, runWasm, RUNNING, FAULT, HALT, YIELD, YIELDED } from "../form.js";

afterEach(() => vi.unstubAllGlobals());

function page(...scripts) {
  const requested = [];
  vi.stubGlobal("document", {
    querySelectorAll(selector) {
      expect(selector).toBe('script[type="application/x-stor"]');
      return scripts.map(source => ({
        textContent: source, hasAttribute: () => source.startsWith("https:"),
        getAttribute: () => source, src: source,
      }));
    },
  });
  vi.stubGlobal("fetch", async url => {
    const name = new URL(url).pathname.split("/").pop();
    requested.push(name);
    if (name === "missing.stor") return new Response(null, { status: 404 });
    return new Response(readFileSync((name.endsWith(".wasm") ? "wasm/" : "public/") + name));
  });
  return requested;
}

test.each([false, true])("the inline and external mission examples reuse the VM, compiled=%s", async compiled => {
  const html = readFileSync("index.html", "utf8");
  const inline = html.match(/&lt;script type="application\/x-stor"&gt;([\s\S]*?)&lt;\/script&gt;/)[1]
    .replaceAll("&gt;", ">").trim();
  expect(inline).toBe(readFileSync("public/hello.stor", "utf8").trim());
  for (const script of [inline, "https://formic.id/hello.stor"]) {
    const requested = page(script);
    const draws = [0, .5, .5, .999, 0, 0];
    const show = vi.fn();
    const vm = await run({
      random: [0, () => draws.shift()],
      show: [1, args => { show(args.string(0)); }],
    }, { compiled });
    for (const name of ["Ada", "halt"]) {
      vm.runJSON("greet", JSON.stringify(name), 1000);
      expect(JSON.parse(vm.result(0))).toEqual([[9, "HALT"], [1], [11]]);
    }
    expect(show.mock.calls).toEqual([
      ["Hello, Ada! Steal the royal jelly without waking the cat."],
      ["Hello, halt! Hide a runaway pea before dawn."],
    ]);
    const assets = compiled ? ["runtime.wasm"] : ["stork.stor", "storm.wasm"];
    if (compiled && script === inline) assets.push("compiler.wasm");
    if (script !== inline) assets.push("hello.stor");
    expect(requested.sort()).toEqual(assets.sort());
  }
});

test.each([false, true])("page bindings can override a STORK word in typed code, compiled=%s", async compiled => {
  page("#u32 6 #u32 7 *");
  const vm = await run({ "*": [2, args => args.integer(0) + args.integer(1)] }, { compiled });
  expect(JSON.parse(vm.result(0))[2]).toEqual([11, [48, "13.0"]]);
});

test.each([false, true])("bare scripts use raw opcodes and host words only, compiled=%s", async compiled => {
  const options = { stork: false, compiled };
  const requested = page("#u32 6 #u32 7 %66 def");
  let value;
  await run({ def: [1, args => { value = args.integer(0); }] }, options);
  expect(value).toBe(42);
  expect(requested).not.toContain("stork.stor");
  page("#u32 6 #u32 7 *");
  await expect(run({}, options)).rejects.toThrow("undefined symbol *");
});

test.each([false, true])("async bindings resume in order without executing response text, compiled=%s", async compiled => {
  const html = readFileSync("index.html", "utf8");
  const script = html.match(/&lt;script type="application\/x-stor"&gt;\s*("[^"]+" load result show)/)[1];
  for (const stork of [false, true]) {
    page(script, script, "missing");
    const show = vi.fn();
    let pending, text;
    const vm = await run({
      load: [1, args => {
        pending = fetch(args.string(0)).then(response => response.text());
        return YIELD;
      }],
      result: [0, () => text],
      show: [1, args => { show(args.string(0)); }],
    }, { compiled, stork });
    expect(vm.status()).toBe(YIELDED);
    expect(show).not.toHaveBeenCalled();
    text = await pending;
    expect(text).toBe(readFileSync("public/hello.stor", "utf8"));
    await resume(vm);
    expect(vm.status()).toBe(YIELDED);
    expect(show.mock.calls).toEqual([[text]]);
    text = await pending;
    await expect(resume(vm)).rejects.toThrow("undefined symbol missing");
    expect(vm.status()).toBe(FAULT);
    expect(show.mock.calls).toEqual([[text], [text]]);
  }
});

test("the precompiled mission only fetches the linked file and keeps definitions", async () => {
  const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
  const { bytes } = await compile.program(readFileSync("public/hello.stor", "utf8"),
    () => readFileSync("wasm/runtime.wasm"), { link: true });
  const fetch = vi.fn(async () => new Response(bytes));
  vi.stubGlobal("fetch", fetch);
  const show = vi.fn();
  const vm = await runWasm("hello.wasm", {
    random: [0, () => 0],
    show: [1, args => { show(args.string(0)); }],
  });
  expect(vm.status()).toBe(HALT);
  vm.runJSON("greet", '"Ada"', 1);
  expect(vm.status()).toBe(RUNNING);
  await resume(vm);
  expect(vm.status()).toBe(HALT);
  expect(show).toHaveBeenCalledWith("Hello, Ada! Steal a runaway pea before dawn.");
  expect(fetch.mock.calls).toEqual([["hello.wasm"]]);
});

test.each([false, true])("embedded scripts share a stack, bindings and definitions, compiled=%s", async compiled => {
  page("def square ( dup * ) #u32 7", "square", "show");
  let value;
  await run({ show: [1, args => { value = args.integer(0); }] }, { compiled });
  expect(value).toBe(49);
  page("https://example.org/missing.stor");
  await expect(run({}, { compiled })).rejects.toThrow("missing.stor (HTTP 404)");
  page("#u32 3 show");
  await expect(run({ show: [1, args => args.string(0)] }, { compiled })).rejects.toThrow("expected string");
});

test("the interop examples call typed code and keep a score between calls", async () => {
  const html = readFileSync("index.html", "utf8");
  const requested = page();
  const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  const first = squares({ xs: Float64Array.of(2, 3) });
  expect(squares({ xs: first })).toEqual(Float64Array.of(16, 81));
  expect(first).toEqual(Float64Array.of(4, 9));
  const source = html.match(/const game = await createSession\(`([\s\S]*?)`/)[1];
  const game = await createSession(source, { words: { bonus: points => points * 2 } });
  expect(game.call("award", 3)).toBe(6);
  expect(game.call("award", 4)).toBe(14);
  expect(game.call("score")).toBe(14);
  expect(requested).toContain("runtime.wasm");
});
