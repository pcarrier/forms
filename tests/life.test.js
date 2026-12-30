import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliCompressSync, constants as z } from "node:zlib";
import { build, parseSync } from "vite";
import { parse, serialize } from "parse5";
import { beforeAll, expect, test, vi } from "vitest";

// Both the build and the independent size check compress every source six ways at quality 11.
const brotliTimeout = 30_000;
let files;
beforeAll(async () => {
  const { output } = await build({ build: { write: false }, logLevel: "silent" });
  files = new Map(output.map(file => {
    // Normalize only the rendered pages. HTML permits unquoted attributes
    // and optional end tags. Source previews must remain byte-for-byte copies.
    const page = /^[^/]+\.html$/.test(file.fileName);
    return [file.fileName, page ? { ...file, source: serialize(parse(file.source)), raw: file.source } : file];
  }));
}, brotliTimeout);

function brotliBytes(data) {
  return Math.min(...[16, 22].flatMap(window =>
    [z.BROTLI_MODE_GENERIC, z.BROTLI_MODE_TEXT, z.BROTLI_MODE_FONT].map(mode =>
      brotliCompressSync(data, { params: {
        [z.BROTLI_PARAM_QUALITY]: 11, [z.BROTLI_PARAM_LGWIN]: window, [z.BROTLI_PARAM_MODE]: mode,
      } }).byteLength)));
}

function wasmAsset(name) {
  return [...files.values()].find(({ fileName }) =>
    fileName.startsWith("assets/" + name + "-") && fileName.endsWith(".wasm")).source;
}

function withoutHighlighting(html) {
  return html.replace(/<span class="[^"]+">([^<]*)<\/span>/g, "$1");
}

test("the homepage reports separate exact Brotli byte counts for the interpreter and compiler", () => {
  const wasm = wasmAsset("storm");
  expect(Buffer.from(wasm)).toEqual(readFileSync("wasm/storm.wasm"));
  const compressed = brotliBytes(wasm);
  expect(compressed).toBeLessThan(8 * 1024);
  const home = withoutHighlighting(files.get("index.html").source);
  expect(home).toContain(`The WebAssembly module is ${compressed.toLocaleString("en-US")} bytes with Brotli.`);
  const compiler = brotliBytes(wasmAsset("compiler")).toLocaleString("en-US");
  expect(home).toContain(`<code>compiler.wasm</code> (${compiler} bytes`);
  const runtime = brotliBytes(wasmAsset("runtime")).toLocaleString("en-US");
  expect(home).toContain(`<code>runtime.wasm</code> (${runtime} bytes`);
  expect(home).not.toContain("bytes uncompressed");
});

test("Demos groups all eleven playgrounds under one folded disclosure", () => {
  const home = files.get("index.html").source;
  const demos = home.match(/<details id="demos">(.*?)<\/details>/s)[1];
  expect(demos).toContain("<summary><h2>Demos <span>· Eleven playgrounds</span></h2></summary>");
  const groups = [...demos.matchAll(/<section aria-labelledby="(\w+)">([\s\S]*?)<\/section>/g)];
  expect(groups.map(([, id]) => id)).toEqual(["games", "music", "art", "language"]);
  const urls = [];
  for (const [, id, body] of groups) {
    expect(body).toContain(`<h3 id="${id}">`);
    const links = [...body.matchAll(/href="\/(\w+)"/g)].map(([, page]) => page);
    if (id === "games") expect(links).toContain("life");
    for (const page of links) expect(files.has(page + ".html")).toBe(true);
    urls.push(...links);
  }
  expect(urls).toHaveLength(11);
  expect(new Set(urls).size).toBe(11);
  expect(demos).not.toContain('id="interop"');
});

test("the production build minifies rendered pages and leaves sources readable", () => {
  const page = files.get("prism.html").raw;
  expect(page).toMatch(/^<!doctype html>\s*<html lang=en>/i);
  expect(page).not.toMatch(/>\s*\n\s*</);
  expect(page).toContain('viewBox="0 0 24 24"');
  expect(Buffer.from(files.get("sources/prism.html").source)).toEqual(readFileSync("prism.html"));
});

test("Prism has a dedicated stylesheet and all other pages share one", () => {
  const styles = [...files.keys()].filter(path => /^assets\/.*\.css$/.test(path));
  expect(styles).toHaveLength(2);
  const prism = styles.find(path => path.startsWith("assets/prism-"));
  const shared = styles.find(path => path.startsWith("assets/style-"));
  expect(prism).toBeDefined();
  expect(shared).toBeDefined();
  for (const [page, file] of files) {
    if (!/^[^/]+\.html$/.test(page)) continue;
    const links = file.source.matchAll(/<link\b(?=[^>]*\brel="stylesheet")[^>]*\bhref="([^"]+)"/g);
    expect(Array.from(links, ([, href]) => href), page).toEqual(["/" + (page === "prism.html" ? prism : shared)]);
  }
});

test("only fingerprinted assets get immutable caching", () => {
  const headers = readFileSync("public/xmit.toml", "utf8").split("[[headers]]")
    .find(block => block.includes('name = "cache-control"'));
  expect(headers).toContain('value = "public, max-age=31536000, immutable"');
  const cached = new RegExp(headers.match(/on = '([^']+)'/)[1]);
  for (const path of files.keys()) {
    expect(cached.test("/" + path), path).toBe(path.startsWith("assets/"));
    if (path.startsWith("assets/")) expect(path).toMatch(/-[\w-]{8,}\.[^/]+$/);
  }
});

test("the embedding guide uses stable cross-origin copies of the same modules", () => {
  const site = withoutHighlighting(files.get("index.html").source);
  const headers = readFileSync("public/xmit.toml", "utf8").split("[[headers]]")
    .find(block => block.includes('name = "access-control-allow-origin"'));
  expect(headers).toContain('value = "*"');
  const allowed = new RegExp(headers.match(/on = '([^']+)'/)[1]);
  const assets = ["form.js", "wat/runtime.js", "wat/interop.js", "compiler/index.mjs", "compiler/io.mjs",
    "wasm/storm.wasm", "wasm/compiler.wasm", "wasm/runtime.wasm"];
  for (const path of assets) {
    expect("/" + path).toMatch(allowed);
    expect(Buffer.from(files.get(path).source), path).toEqual(readFileSync(path));
  }
  for (const path of ["/stork.stor", "/hello.stor"]) expect(path).toMatch(allowed);
  expect("/sources/form.js").not.toMatch(allowed);
  expect(site).toContain("https://formic.id/form.js");
  expect(site).toContain("https://formic.id/hello.stor");
  expect(site).toContain('&lt;script type="application/x-stor"&gt;');
  expect(site).toContain("await form({ random: Math.random })");
  expect(site).toContain("mission.textContent = app.greet(name)");
  expect(site).toContain("await app.preview(url)");
  expect(site).toContain('await form(fetch("square.wasm"))');
  expect(site).toContain("pnpx @formic.id/compiler --link hello.stor hello.wasm");
  expect(site).toContain('await form(fetch("hello.wasm"),');
});

test("the static reference preserves every example, result and inline snippet", () => {
  const home = files.get("index.html").source;
  // Compare the escaped HTML, including whitespace, before the generated Sources list.
  const examples = html => html.split('<details id="sources">')[0].match(/<(pre|code|samp)\b[^>]*>.*?<\/\1>/gs);
  expect(examples(withoutHighlighting(home))).toEqual(examples(readFileSync("index.html", "utf8")));
  expect(home).not.toMatch(/<script\b/i);
  for (const [, block] of home.matchAll(/<pre>(.*?)<\/pre>/gs)) {
    for (const [, , text] of block.matchAll(/<(code|samp)\b[^>]*>(.*?)<\/\1>/gs)) {
      expect(text).toContain('<span class="');
    }
  }
});

test("reference highlighting distinguishes Form, embedded scripts and stack effects", () => {
  const home = files.get("index.html").source;
  expect(home).toContain('<span class="comment">#c [ d ( e ) ]</span>');
  expect(home).toContain('<samp><span class="type">#u8</span> <span class="number">42</span>');
  expect(home).toContain('<code><span class="word">dup</span></code>');
  expect(home).toContain('</code> <span class="opcode">%48</span>');
  expect(home).toContain('<samp>a → a a</samp>');
  expect(home).toContain('<code>compiler.wasm</code>');
  for (const op of ["&lt;", "&gt;", "&amp;"]) {
    expect(home).toContain(`<code><span class="word">${op}</span></code>`);
  }
  const embed = home.match(/id="embedding".*?<pre><code class="language-html">(.*?)<\/code><\/pre>/s)[1];
  expect(embed).toContain('<span class="word">&lt;script</span>');
  expect(embed).toContain('<span class="word">&gt;f64</span>');
  expect(embed).toContain('<span class="call">greet</span>');
  expect(home).toContain('<pre><code class="language-js"><span class="word">const</span>');
  expect(home).toContain('<code class="language-wat"><span class="word">i32.add</span></code>');
  expect(home).toContain('<span class="word">pnpx</span> <span class="call">@formic.id/compiler</span>');
  expect(home).toContain('<span class="word">pnpm</span> compile public/life.stor wasm/life.wasm');
});

test("the separate compiler loads on demand and produces standalone Wasm", async () => {
  const modules = [...files.keys()].filter(path => /^assets\/.*\.wasm$/.test(path)).sort();
  expect(modules).toEqual([
    expect.stringMatching(/^assets\/compiler-.*\.wasm$/),
    expect.stringMatching(/^assets\/life-.*\.wasm$/),
    expect.stringMatching(/^assets\/prism-.*\.wasm$/),
    expect.stringMatching(/^assets\/runtime-.*\.wasm$/),
    expect.stringMatching(/^assets\/storm-.*\.wasm$/),
  ]);
  const [compiler, , , runtime] = modules;
  expect(Buffer.from(wasmAsset("runtime"))).toEqual(readFileSync("wasm/runtime.wasm"));
  for (const [name, file] of files) {
    if (!/\.html$|^assets\/.*\.js$/.test(name)) continue;
    const text = file.code ?? Buffer.from(file.source).toString();
    if (/\.html$|^assets\/(?:ants|toy)-worker-/.test(name)) expect(text, name).not.toContain(compiler);
    // The lazy compiler chunks may contain the linker even if a page
    // only uses the typed compiler. Only the playground calls it.
    if (text.includes(runtime)) expect(name).toMatch(/^assets\/(?:toy-compiler-worker|compiler)-.*\.js$/);
  }
  const fetch = vi.fn(async url => new Response(wasmAsset(url.pathname.includes("runtime") ? "runtime" : "compiler")));
  vi.stubGlobal("fetch", fetch);
  try {
    const { getCompiler, compileProgram } = await import("../src/compiler");
    expect(fetch).not.toHaveBeenCalled();
    const [compile, again] = await Promise.all([getCompiler(), getCompiler()]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0].pathname).toMatch(/\/compiler(?:-[^/]+)?\.wasm$/);
    expect(again).toBe(compile);
    expect(WebAssembly.validate(compile.shader("x y t"))).toBe(true);
    const { bytes } = compile("x dup *", { x: "f64" });
    const { module, instance } = await WebAssembly.instantiate(bytes);
    expect(WebAssembly.Module.imports(module)).toEqual([]);
    expect(instance.exports.run(0, 0, 7)).toBe(49);
    // Only programs that need dynamic Form operations fetch the runtime template.
    expect((await compileProgram("#u32 7 dup *")).resultKind).toBe(17);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await compileProgram("'hello")).resultKind).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0].pathname).toMatch(/\/runtime(?:-[^/]+)?\.wasm$/);
  } finally {
    vi.unstubAllGlobals();
  }
});

function sources(html) {
  return html.match(/<section class="sources"[^>]*>(.*?)<\/section>/s)[1];
}

function checkLinks(html) {
  const links = [...html.matchAll(/href="\/([^"]+)"/g)].map((match) => match[1]);
  expect(new Set(links).size).toBe(links.length);
  for (const path of links) {
    const parts = path.split("/");
    const count = links.filter(link => link.split("/").at(-1) === parts.at(-1)).length;
    const name = parts.slice(count > 1 ? -2 : -1).join("/");
    expect(html).toContain(`<summary>${name}<a href="/${path}" aria-label="Open ${name}" target="_blank">↗</a></summary><pre></pre>`);
    expect(path).toMatch(/\.(?:html|css|tsx?|m?js|wat|stor|cbor)$/);
    if (path.startsWith("sources/")) {
      const original = readFileSync(path.slice("sources/".length));
      expect(Buffer.from(files.get(path).source), path).toEqual(original);
    } else if (/\.(stor|cbor)$/.test(path)) {
      expect(readFileSync("public/" + path).length).toBeGreaterThan(0);
    } else {
      throw Error("Unexpected generated source " + path);
    }
  }
  return links;
}

test("each demo's Brotli bars count its source files and compiled modules once", { timeout: brotliTimeout }, () => {
  const storm = brotliBytes(wasmAsset("storm"));
  const compiler = brotliBytes(wasmAsset("compiler"));
  const runtime = brotliBytes(wasmAsset("runtime"));
  const sizes = new Map();
  const nav = files.get("index.html").source.match(/<nav>(.*?)<\/nav>/s)[1];
  for (const [, page] of nav.matchAll(/href="\/(\w+)"/g)) {
    if (page === "prism") continue;
    const standalone = page === "life";
    const labels = standalone ? [null] : ["Page", "Runtime"];
    const section = sources(files.get(page + ".html").source);
    const [listed, build] = section.split('<details class="build">');
    const groups = listed.split('<details class="runtime">');
    expect(groups, page).toHaveLength(labels.length);
    expect(build).toContain('href="/sources/vite.config.ts"');
    checkLinks(section);
    const charts = [...section.matchAll(/<figure\b[^>]*>(.*?)<\/figure>/gs)].map(match => match[1]);
    expect(charts, page).toHaveLength(labels.length);
    if (standalone) {
      expect(section, page).not.toContain("<figcaption");
      expect(section, page).not.toContain(">STOR</span>");
    }
    let total = 0;
    for (const [i, label] of labels.entries()) {
      const paths = new Set([...groups[i].matchAll(/href="\/([^"]+)"/g)].map(match => match[1]));
      const separateRuntime = label === "Runtime";
      const compiles = separateRuntime && ["picture", "concert", "toy", "plot", "beats", "ants"].includes(page);
      const template = separateRuntime && page === "toy";
      expect(paths.has("sources/compiler/compile.wat"), page).toBe(compiles);
      expect(paths.has("sources/compiler/dynamic-runtime.wat"), page).toBe(template || page === "life");
      const bytes = standalone ? brotliBytes(wasmAsset(page))
        : (separateRuntime ? storm : 0) + (compiles ? compiler : 0) + (template ? runtime : 0);
      const totals = { HTML: 0, CSS: 0, "TS/JS": 0, STOR: 0, CBOR: 0, WASM: bytes };
      for (const path of paths) {
        const ext = path.split(".").at(-1);
        if (ext === "wat" || (standalone && ext === "stor")) continue;
        const group = ["ts", "tsx", "js", "mjs"].includes(ext) ? "TS/JS" : ext.toUpperCase();
        if (!sizes.has(path)) sizes.set(path, brotliBytes(files.get(path)?.source ?? readFileSync("public/" + path)));
        totals[group] += sizes.get(path);
      }
      const chart = charts[i];
      expect(chart, page).toContain('class="source-bar"');
      const segments = [...chart.matchAll(/style="flex:(\d+);/g)].map(match => Number(match[1]));
      const legend = [...chart.matchAll(/<li><span [^>]+>([^<]+)<\/span> ([\d,]+)<\/li>/g)];
      const parts = Object.entries(totals).filter(([, bytes]) => bytes);
      expect(segments, page).toEqual(parts.map(([, bytes]) => bytes));
      expect(legend.map(([, name, size]) => [name, size]), page).toEqual(
        parts.map(([name, bytes]) => [name, bytes.toLocaleString("en-US")]));
      const subtotal = Object.values(totals).reduce((sum, bytes) => sum + bytes, 0);
      if (label) {
        expect(chart, page).toContain("<figcaption");
        expect(chart, page).toContain(`<strong>${label}</strong> <span>${subtotal.toLocaleString("en-US")} bytes</span>`);
      }
      total += subtotal;
    }
    expect(section, page).toContain(`>${total.toLocaleString("en-US")} bytes with Brotli</span>`);
  }
});

test("Prism transfers under 32 KiB at Brotli 11, including the favicon and Wasm", () => {
  const page = files.get("prism.html");
  const assets = new Set(Array.from(page.source.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g), m => m[1]));
  // Match Chromium's cold-load transferSize, which adds 300 bytes per response.
  const bytes = data => 300 + brotliCompressSync(data, { params: { [z.BROTLI_PARAM_QUALITY]: 11 } }).byteLength;
  let total = bytes(page.raw);
  for (const path of assets) {
    const file = files.get(path);
    total += bytes(file.code ?? file.source);
    for (const other of file.imports ?? []) assets.add(other);
    for (const other of file.viteMetadata?.importedAssets ?? []) assets.add(other);
  }
  for (const ext of ["js", "css", "wasm", "svg"]) {
    expect([...assets].some(path => path.endsWith("." + ext)), ext).toBe(true);
  }
  expect([...files.keys()].some(path => path.includes("modulepreload-polyfill"))).toBe(false);
  expect(total).toBeLessThan(32 * 1024);
});

test("Prism boots without the source viewer or highlighter", () => {
  const page = files.get("prism.html").source;
  expect(page).not.toMatch(/class="sources"|id="sources"|\/sources\/|<!-- sources -->/);
  const imports = browserFiles("prism");
  for (const file of ["src/sources.ts", "src/syntax.ts", "src/style.css"]) expect(imports.has(file)).toBe(false);
  expect(imports.has("src/prism.css")).toBe(true);
  expect(imports.has("src/beats/audio.ts")).toBe(false);
});

test.each([
  "toy", "beats", "concert", "ants", "plot", "picture", "text", "yourself", "factory",
])("%s folds the STORM runtime", page => {
  const section = sources(files.get(page + ".html").source);
  expect(section).toContain('<h2 id="sources">Sources</h2>');
  expect(section).toContain('href="/sources/src/sources.ts"');
  expect(section).toMatch(/<details class="runtime">\s*<summary>Runtime<\/summary>.*href="\/sources\/wat\/storm.wat"/s);
  expect(section).not.toContain("·");
});

test("the interactive VM lists its examples and inspector", () => {
  const links = checkLinks(sources(files.get("toy.html").source));
  const examples = readdirSync("src/examples").filter(file => file.endsWith(".stor"));
  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", "automaton.stor", "rule30.cbor", ...examples.map(file => "sources/src/examples/" + file),
    "sources/toy.html", "sources/src/toy-worker.ts", "sources/src/main.tsx", "sources/src/app.tsx", "sources/src/storm.tsx",
    "sources/src/toy-compiler.ts", "sources/src/toy-compiler-worker.ts", "sources/compiler/dynamic-runtime.wat",
  ]));
});

test("Prism's standalone Wasm carries the Form programs, controls, shaders and score", () => {
  expect(files.get("index.html").source).toContain('<a href="/prism">Play Prism →</a>');
  const module = new WebAssembly.Module(wasmAsset("prism"));
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  const section = name => {
    const data = WebAssembly.Module.customSections(module, "prism." + name);
    expect(data, name).toHaveLength(1);
    return new TextDecoder().decode(data[0]);
  };
  const { exports } = new WebAssembly.Instance(module);
  for (const name of ["run", "dispatch", "turn", "resolve", "view", "events", "frame", "layout", "viewport",
    "gamepad", "devices", "buttons", "menu", "panel", "settings", "link", "decimal", "volume", "room", "noise", "mixer", "transport", "sequence",
    "series", "gesture", "intensity"]) {
    expect(exports[name], name).toBeTypeOf("function");
  }
  expect(WebAssembly.Module.customSections(module, "form.signature")).toHaveLength(1);
  expect(section("wgsl")).toContain("@vertex fn vertex(");
  expect(section("wgsl")).toContain("wordAt(");
  expect(section("vert")).toContain("gl_InstanceID");
  for (const stage of ["vert", "frag"]) {
    expect(section(stage)).toContain("layout(std140) uniform Frame");
    expect(section(stage)).toContain("uvec4 state[28]");
  }
  const { keys, commands } = JSON.parse(section("controls"));
  const buttons = files.get("prism.html").source.matchAll(/data-command="([^"]+)"/g);
  for (const [, name] of buttons) expect(commands[name], name).toBeTypeOf("number");
  expect(keys.KeyJ).toEqual([1, 1, 1, 1]);
  expect(keys.KeyD[0]).toBe(commands.counterclockwise);
  expect(keys.KeyF[0]).toBe(commands.clockwise);
  expect(keys.Space).toEqual([5, 0, 5, 0]);
  expect(keys.ArrowRight).toEqual([null, null, 13, 13]);
  expect(keys.ArrowUp).toEqual([null, null, commands["previous-setting"], 0]);
  expect(keys.ArrowDown).toEqual([null, null, commands["next-setting"], 0]);
  expect(keys.m[0]).toBe(commands.music);
  expect(keys.KeyM).toBeUndefined();
  expect(keys.KeyS).toEqual([commands.sfx, 0, commands.sfx, 0]);
  expect(keys.KeyO).toEqual([commands.options, 0, commands.options, 0]);
  expect(WebAssembly.Module.customSections(module, "prism.music")).toHaveLength(0);
  // Step through Five Colours as the scheduler does, including the loop boundary.
  const address = 8192;
  const [parts] = new Uint32Array(exports.memory.buffer, address + 28, 1);
  const chord = (step, level = 1, danger = false) => {
    const notes = [];
    for (let part = 0; part < parts; part++) {
      let [layers, pitches] = exports.sequence(0, 0, address, step, part, level, +danger);
      while (layers) {
        notes.push([layers & 255, pitches & 255]);
        layers >>>= 8;
        pitches >>>= 8;
      }
    }
    return notes;
  };
  expect(Array.from({ length: 6 }, (_, i) => chord(i).length)).toEqual([2, 3, 2, 3, 4, 5]);
  let start = 0, index = 0;
  const steps = Array.from({ length: 640 }, (_, i) => {
    let step, at;
    [start, index, step, at] = exports.transport(0, 0, address, i / 10, start, index);
    expect([step, at]).toEqual([i, (100 * i + 4 * (i % 2)) / 1000]);
    return chord(16 + step);
  });
  expect([start, index]).toEqual([64, 0]);
  expect(steps.filter(s => s.length)).toHaveLength(428);
  expect(steps.flat()).toHaveLength(2174);
  expect(steps.flat(2).every(id => id > 0)).toBe(true);
  const added = (level, danger) => steps.reduce((sum, base, i) =>
    sum + chord(16 + i, level, danger).length - base.length, 0);
  expect([4, 8, 12].map(level => added(level, false))).toEqual([136, 351, 626]);
  expect(added(1, true)).toBe(229);
  expect(added(19, true)).toBe(626 + 229);
  const chunks = [...files.values()].filter(file => file.type === "chunk");
  expect(chunks.some(file => /wordAt\(|uniform Frame/.test(file.code))).toBe(false);
  expect([...files.keys()].some(path => path.startsWith("assets/prism-music-"))).toBe(false);
});

test("Prism dispatches both pads in one Wasm instance and preserves simultaneous clear sounds", () => {
  const { dispatch, view, memory } = new WebAssembly.Instance(new WebAssembly.Module(wasmAsset("prism"))).exports;
  function words(address, length) {
    new DataView(memory.buffer).setUint32(address, length, true);
    return new Uint32Array(memory.buffer, address + 8, length);
  }
  const left = words(0, 112), right = words(1024, 112), rules = words(2560, 9);
  const send = (command, targets = 0, pads = 2) => dispatch(0, 1024, 2560, command, 0, targets, pads, 123);
  rules.set([1, 1, 1, 5, 0, 1, 0, 1, 42]);
  send(7);
  expect(left[101]).toBe(42);
  expect(right).toEqual(left);
  send(6, 0, 0);
  expect(left[77]).toBe(0);
  send(6);
  expect([left[77], right[77]]).toEqual([1, 1]);

  // A vertical I completes each row at the left wall.
  function prepare(state, lines) {
    state.fill(0x3ffffff8, 40 - lines, 40);
    state[82] = state[89] = 608;
    state[83] = state[84] = 1;
  }
  prepare(left, 3);
  prepare(right, 4);
  const [a, b, winner] = send(5, 3);
  expect([left[79], right[79], winner]).toEqual([3, 4, 0]);
  expect([left[102], right[102]]).toEqual([2, 0]);
  expect(view(0, 0, 0, a).slice(14, 16)).toEqual([1, 4]);
  expect(view(0, 0, 1024, b).slice(14, 16)).toEqual([1, 5]);
  const [, skip] = send(1, 1);
  expect(view(0, 0, 1024, skip).slice(14, 16)).toEqual([-1, -1]);
  expect(left[102]).toBe(2);

  rules[8] = 0;
  send(7);
  expect(left[101]).toBe(0);
  expect(right).toEqual(left);
  rules[7] = 0;
  send(7);
  expect(left[101]).toBe(123);
  expect(right).toEqual(left);
});

test("Prism throttles the idle sky and advances gravity only while playing", () => {
  const { frame } = new WebAssembly.Instance(new WebAssembly.Module(wasmAsset("prism"))).exports;
  const tick = (mode, now, dirty = false, reduced = false) =>
    frame(0, 0, mode, now, 90, 70, Number(dirty), Number(reduced));
  // Gravity milliseconds (-1 skips the tick), paint flag and shader seconds.
  expect(tick(0, 100)).toEqual([-1, 0, 0.1]);
  expect(tick(0, 102)).toEqual([-1, 1, 0.102]);
  expect(tick(0, 102, false, true)).toEqual([-1, 0, 0]);
  expect(tick(1, 106)).toEqual([16, 1, 0.106]);
  expect(tick(1, 1000, false, true)).toEqual([250, 1, 0]);
  expect(tick(2, 1000)).toEqual([-1, 0, 1]);
  expect(tick(2, 1000, true)).toEqual([-1, 1, 1]);
});

test("Life keeps its Form, browser and VM sources visible above the build tools", () => {
  const html = files.get("life.html").source;
  const [main, build] = sources(html).split('<details class="build">');
  expect(checkLinks(main)).toEqual(expect.arrayContaining([
    "stork.stor", "life.stor", "sources/life.html", "sources/src/life.ts", "sources/src/life-step.stor", "sources/src/life.wat",
    "sources/src/stor.ts", "sources/src/canvas-worker.ts", "sources/src/script.ts", "sources/wat/frames.js", "sources/wat/runtime.js",
    "sources/wat/storm.wat", "sources/wat/form.wat", "sources/wat/heap.wat", "sources/wat/numeric.wat",
    "sources/wat/stor.wat", "sources/wat/snapshot.wat", "sources/compiler/dynamic-runtime.wat",
  ]));
  expect(checkLinks(build)).toEqual(expect.arrayContaining([
    "sources/compiler/compile.mjs", "sources/compiler/application.mjs",
    "sources/compiler/bundle.mjs", "sources/compiler/compile.wat",
  ]));
  expect(sources(html)).not.toContain("beats");
  expect(html).not.toContain("application/x-stor");
  expect(html).not.toContain("debugger");
});

test.each([
  ["beats", "Form beats"],
  ["concert", "Form a concert"],
  ["ants", "Form an ant colony"],
  ["plot", "Form shapes"],
  ["picture", "Form a picture"],
  ["text", "Form text"],
  ["yourself", "Form yourself"],
  ["factory", "Form a factory"],
])("/%s uses the same name on the homepage, in the title and in the heading", (route, name) => {
  expect(files.get("index.html").source).toContain(`<a href="/${route}">${name} →</a>`);
  const page = files.get(route + ".html").source;
  expect(page).toContain(`<title>${name} · formic.id</title>`);
  expect(page).toMatch(/<body>\s*<a href="\/">formic\.id<\/a>\s*<h1>/);
  expect(page).toContain(`<h1>${name}</h1>`);
});

test.each(["picture", "text", "yourself", "factory", "concert"])("%s publishes every original Form source", page => {
  const html = files.get(page + ".html").source;
  const links = checkLinks(sources(html));
  const programs = readdirSync("src/" + page).filter(name => name.endsWith(".stor"));
  expect(links).toEqual(expect.arrayContaining(["stork.stor", ...programs.map(name => "sources/src/" + page + "/" + name)]));
  if (page === "picture" || page === "concert") expect(links).toContain("sources/src/picture/wasm.ts");
  if (page === "concert") {
    expect(html).toContain('id="score"');
    expect(html).toContain('id="image"');
    expect(links).toContain("sources/src/beats/score.stor");
  }
  if (page !== "factory") {
    expect(links).toContain("sources/src/studio.stor");
    expect(html).toContain('id="code"');
  }
});

test("Form an ant colony links to each program, simulation and debugger", () => {
  const page = files.get("ants.html").source;
  const section = sources(page);
  const presets = [...page.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
  expect(presets).toEqual(["forage", "couriers", "orbits", "lace", "weave"]);
  expect(checkLinks(section)).toEqual(expect.arrayContaining([
    "stork.stor", "colony.stor", "terrain.stor", ...presets.map(name => name + ".stor"), "sources/ants.html",
    "sources/src/ants-simulation.ts", "sources/src/ants/model.ts", "sources/src/ants/fields.ts", "sources/src/ants/grid.ts",
    "sources/src/ants/policy.ts", "sources/src/ants/clock.ts",
    "sources/src/ants/world.ts", "sources/src/ants-worker.ts", "sources/src/debugger.tsx",
  ]));
});

const plotPrograms = ["series", "pen", "sliders", "workspace", "bloom", "canopy", "carpet", "crystal", "dragon", "fern",
  "gasket", "gosper", "hilbert", "koch", "levy", "orbit", "shell", "vortex"]
  .map(name => "src/plot/" + name + ".stor");

test("Form shapes links to the original sketches", () => {
  const page = files.get("plot.html").source;
  const links = checkLinks(sources(page));
  expect(links.filter(path => path.endsWith(".stor"))).toEqual(["stork.stor", ...plotPrograms.map(p => "sources/" + p)]);
  expect(links).toEqual(expect.arrayContaining([
    "sources/src/evaluate.ts", "sources/src/debugger.tsx", "sources/src/plot.ts", "sources/src/plot/series.ts",
  ]));
});

test("Form beats and Form shapes publish their STOR files once", () => {
  const html = files.get("beats.html").source;
  const presets = html.match(/<select id="presets"[^>]*>(.*?)<\/select>/s)[1];
  expect(presets).toContain("Load example…");
  const examples = [...presets.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
  expect(examples).toEqual(["blank", "jam", "voices", "drone", "techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit"]);
  expect(files.get("concert.html").source).toContain(presets);
  expect(html).not.toContain("definition-links");

  const programs = ["workspace", "score", "band", "notebook", "library", "sound", "perform", "plots", "lyrics", "blocks", "reference", ...examples]
    .map(name => `src/beats/${name}.stor`);
  for (const page of ["beats", "concert"]) {
    const links = checkLinks(sources(files.get(page + ".html").source));
    expect(links).toEqual(expect.arrayContaining(["stork.stor", "sources/src/plot/sliders.stor",
      ...programs.map(path => "sources/" + path)]));
  }
  expect([...files.keys()].filter(file => /^sources\/src\/(beats|plot)\/.*\.stor$/.test(file)).sort())
    .toEqual([...programs, ...plotPrograms].map(path => `sources/${path}`).sort());
  for (const path of programs) {
    expect(Buffer.from(files.get(`sources/${path}`).source), path).toEqual(readFileSync(path));
  }
  expect(readFileSync("public/stork.stor")).toEqual(readFileSync("src/stork.stor"));
});

test("Beats shows the page, editor and audio sources and folds the runtime", () => {
  const section = sources(files.get("beats.html").source);
  const [main, runtime] = section.split('<details class="build">')[0].split('<details class="runtime">');
  const visible = checkLinks(main);
  expect(visible.sort()).toEqual([
    ...readdirSync("src/beats").filter(file => /\.(ts|stor)$/.test(file)).map(file => `sources/src/beats/${file}`),
    "sources/beats.html", "sources/src/style.css", "sources/src/sources.ts",
    "sources/src/syntax.ts", "sources/src/editor.ts", "sources/src/complete.ts", "sources/src/url.ts",
    "sources/src/beats.ts", "sources/src/synth.ts", "stork.stor", "sources/src/plot/sliders.stor",
  ].sort());
  expect(checkLinks(runtime)).toEqual([
    "sources/src/evaluate.ts", "sources/src/worker-client.ts", "sources/src/worker.ts", "sources/src/sap.ts", "sources/wat/runtime.js",
    "sources/src/inspect.ts",
    "sources/src/debug.ts", "sources/src/debugger.tsx", "sources/src/storm.tsx", "sources/src/sap-view.tsx",
    "sources/wat/storm.wat", "sources/wat/form.wat", "sources/wat/heap.wat",
    "sources/wat/numeric.wat", "sources/wat/stor.wat", "sources/wat/snapshot.wat",
    "sources/src/compiler.ts", "sources/compiler/index.mjs", "sources/compiler/io.mjs",
    ...readdirSync("compiler").filter(name => name.endsWith(".wat") && name !== "dynamic-runtime.wat")
      .sort().map(name => "sources/compiler/" + name),
  ]);
});

test("the canvas worker excludes playground, plot and music code", () => {
  const chunks = [...files.values()].filter(file => /^assets\/canvas-worker-.*\.js$/.test(file.fileName));
  expect(chunks).toHaveLength(1);
  const code = Buffer.from(chunks[0].source ?? chunks[0].code).toString();
  expect(code).not.toContain("canvas-event");
  expect(code).not.toContain("life-step");
  expect(code).not.toMatch(/assets\/(?:compiler|runtime)-[\w-]+\.wasm/);
  expect(code).toMatch(/assets\/life-[\w-]+\.wasm/);
  for (const other of ["expected a same-origin URL", "Too many instructions.", "application/cbor+form"]) {
    expect(code).not.toContain(other);
  }
});

test("Life links its own memory, native words and runtime without the debugger", () => {
  const life = new WebAssembly.Module(wasmAsset("life"));
  const exports = WebAssembly.Module.exports(life);
  expect(exports.filter(item => item.kind === "memory")).toHaveLength(1);
  expect(exports.map(item => item.name)).not.toContain("displayVM");
  expect(WebAssembly.Module.imports(life).map(item => item.module + "." + item.name).sort()).toEqual([
    "canvas.present", "host.formatFloat", "host.parseFloat", "host.pow", "host.word",
  ]);
  const [words] = WebAssembly.Module.customSections(life, "form.words");
  expect(Object.fromEntries(JSON.parse(new TextDecoder().decode(words)))).toEqual({
    "life-step": 7, "life-edit": 3, "life-resize": 4, "canvas-event": 0, "yield-frame": 0,
  });
});

test("canvas bindings ship only with Life", () => {
  for (const [name, file] of files) {
    if (!name.startsWith("assets/") || name.startsWith("assets/canvas-worker-")) continue;
    if (/^assets\/life-.*\.wasm$/.test(name)) continue;
    expect(file.code ?? Buffer.from(file.source).toString(), name).not.toContain("canvas-event");
  }
  const wasm = new WebAssembly.Module(wasmAsset("storm"));
  const exports = WebAssembly.Module.exports(wasm).map(item => item.name);
  expect(WebAssembly.Module.imports(wasm).map(item => item.name)).not.toContain("postScript");
  expect(exports).not.toContain("enableJavaScript");
  expect(exports).not.toContain("stepFrame");
  expect(exports).not.toContain("canvasInput");
});

test("the browser loads Form files without embedding copies in JavaScript", () => {
  const code = [...files.values()].filter(file => file.fileName.endsWith(".js"))
    .map(file => file.code ?? Buffer.from(file.source).toString()).join("\n");
  expect(code).not.toContain("split-tag %5  tag %6");
  expect(code).not.toContain("four-on-the-floor (");
  expect(code).not.toContain("init-editor (");
  expect(code).not.toContain("layer-defaults {");
  expect(code).not.toContain("homeward leave-trail");
  expect(code).not.toContain("forward forward forward");
  expect(code).not.toContain("~sliders~");
  expect(code).not.toContain("accept-controls (");
  expect(code).not.toContain("] #f64 91 slider");
  expect(code).toContain("/stork.stor");
});

test("the optional debugger follows Sources and never embeds a separate playground", () => {
  for (const page of ["beats.html", "plot.html"]) {
    const html = files.get(page).source;
    expect(html).toMatch(/<details class="debugger">\s*<summary>Interactive VM debugger<\/summary>/);
    expect(html.indexOf('class="debugger"')).toBeGreaterThan(html.indexOf('class="sources"'));
    expect(html).not.toContain("<iframe");
    expect(sources(html)).toContain('href="/sources/src/debugger.tsx"');
  }
});

// Follow source imports rather than generated chunks, which Vite may share
// between pages. Count only the lazy branches the page can actually select.
function browserFiles(page) {
  const visited = new Set();
  function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const code = readFileSync(file, "utf8");
    function follow(specifier) {
      if (!specifier?.startsWith(".")) return;
      const path = join(dirname(file), specifier.split("?")[0]);
      if (path.startsWith("wasm/")) return;
      const target = [path, path + ".ts", path + ".tsx"].find(name => statSync(name, { throwIfNoEntry: false })?.isFile());
      expect(target, file + " imports " + specifier).toBeDefined();
      visit(target);
    }
    if (file.endsWith(".css")) {
      for (const [, path] of code.matchAll(/@import\s+["']([^"']+)/g)) follow(path);
    } else if (file.endsWith(".html")) {
      for (const [, path] of code.matchAll(/(?:src|href)="\/(src\/[^"]+\.(?:tsx?|css))"/g)) follow("./" + path);
    } else if (/\.(?:tsx?|m?js)$/.test(file)) {
      const { module } = parseSync(file, code);
      for (const { entries, moduleRequest } of module.staticImports) {
        if (!entries.length || entries.some(e => !e.isType)) follow(moduleRequest.value);
      }
      for (const { entries } of module.staticExports) {
        for (const entry of entries) if (!entry.isType) follow(entry.moduleRequest?.value);
      }
      for (const { moduleRequest: { start, end } } of module.dynamicImports) {
        const path = code.slice(start + 1, end - 1);
        if (file === "src/beats.ts" && path === "./concert" && page !== "concert") continue;
        if (file === "src/studio.ts" && path === "./picture/viewer" && page !== "picture") continue;
        if (file === "src/studio-worker.ts" && !["picture", "concert"].includes(page)) continue;
        if (file === "src/worker.ts" && (path === "./beats/score" ? page === "plot" : page !== "plot")) continue;
        follow(path);
      }
    }
  }
  visit(page + ".html");
  if (page === "concert") visit("beats.html");
  if (["picture", "text", "yourself"].includes(page)) visit("src/studio.html");
  return visited;
}

test("source viewers list the browser modules and styles their playgrounds use", () => {
  const home = files.get("index.html").source;
  for (const [, page] of home.match(/<nav>(.*?)<\/nav>/s)[1].matchAll(/href="\/(\w+)"/g)) {
    if (page === "prism") continue;
    const [browser, build] = sources(files.get(page + ".html").source).split('<details class="build">');
    const links = [...browser.matchAll(/href="\/sources\/([^"]+)"/g)].map(m => m[1]);
    const expected = browserFiles(page);
    for (const path of expected) if (path.endsWith(".stor")) expect(links, page).toContain(path);
    const script = path => /\.(?:tsx?|m?js|css|html)$/.test(path);
    expect(links.filter(script).sort(), page).toEqual([...expected].filter(script).sort());
    expect(build).toContain('href="/sources/wat/assemble.mjs"');
    const usesCompiler = expected.has("src/compiler.ts") || page === "life";
    expect(build.includes('href="/sources/compiler/build.mjs"'), page).toBe(usesCompiler);
    expect(build.includes('href="/sources/compiler/dynamic-runtime.wat"'), page)
      .toBe(usesCompiler && !["toy", "life"].includes(page));
  }
});

test("the reference and standalone demo publish their own files and all referenced sources", () => {
  for (const name of ["index", "demo"]) {
    const html = files.get(name + ".html").source;
    const section = html.match(/<details id="sources">(.*?)<\/details>/s)[1];
    const expected = name === "index" ? ["index.html", "src/style.css"] :
      ["demo.html", "src/style.css", "src/sources.ts", "src/syntax.ts"];
    for (const file of expected) expect(section).toContain('href="/sources/' + file + '"');
    for (const [, path] of html.matchAll(/href="\/(sources\/[^"]+)"/g)) {
      expect(Buffer.from(files.get(path).source), path).toEqual(readFileSync(path.slice("sources/".length)));
    }
  }
});
