import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import * as browser from "../form.js";

const { compileFunction, form } = browser;

afterEach(() => vi.unstubAllGlobals());

test("the browser exposes only the public Form API", () => {
  expect(Object.keys(browser).sort()).toEqual(["compileFunction", "form"]);
  expect(typeof form.undef).toBe("symbol");
});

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
    const app = await form({ random: () => draws.shift() }, { compiled });
    expect(app.greet("Ada")).toBe("Hello, Ada! Steal the royal jelly without waking the cat.");
    expect(app.greet("halt")).toBe("Hello, halt! Hide a runaway pea before dawn.");
    const assets = compiled ? ["runtime.wasm"] : ["stork.stor", "storm.wasm"];
    if (compiled && script === inline) assets.push("compiler.wasm");
    if (script !== inline) assets.push("hello.stor");
    expect(requested.sort()).toEqual(assets.sort());
  }
});

test.each([false, true])("page bindings can override a STORK word in typed code, compiled=%s", async compiled => {
  page("#u32 6 #u32 7 * show");
  let value;
  await form({ "*": (a, b) => a + b, show: result => { value = result; } }, { compiled });
  expect(value).toBe(13);
});

test.each([false, true])("bare scripts use raw opcodes and host words only, compiled=%s", async compiled => {
  const options = { stork: false, compiled };
  const requested = page("#u32 6 #u32 7 %66 def");
  let value;
  await form({ def: result => { value = result; } }, options);
  expect(value).toBe(42);
  expect(requested).not.toContain("stork.stor");
  page("#u32 6 #u32 7 *");
  await expect(form({}, options)).rejects.toThrow("undefined symbol *");
});

test.each([false, true])("the async example resumes with text as data, compiled=%s", async compiled => {
  const html = readFileSync("index.html", "utf8");
  const script = html.match(/id="async"[\s\S]*?&lt;script type="application\/x-stor"&gt;([\s\S]*?)&lt;\/script&gt;/)[1];
  page(script);
  const text = readFileSync("public/hello.stor", "utf8");
  const show = vi.fn();
  const app = await form({
    async load(url) { return (await fetch(url)).text(); },
    show(value) { show(value); },
  }, { compiled });
  const pending = app.preview("https://formic.id/hello.stor");
  expect(show).not.toHaveBeenCalled();
  expect(await pending).toBe(new TextEncoder().encode(text).length);
  expect(show).toHaveBeenCalledWith(text);
});

test.each([false, true])("startup awaits host words in script order and reports later faults, compiled=%s", async compiled => {
  for (const stork of [false, true]) {
    page("'first load show", "'second load show", "missing");
    const events = [];
    const startup = form({
      async load(name) {
        events.push("load " + name);
        return "loaded " + name;
      },
      show(text) { events.push(text); },
    }, { compiled, stork });
    await expect(startup).rejects.toThrow("undefined symbol missing");
    expect(events).toEqual(["load first", "loaded first", "load second", "loaded second"]);
  }
});

test("the precompiled mission only fetches the linked file and keeps definitions", async () => {
  const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
  const { bytes } = await compile.program(readFileSync("public/hello.stor", "utf8"),
    () => readFileSync("wasm/runtime.wasm"), { link: true });
  const fetch = vi.fn(async () => new Response(bytes));
  vi.stubGlobal("fetch", fetch);
  const app = await form(fetch("hello.wasm"), { random: () => 0 });
  expect(app.greet("Ada")).toBe("Hello, Ada! Steal a runaway pea before dawn.");
  expect(fetch.mock.calls).toEqual([["hello.wasm"]]);
  const limited = await form(bytes, { random: () => 0 }, { steps: 1 });
  expect(() => limited.greet("Ada")).toThrow("step budget");
});

test("the browser recognizes typed Wasm without a VM, compiler or supplied signature", async () => {
  const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
  const { bytes } = compile("x dup *", { x: "u32" });
  const requested = page();
  for (const artifact of [bytes, new WebAssembly.Module(bytes), new Response(bytes)]) {
    const square = await form(artifact);
    expect(square(7)).toBe(49);
  }
  expect(requested).toEqual([]);
  await expect(form(new Response(null, { status: 404 }))).rejects.toThrow("HTTP 404");
  await expect(form(bytes, { random: Math.random })).rejects.toThrow("host words");
});

test.each([false, true])("embedded scripts share a stack, bindings and definitions, compiled=%s", async compiled => {
  page("def square ( dup * ) #u32 7", "square", "show");
  let value;
  const app = await form({ show: result => { value = result; } }, { compiled });
  expect(value).toBe(49);
  expect(app.square(8)).toBe(64);
  expect(app.show(form.undef)).toBeUndefined();
  expect(value).toBe(form.undef);
  page("https://example.org/missing.stor");
  await expect(form({}, { compiled })).rejects.toThrow("missing.stor (HTTP 404)");
  page("#u32 3 show");
  await expect(form({
    show(text) { if (typeof text !== "string") throw TypeError("expected string"); },
  }, { compiled })).rejects.toThrow("expected string");
});

test("the interop examples call typed code and keep a score between calls", async () => {
  const html = readFileSync("index.html", "utf8");
  const requested = page();
  const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  const first = squares(Float64Array.of(2, 3));
  expect(squares(first)).toEqual(Float64Array.of(16, 81));
  expect(first).toEqual(Float64Array.of(4, 9));
  const source = html.match(/const game = await form\(`([\s\S]*?)`/)[1];
  const game = await form(source, { bonus: points => points * 2 });
  expect(game.award(3)).toBe(6);
  expect(game.award(4)).toBe(14);
  expect(game.score()).toBe(14);
  expect(requested).toContain("storm.wasm");
});
