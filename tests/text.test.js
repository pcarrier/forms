import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { Type } from "../src/sap";

const source = name => readFileSync("src/text/" + name + ".stor", "utf8");
const library = source("library");

async function generate(program, seed = 42) {
  const vm = await runtime();
  vm.recv(`${stork}\ndef seed #u32 ${seed}\n${library}\n${program}`);
  vm.advance(10000);
  const [, status, , , error, , stack] = vm.snapshot();
  if (status[1] !== "HALT") throw Error(error[1] || "instruction limit");
  expect(stack).toEqual([Type.Vec, [Type.Str, expect.any(String)]]);
  return stack[1][1];
}

test.each(["night", "alibi", "metro", "headlines", "haiku", "rumors", "spells", "field", "postcards"])(
  "%s replays by seed and leaves exactly one string", async name => {
    const program = source(name);
    const seeds = [0, 1, 2, 42, 0xffffffff];
    const results = await Promise.all(seeds.map(seed => generate(program, seed)));
    expect(results[3]).toBe(await generate(program, 42));
    expect(new Set(results).size).toBeGreaterThan(1);
    for (const result of results) expect(result.trim()).not.toBe("");
  },
);

test("successive choices advance the generator and join with spaces and newlines", async () => {
  const program = 'def flip ( [ "heads" "tails" ] choose ) flip flip join "again" line';
  expect(await generate(program, 42)).toBe("heads tails\nagain");
});

test("changing the recursion depth adds a link to the rumor", async () => {
  const program = source("rumors");
  for (const depth of [0, 1, 5]) {
    const text = await generate(program.replace("#u32 2", "#u32 " + depth));
    expect(text.match(/’s/g) ?? []).toHaveLength(depth);
  }
});

test("choose explains empty vectors and wrong argument types", async () => {
  await expect(generate("[ ] choose")).rejects.toThrow("Give choose at least one option.");
  await expect(generate('"abc" choose')).rejects.toThrow("Give choose a vector.");
});

function choices(text) {
  return [...text.matchAll(/^→ (\d+) (.+)$/gm)].map(([, seed, label]) => [Number(seed), label]);
}

test("the night shift branches keep the same world and loop back to the first call", async () => {
  const story = source("night");
  const start = await generate(story, 42);
  expect(choices(start)).toEqual([[10042, "Ask for proof"], [20042, "Unlock the door"]]);
  const seen = new Set([42]);
  for (const seed of seen) {
    const links = choices(await generate(story, seed));
    expect(links.length).toBeGreaterThan(0);
    for (const [destination] of links) {
      expect(destination % 10000).toBe(42);
      seen.add(destination);
    }
  }
  expect(seen.size).toBe(8);
  expect(choices(await generate(story, 60042))[0][0]).toBe(42);
});

test("exactly one alibi guess reveals the solution without changing the clues", async () => {
  const program = source("alibi");
  for (const seed of [0, 1, 42, 99999]) {
    const text = await generate(program, seed);
    const clues = text.split("\n→")[0];
    const answer = await generate(program.replace("reveal #f", "reveal #t"), seed);
    const guesses = choices(text);
    expect(guesses).toHaveLength(5);
    let correct = 0;
    for (const [next, name] of guesses) {
      const result = await generate(program, next);
      expect(result.startsWith(clues)).toBe(true);
      if (result === answer) {
        expect(result).toContain(name + " did!");
        correct++;
      } else expect(result).toContain(name + " had an alibi.");
    }
    expect(correct).toBe(1);
  }
});
