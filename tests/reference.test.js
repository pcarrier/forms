import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime } from "../wat/harness.mjs";

const page = readFileSync("index.html", "utf8");
const readme = readFileSync("README.md", "utf8");
const decode = text => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const examples = [...page.matchAll(/<pre><code>([^<]*)<\/code>\s*<samp>([^<]*)<\/samp><\/pre>/g)]
  .map(([, program, result]) => [decode(program), decode(result)]);
const sections = new Map([...page.matchAll(/<summary><h2>.*?<\/h2><\/summary>\s*<p id="([^"]+)">([\s\S]*?)(?=<summary><h2>)/g)]
  .map(([, id, body]) => [id, body]));

test("the README links to folded topics with plain headings", () => {
  expect(page).not.toMatch(/<details\b[^>]*\bopen\b/);
  const summaries = [...page.matchAll(/<summary>(.*?)<\/summary>/gs)];
  for (const [, title] of summaries) expect(title).not.toMatch(/<a\b/);
  const intro = readme.split("\n## ")[0];
  const topics = [...intro.matchAll(/https:\/\/formic\.id\/#([\w-]+)/g)].map(([, id]) => id);
  expect([...sections.keys()]).toEqual(topics);
});

test("links to reference subsections resolve inside the intended topic", () => {
  const targets = [...page.matchAll(/<\w+ id="([^"]+)"/g)].map(([, id]) => id);
  expect(new Set(targets).size).toBe(targets.length);
  for (const [, id] of page.matchAll(/href="#([^"]+)"/g)) expect(targets).toContain(id);
  for (const id of ["pnpx", "link", "typed", "runtime", "worker", "words", "shaders"]) {
    expect(sections.get("compiler")).toContain(`id="${id}"`);
  }
  for (const id of ["precompiled", "async"]) {
    expect(sections.get("embedding")).toContain(`id="${id}"`);
  }
});

test.each(examples)("the reference shows the stack for %s", async (program, result) => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(program + "\n<data >stor");
  vm.advance(5000);
  const [, status, , , error, , stack] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  expect(stack.at(-1)).toEqual([9, `[ ${result} ]`]);
});

test("the reference covers every STORK binding and lists the correct opcodes", async () => {
  const vm = await runtime();
  vm.bootstrap();
  const [, ...bindings] = vm.snapshot()[5][1];
  const dictionary = sections.get("stork");
  const words = new Set([...dictionary.matchAll(/<code>(.*?)<\/code>/g)].map(([, word]) => decode(word)));
  const opcodes = new Map();
  for (let i = 0; i < bindings.length; i += 2) {
    const [, name] = bindings[i];
    expect(words.has(name), name).toBe(true);
    const [kind, tag, body] = bindings[i + 1];
    if (kind === 0 && tag === "6" && body[0] === 19) opcodes.set(name, Number(body[1]));
  }

  const entries = dictionary.matchAll(/<code>([^<]+)<\/code> (?:\(<code>)?%(\d+)/g);
  expect(new Map([...entries].map(([, word, id]) => [decode(word), Number(id)]))).toEqual(opcodes);
  for (const doc of [page, readme]) {
    expect(doc).toContain(`${bindings.length / 2} bindings`);
    expect(doc).toContain(`${opcodes.size} fixed opcodes`);
  }
});
