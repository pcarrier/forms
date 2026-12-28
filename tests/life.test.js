import { readFileSync } from "node:fs";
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

test("Life links to the original sources and the JavaScript it runs", () => {
  const html = files.get("life.html").source;
  const section = html.match(/<section class="sources"[^>]*>(.*?)<\/section>/s)[1];
  const links = [...section.matchAll(/href="\/([^"]+)"/g)].map((match) => match[1]);

  expect(links).toEqual(expect.arrayContaining([
    "stork.stor", "life.stor", "sources/life.html",
    "sources/wat/storm.wat", "sources/wat/canvas.wat", "sources/wat/runtime.js",
    "life.js", "worker.js",
  ]));
  expect(links.some((path) => path.endsWith(".nim"))).toBe(false);
  expect([...html.matchAll(/<script src="([^"]+)" type="application\/x-stor"/g)]
    .map((match) => match[1])).toEqual(["/life.stor"]);
  expect(html).toContain('src="/life.js"');
  expect(files.get("life.js").imports).toEqual([]);
  expect(links.some((path) => path.endsWith(".wasm"))).toBe(false);
  for (const path of links) {
    if (path.endsWith(".stor")) {
      expect(readFileSync(`public/${path}`, "utf8")).not.toBe("");
    } else if (path.startsWith("sources/")) {
      const original = readFileSync(path.slice("sources/".length));
      expect(Buffer.from(files.get(path).source)).toEqual(original);
    } else {
      expect(files.has(path), path).toBe(true);
    }
  }
});
