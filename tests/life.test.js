import { readdirSync, readFileSync } from "node:fs";
import { brotliCompressSync, constants as z } from "node:zlib";
import { build } from "vite";
import { beforeAll, expect, test, vi } from "vitest";

// Both the build and the independent size check compress every source six ways at quality 11.
const brotliTimeout = 30_000;
let files;
beforeAll(async () => {
  const { output } = await build({ build: { write: false }, logLevel: "silent" });
  files = new Map(output.map((file) => [file.fileName, file]));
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

test("the homepage reports separate exact Brotli byte counts for the interpreter and compiler", () => {
  const wasm = wasmAsset("storm");
  expect(Buffer.from(wasm)).toEqual(readFileSync("wasm/storm.wasm"));
  const compressed = brotliBytes(wasm);
  expect(compressed).toBeLessThan(8 * 1024);
  const home = files.get("index.html").source;
  expect(home).toContain(`The WebAssembly module is ${compressed.toLocaleString("en-US")} bytes with Brotli.`);
  const compiler = brotliBytes(wasmAsset("compiler")).toLocaleString("en-US");
  expect(home).toContain(`<code>compiler.wasm</code> (${compiler} bytes`);
  const runtime = brotliBytes(wasmAsset("runtime")).toLocaleString("en-US");
  expect(home).toContain(`<code>runtime.wasm</code> (${runtime} bytes`);
  expect(home).not.toContain("bytes uncompressed");
});

test("the separate compiler loads on demand and produces standalone Wasm", async () => {
  const modules = [...files.keys()].filter(path => path.endsWith(".wasm")).sort();
  expect(modules).toEqual([
    expect.stringMatching(/^assets\/compiler-.*\.wasm$/),
    expect.stringMatching(/^assets\/life-.*\.wasm$/),
    expect.stringMatching(/^assets\/runtime-.*\.wasm$/),
    expect.stringMatching(/^assets\/storm-.*\.wasm$/),
  ]);
  const [compiler, , runtime] = modules;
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
    const name = path.split("/").at(-1);
    expect(html).toContain(`<summary>${name}<a href="/${path}" aria-label="Open ${name}" target="_blank">↗</a></summary><pre></pre>`);
    expect(path).toMatch(/\.(?:html|css|tsx?|m?js|wat|stor)$/);
    if (path.startsWith("sources/")) {
      const original = readFileSync(path.slice("sources/".length));
      expect(Buffer.from(files.get(path).source), path).toEqual(original);
    } else if (path.endsWith(".stor")) {
      expect(readFileSync(`public/${path}`, "utf8")).not.toBe("");
    } else {
      throw Error("Unexpected generated source " + path);
    }
  }
  return links;
}

test("each demo has separate Brotli bars for page sources and runtime", { timeout: brotliTimeout }, () => {
  const wasm = brotliBytes(wasmAsset("storm"));
  const compiler = brotliBytes(wasmAsset("compiler"));
  const runtime = brotliBytes(wasmAsset("runtime"));
  const sizes = new Map();
  const nav = files.get("index.html").source.match(/<nav>(.*?)<\/nav>/s)[1];
  for (const [, page] of nav.matchAll(/href="\/(\w+)"/g)) {
    const section = sources(files.get(page + ".html").source);
    const groups = section.split('<details class="runtime">');
    const charts = [...section.matchAll(/<figure>(.*?)<\/figure>/gs)].map(match => match[1]);
    expect(charts, page).toHaveLength(2);
    let total = 0;
    for (const [i, label] of ["Page", "Runtime"].entries()) {
      const paths = new Set([...groups[i].matchAll(/href="\/([^"]+)"/g)].map(match => match[1]));
      if ((page === "beats" || page === "concert") && !i) {
        paths.add("stork.stor").add("sources/src/plot/sliders.stor");
        for (const file of readdirSync("src/beats")) {
          if (file.endsWith(".stor")) paths.add("sources/src/beats/" + file);
        }
      }
      const compiles = i === 1 && ["picture", "concert", "toy", "plot", "beats", "ants", "life"].includes(page);
      const linksRuntime = i === 1 && ["toy", "life"].includes(page);
      expect(paths.has("sources/compiler/compile.wat"), page).toBe(compiles);
      expect(paths.has("sources/compiler/dynamic-runtime.wat"), page).toBe(linksRuntime);
      const bytes = i && page === "life" ? brotliBytes(wasmAsset("life"))
        : (i ? wasm : 0) + (compiles ? compiler : 0) + (linksRuntime ? runtime : 0);
      const totals = { WASM: bytes, HTML: 0, CSS: 0, "TS/JS": 0, STOR: 0 };
      for (const path of paths) {
        const ext = path.split(".").at(-1);
        if (ext === "wat") continue;
        const group = ["ts", "tsx", "js", "mjs"].includes(ext) ? "TS/JS" : ext.toUpperCase();
        if (!sizes.has(path)) sizes.set(path, brotliBytes(files.get(path)?.source ?? readFileSync("public/" + path)));
        totals[group] += sizes.get(path);
      }
      const chart = charts[i];
      const segments = [...chart.matchAll(/style="flex:(\d+);/g)].map(match => Number(match[1]));
      expect(segments, page + " " + label).toEqual(Object.values(totals).filter(Boolean));
      for (const [group, bytes] of Object.entries(totals)) {
        if (bytes) expect(chart, page).toContain(`>${group}</span> ${bytes.toLocaleString("en-US")}</li>`);
      }
      const subtotal = segments.reduce((sum, bytes) => sum + bytes, 0);
      expect(chart, page).toContain(`<strong>${label}</strong> <span>${subtotal.toLocaleString("en-US")} bytes</span>`);
      total += subtotal;
    }
    expect(section, page).toContain(total.toLocaleString("en-US") + " bytes with Brotli");
  }
});

test.each(["toy", "life", "beats", "concert", "ants", "plot"])("%s has a shared Sources section with a folded runtime", page => {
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
    "stork.stor", "automaton.stor", ...examples.map(file => "sources/src/examples/" + file),
    "sources/toy.html", "sources/src/toy-worker.ts", "sources/src/main.tsx", "sources/src/app.tsx", "sources/src/storm.tsx",
    "sources/src/toy-compiler.ts", "sources/src/toy-compiler-worker.ts", "sources/compiler/dynamic-runtime.wat",
  ]));
});

test("Life links only to original sources", () => {
  const html = files.get("life.html").source;
  const links = checkLinks(sources(html));
  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", "life.stor", "sources/life.html", "sources/src/canvas-worker.ts", "sources/src/script.ts",
    "sources/src/life-step.stor", "sources/src/life.wat", "sources/compiler/bundle.mjs", "sources/compiler/compile.wat",
    "sources/wat/storm.wat", "sources/src/life.ts", "sources/wat/runtime.js",
  ]));
  expect(links.some((path) => path.includes("beats"))).toBe(false);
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
  expect([...html.matchAll(/href="([^"]+\.stor)"/g)].map(match => match[1]))
    .toEqual(["/sources/src/beats/workspace.stor", "/sources/src/beats/score.stor", "/sources/src/beats/band.stor"]);
  expect(html).not.toContain("definition-links");

  const programs = ["workspace", "score", "band", "notebook", "library", "sound", "perform", "plots", "lyrics", "blocks", "reference", ...examples]
    .map(name => `src/beats/${name}.stor`);
  expect([...files.keys()].filter(file => /^sources\/src\/(beats|plot)\/.*\.stor$/.test(file)).sort())
    .toEqual([...programs, ...plotPrograms].map(path => `sources/${path}`).sort());
  for (const path of programs) {
    expect(Buffer.from(files.get(`sources/${path}`).source), path).toEqual(readFileSync(path));
  }
  expect(readFileSync("public/stork.stor")).toEqual(readFileSync("src/stork.stor"));
});

test("Beats shows the page, editor and audio sources and folds the runtime", () => {
  const section = sources(files.get("beats.html").source);
  const runtime = section.match(/<details class="runtime">\s*<summary>Runtime<\/summary>.*<\/details>/s)[0];
  const visible = checkLinks(section.replace(runtime, ""));
  expect(visible.sort()).toEqual([
    ...readdirSync("src/beats").filter(file => file.endsWith(".ts")).map(file => `sources/src/beats/${file}`),
    "sources/beats.html", "sources/src/beats.css", "sources/src/editor.css", "sources/src/style.css", "sources/src/sources.ts",
    "sources/src/syntax.ts", "sources/src/editor.ts", "sources/src/complete.ts", "sources/src/url.ts",
    "sources/src/beats.ts", "sources/src/beats/workspace.stor", "sources/src/beats/score.stor", "sources/src/synth.ts",
    "sources/src/beats/band.stor",
  ].sort());
  expect(checkLinks(runtime)).toEqual([
    "sources/src/evaluate.ts", "sources/src/worker.ts", "sources/src/sap.ts", "sources/wat/runtime.js",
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
