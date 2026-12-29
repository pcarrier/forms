import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime } from "../wat/harness.mjs";

const page = readFileSync("index.html", "utf8");
const decode = text => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const examples = [...page.matchAll(/<pre><code>(.*?)<\/code>\s*<samp>(.*?)<\/samp><\/pre>/gs)]
  .map(([, program, result]) => [decode(program), decode(result)]);

test.each(examples)("the reference shows the stack for %s", async (program, result) => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(program + "\n<data >stor");
  vm.advance(5000);
  const [, status, , , error, , stack] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  expect(stack.at(-1)).toEqual([9, `[ ${result} ]`]);
});

test("the dictionary covers every binding in the loaded STORK map", async () => {
  const vm = await runtime();
  vm.bootstrap();
  const [, ...bindings] = vm.snapshot()[5][1];
  const dictionary = page.slice(page.indexOf('id="stork"'), page.indexOf("</main>"));
  const words = new Set([...dictionary.matchAll(/<code>(.*?)<\/code>/g)].map(([, word]) => decode(word)));
  for (let i = 0; i < bindings.length; i += 2) {
    const [, name] = bindings[i];
    expect(words.has(name), name).toBe(true);
  }
});
