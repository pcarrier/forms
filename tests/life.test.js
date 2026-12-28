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

function checkSources(html) {
  const section = html.match(/<section class="sources"[^>]*>(.*?)<\/section>/s)[1];
  const links = [...section.matchAll(/href="\/([^"]+)"/g)].map((match) => match[1]);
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
  const links = checkSources(html);
  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", "life.stor", "sources/life.html",
    "sources/wat/storm.wat", "sources/wat/canvas.wat", "sources/wat/runtime.js",
  ]));
  expect(links.some((path) => path.includes("beats"))).toBe(false);
  expect([...html.matchAll(/<script src="([^"]+)" type="application\/x-stor"/g)]
    .map((match) => match[1])).toEqual(["/life.stor"]);
});

test("Beats links to its library, examples, browser code and VM", () => {
  const html = files.get("beats.html").source;
  const links = checkSources(html);
  const music = readdirSync("src/beats").filter((file) => /\.(stor|ts)$/.test(file));
  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", ...music.map((file) => `sources/src/beats/${file}`),
    "sources/beats.html", "sources/src/beats.css", "sources/src/style.css", "sources/src/fonts.css",
    "sources/src/beats.ts", "sources/src/synth.ts", "sources/src/sap.ts", "sources/src/worker.ts",
    "sources/wat/runtime.js", "sources/wat/storm.wat", "sources/wat/snapshot.wat",
  ]));
  expect(links.some((path) => path.includes("canvas") || path === "life.stor")).toBe(false);
});


test("the browser loads the linked Form files without embedding copies in JavaScript", () => {
  const code = [...files.values()].filter(file => file.fileName.endsWith(".js"))
    .map(file => file.code ?? Buffer.from(file.source).toString()).join("\n");
  expect(code).not.toContain("halt %0  noop %1");
  expect(code).not.toContain("four-on-the-floor (");
  expect(code).not.toContain("layer-defaults {");
  expect(code).toContain("/stork.stor");
});
