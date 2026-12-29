import { readdirSync, readFileSync } from "node:fs";
import { build } from "vite";
import { beforeAll, expect, test } from "vitest";

let files;
beforeAll(async () => {
  const { output } = await build({ build: { write: false }, logLevel: "silent" });
  files = new Map(output.map((file) => [file.fileName, file]));
});

test("the homepage reports the emitted WebAssembly module size", () => {
  const modules = [...files.keys()].filter((path) => path.endsWith(".wasm"));
  expect(modules).toEqual([expect.stringMatching(/^assets\/storm-.*\.wasm$/)]);
  const bytes = files.get(modules[0]).source.byteLength;
  const home = files.get("index.html").source;
  expect(home).toContain(`${bytes.toLocaleString("en-US")} bytes uncompressed`);
  expect(home).toContain(`${(bytes / 1000).toFixed(1)}&nbsp;kB`);
});

function sources(html) {
  return html.match(/<section class="sources"[^>]*>(.*?)<\/section>/s)[1];
}

function checkLinks(html) {
  const links = [...html.matchAll(/href="\/([^"]+)"/g)].map((match) => match[1]);
  expect(new Set(links).size).toBe(links.length);
  expect(links.some((path) => path.endsWith(".nim") || path.endsWith(".wasm"))).toBe(false);
  for (const path of links) {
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

test("Beats links to each original Form file from the program", () => {
  const html = files.get("beats.html").source;
  const presets = html.match(/<div id="presets"[^>]*>(.*?)<\/div>/s)[1];
  const buttons = [...presets.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(match => match[1]);
  const examples = checkLinks(presets);
  expect(examples).toHaveLength(8);
  expect(examples).toEqual(buttons.map(name => `sources/src/beats/${name}.stor`));
  const definitions = checkLinks(html.match(/<template id="definition-links">(.*?)<\/template>/s)[1]);
  expect(definitions).toEqual(["stork.stor", ...["notebook", "library", "sound", "perform", "plots"]
    .map(name => `sources/src/beats/${name}.stor`)]);
  const all = readdirSync("src/beats").filter(file => file.endsWith(".stor"))
    .map(file => `sources/src/beats/${file}`);
  expect([...examples, ...definitions].sort()).toEqual([...all, "stork.stor"].sort());
  expect([...files.keys()].filter(file => file.endsWith(".stor")).sort()).toEqual(all.sort());
});

test("Beats shows the page, editor and audio sources and folds the runtime", () => {
  const section = sources(files.get("beats.html").source);
  const runtime = section.match(/<details class="runtime">\s*<summary>Runtime<\/summary>.*<\/details>/s)[0];
  const visible = checkLinks(section.replace(runtime, ""));
  expect(visible).toHaveLength(11);
  expect(visible.sort()).toEqual([
    ...readdirSync("src/beats").filter(file => file.endsWith(".ts")).map(file => `sources/src/beats/${file}`),
    "sources/beats.html", "sources/src/beats.css", "sources/src/style.css", "sources/src/fonts.css",
    "sources/src/beats.ts", "sources/src/synth.ts",
  ].sort());
  expect(checkLinks(runtime)).toEqual([
    "sources/src/sap.ts", "sources/src/worker.ts", "sources/wat/runtime.js",
    "sources/wat/storm.wat", "sources/wat/form.wat", "sources/wat/heap.wat",
    "sources/wat/numeric.wat", "sources/wat/stor.wat", "sources/wat/snapshot.wat",
  ]);
});

test("the browser loads the linked Form files without embedding copies in JavaScript", () => {
  const code = [...files.values()].filter(file => file.fileName.endsWith(".js"))
    .map(file => file.code ?? Buffer.from(file.source).toString()).join("\n");
  expect(code).not.toContain("halt %0  noop %1");
  expect(code).not.toContain("four-on-the-floor (");
  expect(code).not.toContain("layer-defaults {");
  expect(code).toContain("/stork.stor");
});
