import { readdirSync, readFileSync } from "node:fs";
import { brotliCompressSync, constants as z } from "node:zlib";
import { build } from "vite";
import { beforeAll, expect, test } from "vitest";

let files;
beforeAll(async () => {
  const { output } = await build({ build: { write: false }, logLevel: "silent" });
  files = new Map(output.map((file) => [file.fileName, file]));
});

test("the homepage reports raw and Brotli sizes for the emitted WebAssembly module", () => {
  const modules = [...files.keys()].filter((path) => path.endsWith(".wasm"));
  expect(modules).toEqual([expect.stringMatching(/^assets\/storm-.*\.wasm$/)]);
  const wasm = files.get(modules[0]).source;
  const bytes = wasm.byteLength;
  const compressed = Math.min(...[16, 22].flatMap(window =>
    [z.BROTLI_MODE_GENERIC, z.BROTLI_MODE_TEXT, z.BROTLI_MODE_FONT].map(mode =>
      brotliCompressSync(wasm, { params: {
        [z.BROTLI_PARAM_QUALITY]: 11, [z.BROTLI_PARAM_LGWIN]: window, [z.BROTLI_PARAM_MODE]: mode,
      } }).byteLength)));
  expect(compressed).toBeLessThan(8 * 1024);
  const home = files.get("index.html").source;
  expect(home).toContain(`${bytes.toLocaleString("en-US")} bytes uncompressed`);
  expect(home).toContain(`${(bytes / 1000).toFixed(1)}&nbsp;kB`);
  expect(home).toContain(`${compressed.toLocaleString("en-US")} bytes with Brotli`);
  expect(home).toContain(`${(compressed / 1000).toFixed(1)}&nbsp;kB</span> with Brotli`);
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
    expect(path).toMatch(/\.(?:html|css|tsx?|js|wat|stor)$/);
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

test.each(["life", "beats", "ants", "plot"])("%s has a shared Sources section with a folded runtime", page => {
  const section = sources(files.get(page + ".html").source);
  expect(section).toContain('<h2 id="sources">Sources</h2>');
  expect(section).toContain('href="/sources/src/sources.ts"');
  expect(section).toMatch(/<details class="runtime">\s*<summary>Runtime<\/summary>.*href="\/sources\/wat\/storm.wat"/s);
  expect(section).not.toContain("·");
});

test("Life links only to original sources", () => {
  const html = files.get("life.html").source;
  const links = checkLinks(sources(html));
  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", "life.stor", "sources/life.html",
    "sources/wat/storm.wat", "sources/wat/canvas.wat", "sources/wat/runtime.js",
  ]));
  expect(links.some((path) => path.includes("beats"))).toBe(false);
  expect([...html.matchAll(/<script src="([^"]+)" type="application\/x-stor"/g)]
    .map((match) => match[1])).toEqual(["/life.stor"]);
});

test.each([
  ["beats", "Form beats"],
  ["ants", "Form an ant colony"],
  ["plot", "Form shapes"],
])("/%s uses the same name on the homepage, in the title and in the heading", (route, name) => {
  expect(files.get("index.html").source).toContain(`<a href="/${route}">${name} →</a>`);
  const page = files.get(route + ".html").source;
  expect(page).toContain(`<title>${name} · formic.id</title>`);
  expect(page).toMatch(/<body>\s*<a href="\/">formic\.id<\/a>\s*<h1>/);
  expect(page).toContain(`<h1>${name}</h1>`);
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

const plotPrograms = ["pen", "sliders", "workspace", "bloom", "canopy", "carpet", "crystal", "dragon", "fern",
  "gasket", "gosper", "hilbert", "koch", "levy", "orbit", "shell", "vortex"]
  .map(name => "src/plot/" + name + ".stor");

test("Form shapes links to the original sketches", () => {
  const page = files.get("plot.html").source;
  const links = checkLinks(sources(page));
  expect(links.filter(path => path.endsWith(".stor"))).toEqual(["stork.stor", ...plotPrograms.map(p => "sources/" + p)]);
  expect(links).toEqual(expect.arrayContaining(["sources/src/evaluate.ts", "sources/src/debugger.tsx", "sources/src/plot.ts"]));
});

test("Form beats and Form shapes publish their STOR files once", () => {
  const html = files.get("beats.html").source;
  const presets = html.match(/<div id="presets"[^>]*>(.*?)<\/div>/s)[1];
  const buttons = [...presets.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(match => match[1]);
  expect(buttons).toEqual(["techno", "voices", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "blank"]);
  expect([...html.matchAll(/href="([^"]+\.stor)"/g)].map(match => match[1]))
    .toEqual(["/sources/src/beats/workspace.stor", "/sources/src/beats/score.stor"]);
  expect(html).not.toContain("definition-links");

  const programs = ["workspace", "score", "notebook", "library", "sound", "perform", "plots", "lyrics", ...buttons]
    .map(name => `src/beats/${name}.stor`);
  expect([...files.keys()].filter(file => file.endsWith(".stor")).sort())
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
    "sources/src/beats.ts", "sources/src/beats/workspace.stor", "sources/src/beats/score.stor", "sources/src/synth.ts",
  ].sort());
  expect(checkLinks(runtime)).toEqual([
    "sources/src/evaluate.ts", "sources/src/sap.ts", "sources/src/worker.ts", "sources/wat/runtime.js",
    "sources/src/debug.ts", "sources/src/debugger.tsx", "sources/src/storm.tsx", "sources/src/sap-view.tsx",
    "sources/wat/storm.wat", "sources/wat/form.wat", "sources/wat/heap.wat",
    "sources/wat/numeric.wat", "sources/wat/stor.wat", "sources/wat/snapshot.wat",
  ]);
});

test("the browser loads Form files without embedding copies in JavaScript", () => {
  const code = [...files.values()].filter(file => file.fileName.endsWith(".js"))
    .map(file => file.code ?? Buffer.from(file.source).toString()).join("\n");
  expect(code).not.toContain("halt %0  noop %1");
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
  for (const page of ["life.html", "beats.html", "plot.html"]) {
    const html = files.get(page).source;
    expect(html).toMatch(/<details class="debugger">\s*<summary>Interactive VM debugger<\/summary>/);
    expect(html.indexOf('class="debugger"')).toBeGreaterThan(html.indexOf('class="sources"'));
    expect(html).not.toContain("<iframe");
    expect(sources(html)).toContain('href="/sources/src/debugger.tsx"');
  }
});
