import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime } from "../wat/harness.mjs";

const page = readFileSync("index.html", "utf8");
const readme = readFileSync("README.md", "utf8");
const decode = text => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const examples = [...page.matchAll(/<pre><code>([^<]*)<\/code>\s*<samp>([^<]*)<\/samp><\/pre>/g)]
  .map(([, program, result]) => [decode(program), decode(result)]);

test("the README links to folded topics with plain headings", () => {
  expect(page).not.toMatch(/<details\b[^>]*\bopen\b/);
  const summaries = [...page.matchAll(/<summary>(.*?)<\/summary>/gs)];
  for (const [, title] of summaries) expect(title).not.toMatch(/<a\b/);
  const topics = [...readme.matchAll(/https:\/\/formic\.id\/#([\w-]+)/g)].map(([, id]) => id);
  const headings = [...page.matchAll(/<details>\s*<summary><h2>.*?<\/h2><\/summary>\s*<p id="([^"]+)"/g)];
  expect(new Set(headings.map(([, id]) => id))).toEqual(new Set(topics));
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
  const dictionary = page.slice(page.indexOf('id="stork"'), page.indexOf('id="host"'));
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
