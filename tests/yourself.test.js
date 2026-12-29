import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";

const example = name => readFileSync(`src/yourself/${name}.stor`, "utf8").trim();

// Each generation starts with just STORK and the previous program's output.
async function step(source) {
  const vm = await runtime();
  vm.recv(stork + "\n" + source);
  vm.advance(50000);
  const [, status, , , error, , stack, stream] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  expect(stream).toEqual([11]);
  expect(stack).toEqual([11, [9, expect.any(String)]]);
  return stack[1][1];
}

test("the quine reproduces its exact source", async () => {
  const program = example("quine");
  expect(await step(program)).toBe(program);
});

test("Tick tock alternates, or takes three generations with a third word", async () => {
  const tick = example("clock");
  const tock = await step(tick);
  expect(tock).toBe(tick.replace("tick tock", "tock tick"));
  expect(await step(tock)).toBe(tick);
  const three = tick.replace("tick tock", "one two three");
  expect(await step(await step(await step(three)))).toBe(three);
});

test("Fibonacci carries both numbers in the next program", async () => {
  let program = example("fibonacci");
  let a = 0, b = 1;
  for (let i = 0; i < 12; i++) {
    program = await step(program);
    [a, b] = [b, a + b];
    expect(program.split("\n")[0]).toBe(`[ #u64 ${a} #u64 ${b} ]`);
  }
});

test("Stutter adds an executable dup drop pair each time", async () => {
  let program = example("stutter");
  for (let i = 0; i < 5; i++) {
    const next = await step(program);
    expect(next).toBe(program.replace("[ ", "[ dup drop "));
    program = next;
  }
});

test("Algae applies both growth rules in parallel", async () => {
  let program = example("algae");
  for (const cells of ["A B", "A B A", "A B A A B", "A B A A B A B A"]) {
    program = await step(program);
    expect(program.split("\n")[0]).toBe(`[ ${cells} ]`);
  }
});

test("Countdown turns into a new quine at liftoff", async () => {
  let program = example("countdown");
  for (const n of [2, 1, 0]) {
    program = await step(program);
    expect(program.split("\n")[0]).toBe(`#u8 ${n}`);
  }
  const launch = await step(program);
  expect(launch).toMatch(/^\[ 'Liftoff!/);
  expect(await step(launch)).toBe(launch);
});
