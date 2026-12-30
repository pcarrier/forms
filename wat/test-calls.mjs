import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stork } from "./harness.mjs";
import { loadVM, HALT, RUNNING, YIELDED } from "./runtime.js";

const bytes = readFileSync(new URL("../wasm/storm.wasm", import.meta.url));

async function start(source) {
  const { vm, write, readForm, bindHandlers } = await loadVM(bytes);
  vm.recv(0, 0, ...write(stork));
  vm.advance(0, -1);
  assert.ok(bindHandlers(["pause"], [0], () => -1));
  vm.recv(0, 0, ...write(source));
  vm.advance(0, -1);
  return {
    vm,
    invoke: (word, steps = 1000, defer) => vm.invoke(vm.bytes(8, ...write(word)), vm.empty(11), steps, defer),
    stack: () => JSON.parse(readForm(vm.result(0)))[2],
  };
}

test("startup resumes with one host value or no value", async () => {
  const { vm, stack } = await start("#f64 2 pause * pause + pause");
  assert.equal(vm.status(), YIELDED);
  vm.resumeProgram(vm.double(3), 2);
  assert.equal(vm.status(), RUNNING);
  vm.advance(0, -1);
  assert.equal(vm.status(), YIELDED);
  vm.resumeProgram(vm.double(4), -1);
  assert.equal(vm.status(), YIELDED);
  vm.resumeProgram(0, -1);
  assert.equal(vm.status(), HALT);
  assert.deepEqual(stack(), [11, [48, "10.0"]]);
});

test("successive yields share the named call's step budget", async () => {
  const { vm, invoke, stack } = await start("def work ( pause pause pause )");
  // Each lookup and its resolved instruction count as two steps together.
  invoke("work", 6);
  assert.equal(vm.status(), YIELDED);
  vm.resumeCall(vm.double(10));
  assert.equal(vm.status(), YIELDED);
  vm.resumeCall(0);
  assert.equal(vm.status(), RUNNING);
  assert.deepEqual(stack(), [11, [48, "10.0"]]);

  invoke("work", 8);
  vm.resumeCall(0);
  vm.resumeCall(0);
  assert.equal(vm.status(), YIELDED);
  const result = vm.resumeCall(vm.double(42));
  assert.equal(vm.status(), HALT);
  assert.equal(vm.real(vm.item(result, 0)), 42);
});

test("deferred calls keep the checkpoint across slices, host yields and collection", async () => {
  const { vm, invoke } = await start("def work ( pause #f64 3 + )");
  const startStep = vm.steps();
  assert.equal(invoke("work", 0, true), 0);
  assert.equal(vm.steps(), startStep);
  vm.resumeProgram(0, 3);
  assert.equal(vm.status(), RUNNING);
  vm.collect();
  vm.resumeProgram(0, 1);
  assert.equal(vm.status(), YIELDED);
  vm.resumeProgram(vm.double(2), 0);
  assert.equal(vm.status(), RUNNING);
  assert.equal(vm.steps() - startStep, 4n);
  const stack = vm.resumeProgram(0, 3);
  assert.equal(vm.status(), HALT);
  assert.equal(vm.real(vm.item(stack, 0)), 5);
  vm.commitCall();
});

test("eval and if cannot call the host beyond a named call's slice", async () => {
  for (const [body, beforeHost] of [
    ["%19 %128 %2", 4],
    ["#t %19 %128 #f %39", 6],
    ["%19 %128 %19 %2 %2", 6],
  ]) {
    const { vm, invoke } = await start(`def work ( ${body} )`);
    const startStep = vm.steps();
    invoke("work", 0, true);
    vm.resumeProgram(0, beforeHost);
    assert.equal(vm.status(), RUNNING, body);
    assert.equal(vm.steps() - startStep, BigInt(beforeHost), body);
    vm.resumeProgram(0, 1);
    assert.equal(vm.status(), YIELDED, body);
    vm.resumeProgram(0, 0);
    assert.equal(vm.status(), HALT, body);
  }
});

test("a deferred call can roll back its edits after a partial advance", async () => {
  const { vm, invoke } = await start("def x #f64 1 def edit ( def x #f64 2 pause #t missing )");
  invoke("edit", 0, true);
  vm.resumeProgram(0, 1000);
  assert.equal(vm.status(), YIELDED);
  vm.resumeProgram(0, 1);
  assert.equal(vm.status(), RUNNING);
  vm.cancelCall();
  assert.equal(vm.real(vm.item(invoke("x"), 0)), 1);
});

test("cancelling a suspended scope restores definitions across inspection and GC", async () => {
  const { vm, invoke } = await start(`
    def x #f64 1
    def edit ( locally [ def x #f64 2 pause ] )
  `);
  invoke("edit");
  assert.equal(vm.status(), YIELDED);
  vm.displayVM(0);
  vm.collect();
  vm.cancelCall();
  assert.equal(vm.status(), HALT);
  assert.throws(() => vm.resumeCall(0), WebAssembly.RuntimeError);
  assert.equal(vm.real(vm.item(invoke("x"), 0)), 1);
});

test("a halted call can be rolled back across GC until its result is accepted", async () => {
  const { vm, invoke } = await start("def x #f64 1 def edit ( def x #f64 2 x )");
  invoke("edit");
  assert.equal(vm.status(), HALT);
  vm.collect();
  assert.throws(() => vm.resumeCall(0), WebAssembly.RuntimeError);
  vm.cancelCall();
  assert.equal(vm.real(vm.item(invoke("x"), 0)), 1);
  vm.commitCall();

  assert.equal(vm.real(vm.item(invoke("edit"), 0)), 2);
  vm.commitCall();
  vm.cancelCall();
  assert.equal(vm.real(vm.item(invoke("x"), 0)), 2);
});
