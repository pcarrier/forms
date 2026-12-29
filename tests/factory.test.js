import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createController } from "../src/evaluate";
import { runtime, stork } from "../wat/harness.mjs";

const workspace = readFileSync("src/factory/workspace.stor", "utf8");
async function factory() {
  const { vm } = await runtime();
  const run = createController(vm, stork, workspace);
  const [keys, orders] = run("init");
  return { keys, orders, send: (event, data = {}) => run("handle", { event, ...data }) };
}

test("keycaps show the actual effect of each STORK word", async () => {
  const { keys } = await factory();
  expect(keys.map(([name, , before, after]) => [name, before.join(""), after.join("")])).toEqual([
    ["dup", "A", "AA"], ["swap", "AB", "BA"], ["drop", "A", ""],
    ["over", "AB", "ABA"], ["rot", "ABC", "BCA"], ["nip", "AB", "B"],
  ]);
});

test("players can ship all eight orders within their word and belt limits", async () => {
  const { orders, send } = await factory();
  const solutions = [
    "swap dup",
    "drop over",
    "swap rot",
    "nip dup rot",
    "rot drop rot over",
    "rot rot over over swap",
    "nip swap rot drop over over dup rot",
    "rot drop rot drop dup rot over over swap dup",
  ];
  expect(orders).toHaveLength(solutions.length);
  for (const [number, solution] of solutions.entries()) {
    const program = solution.split(" ");
    send("choose", { number });
    let view;
    for (const name of program) view = send("add", { name });
    const [order, [, input, goal, limit], tape, frames, shipped, solved, problem] = view;
    expect(problem, orders[number]).toBe("");
    expect(order).toBe(number);
    expect(tape).toEqual(program);
    expect(frames).toHaveLength(tape.length + 1);
    expect(frames[0]).toEqual(input);
    expect(frames.at(-1)).toEqual(goal);
    expect(tape.length).toBeLessThanOrEqual(limit);
    expect(shipped).toBe(true);
    expect(solved).toContain(number);
    expect(solved).toHaveLength(number + 1);
  }
  expect(send("next")[7]).toBe("All eight orders shipped!");
});

test("the next order skips shipped ones and wraps around", async () => {
  const { send } = await factory();
  send("import", { number: 0, program: ["swap", "dup"] });
  send("import", { number: 1, program: ["drop", "over"] });
  send("choose", { number: 7 });
  expect(send("next")[0]).toBe(2);
});

test("swapping and removing words rebuilds each frame and preserves other orders", async () => {
  const { send } = await factory();
  send("import", { number: 0, program: ["dup", "swap"] });
  const result = send("exchange", { from: 0, to: 1 });
  expect(result[3].map(stack => stack.join(""))).toEqual(["ABC", "ACB", "ACBB"]);
  expect(result[4]).toBe(true);
  send("choose", { number: 1 });
  send("add", { name: "drop" });
  expect(send("choose", { number: 0 })).toEqual(result);
  expect(send("remove", { index: 0 })[2]).toEqual(["dup"]);
  expect(send("reset")[2]).toEqual([]);
  expect(send("choose", { number: 1 })[2]).toEqual(["drop"]);
});

test("only catalog words run, and underflow or overflow leaves the last good frame", async () => {
  const { send } = await factory();
  for (const program of [["%0"], ["drop", "eval"], ["dup", "dup", "dup", "dup"]]) {
    expect(send("import", { number: 0, program })[2]).toEqual([]);
  }
  expect(send("add", { name: "halt" })[2]).toEqual([]);
  const blocked = send("import", { number: 0, program: ["drop", "rot", "dup"] });
  expect(blocked[3].map(stack => stack.join(""))).toEqual(["ABC", "AB"]);
  expect(blocked[6]).toBe("rot needs 3 crates.");
  expect(send("remove", { index: 1 })[6]).toBe("");
  const overflow = send("import", { number: 7, program: ["dup", "dup", "dup"] });
  expect(overflow[6]).toContain("six crates");
  expect(overflow[3].at(-1)).toHaveLength(6);
  expect(send("reset")[6]).toBe("");
});
