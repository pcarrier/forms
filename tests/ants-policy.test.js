import { readFileSync } from "node:fs";
import { stork } from "../wat/harness.mjs";
import { expect, test } from "vitest";
import { compile, prepare } from "../src/ants/policy";
import createVM from "../wat/runtime.js";

const forage = readFileSync("public/forage.stor", "utf8");
const wasm = readFileSync("wasm/storm.wasm");

test("the foraging program chooses actions in stack order for every sensor combination", async () => {
  const vm = await createVM(wasm);
  const policy = compile(vm, stork, forage);
  expect(policy).toHaveLength(32);
  for (const [mask, actions] of policy.entries()) {
    const steering = mask & 1 ? ["homeward", "leave-trail"] : mask & 2 ? ["toward-food"]
      : mask & 16 ? ["wander"] : ["follow-trail"];
    expect(actions).toEqual([...steering, "forward"]);
  }
});

test.each([
  ["couriers", 8, "left left left forward forward"],
  ["orbits", 20, "homeward right right right leave-trail forward forward"],
  ["lace", 16, "right leave-trail forward forward forward"],
  ["weave", 4, "right right forward forward"],
])("%s compiles all sensor combinations and chooses its own movement", async (name, mask, decision) => {
  const vm = await createVM(wasm);
  const policy = compile(vm, stork, readFileSync("public/" + name + ".stor", "utf8"));
  expect(policy).toHaveLength(32);
  expect(policy[mask]).toEqual(decision.split(" "));
});

test("edits use the other sensors and can leave ants stationary", async () => {
  const vm = await createVM(wasm);
  const policy = compile(vm, stork, "blocked? [ left ] [ trail? [ right forward ] when ] if");
  expect(policy[0]).toEqual([]);
  expect(policy[4]).toEqual(["right", "forward"]);
  expect(policy[12]).toEqual(["left"]);
});

test("stepping starts at the selected ant's first word and matches the cached decision", async () => {
  const vm = await createVM(wasm);
  const state = () => JSON.parse(vm.displayVM(0));
  const policy = compile(vm, stork, forage);
  prepare(vm, stork, forage, 1);
  const start = state();
  expect(start[1][1]).toBe("RUNNING");
  expect(start[6]).toEqual([11]);
  expect(start[7][1][0]).toBe(11);
  expect(start[7][2]).toEqual([8, "cond"]);
  for (let i = 0; i < 128 && state()[7][1]?.[1] !== "carrying?"; i++) vm.advance(0, 1);
  expect(state()[7][1]).toEqual([8, "carrying?"]);
  vm.advance(0, 1);
  expect(state()[7][1]).toEqual([3, true]);
  vm.advance(0, 1);
  expect(state()[6]).toEqual([11, [3, true]]);
  prepare(vm, stork, forage, 16);
  vm.advance(0, 4096);
  expect(state()[6]).toEqual([11, ...policy[16].map(action => [9, action])]);
});

test("faults, invalid outputs and runaway decisions reject the whole edit and allow retry", async () => {
  const scripts = [];
  const vm = await createVM(wasm, script => scripts.push(script));
  expect(() => compile(vm, stork, "carrying? [ left")).toThrow(/unclosed/);
  expect(() => compile(vm, stork, "curious? [ oops ] when forward")).toThrow(/oops/);
  expect(() => compile(vm, stork, '"x" js')).toThrow(/undefined symbol js/);
  expect(scripts).toEqual([]);
  expect(() => compile(vm, stork, "fetch")).toThrow(/undefined symbol/);
  expect(() => compile(vm, stork, "carrying?")).toThrow(/only ant actions/);
  expect(() => compile(vm, stork, '"oops"')).toThrow(/only ant actions/);
  expect(() => compile(vm, stork, "left ".repeat(17))).toThrow(/16 actions/);
  expect(() => compile(vm, stork, "🐜".repeat(1025))).toThrow(/4 KiB/);
  expect(() => compile(vm, stork, "left\0right")).toThrow(/null character/);
  expect(() => compile(vm, stork, "[ #t ] do-while")).toThrow(/instructions/);
  expect(compile(vm, stork, "forward")[0]).toEqual(["forward"]);
});
