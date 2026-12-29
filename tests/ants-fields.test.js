import assert from "node:assert/strict";
import { test } from "vitest";
import { fieldWords } from "../src/ants/fields";
import { runtime } from "../wat/harness.mjs";
import { HALT, FAULT, RUNNING } from "../wat/runtime.js";

function run(machine, source) {
  machine.recv(source);
  machine.advance();
  assert.equal(machine.vm.status(), HALT, machine.snapshot()[4][1]);
}

test("fields are opt-in, mutually exclusive with other bindings and reset on init", async () => {
  const machine = await runtime();
  const { vm } = machine;
  const words = fieldWords(new Float64Array(4));
  for (const enable of [vm.enableCanvas, vm.enableFetch]) {
    vm.init();
    enable();
    assert.equal(vm.bindFunctions(words), false);
    machine.recv("at@");
    machine.advance();
    assert.equal(machine.snapshot()[4][1], "undefined symbol at@");
  }
  vm.init();
  assert.equal(vm.bindFunctions(words), true);
  vm.enableFetch();
  vm.enableCanvas();
  assert.equal(vm.bindFunctions(words), false);
  for (const name of ["canvas-size", "fetch"]) {
    machine.recv(name);
    machine.advance();
    assert.equal(machine.snapshot()[4][1], "undefined symbol " + name);
    machine.deFault();
  }
  machine.recv("'hello %13");
  machine.advance();
  assert.equal(machine.snapshot()[4][1], "invalid op %13");
  assert.deepEqual(machine.scripts, []);
  vm.init();
  machine.recv("#f64 0 %129");
  machine.advance();
  assert.equal(vm.status(), FAULT);
});

test("enabling fields preserves loaded code and data, and fields survive heap growth and GC", async () => {
  const machine = await runtime();
  const { vm } = machine;
  machine.bootstrap();
  run(machine, "#f64 1.5");
  machine.recv("dup #f64 199999 at! #f64 0 at@ +");
  const slots = new Float64Array(200000);
  vm.bindFunctions(fieldWords(slots));
  slots[0] = 8;
  machine.advance(1);
  assert.equal(vm.status(), RUNNING);
  vm.collect();
  machine.advance();
  assert.deepEqual(machine.snapshot()[6], [11, [48, "9.5"]]);
  run(machine, '"' + "a".repeat(1024 * 1024) + '" drop');
  vm.collect();
  run(machine, "#f64 0 #f64 200000 #f64 2 scale!");
  assert.equal(slots[0], 16);
  assert.equal(slots.at(-1), 3);
  assert.deepEqual(machine.snapshot()[6], [11, [48, "9.5"]]);
});

test("field math consumes and returns f64 values in stack order", async () => {
  const machine = await runtime();
  machine.vm.bindFunctions(fieldWords(new Float64Array(1)));
  run(machine, `
    #f64 0.75 sin #f64 -0.5 cos #f64 16 sqrt #f64 -1.2 floor #f64 -1.2 ceil
    #f64 1 #f64 -2 atan2 #f64 9 #f64 2 min #f64 9 #f64 2 max
  `);
  const stack = machine.snapshot()[6].slice(1);
  assert.ok(stack.every(([kind]) => kind === 48));
  assert.deepEqual(stack.map(([, value]) => Number(value)), [
    Math.sin(.75), Math.cos(-.5), 4, -2, -1, Math.atan2(1, -2), 2, 9,
  ]);
});

test("bulk writes honor subranges, zero lengths and overlapping sources", async () => {
  const machine = await runtime();
  const { vm } = machine;
  const slots = new Float64Array([1, 2, 3, 4, 5, 6]);
  vm.bindFunctions(fieldWords(slots));
  run(machine, "#f64 0 #f64 1 #f64 5 copy!");
  assert.deepEqual([...slots], [1, 1, 2, 3, 4, 5]);
  run(machine, "#f64 0 #f64 1 #f64 5 mask!");
  assert.deepEqual([...slots], [1, 0, 0, 0, 0, 0]);
  slots.fill(.5, 2, 5);
  run(machine, "#f64 3 #f64 2 #f64 -2 scale!");
  assert.deepEqual([...slots], [1, 0, .5, -1, -1, 0]);
  run(machine, "#f64 3 #f64 0 #f64 3 mask! #f64 6 #f64 0 #f64 1 scale!");
  assert.deepEqual([...slots], [0, 0, .5, -1, -1, 0]);
});

test("invalid addresses, sizes and operand types fault before any write", async () => {
  const machine = await runtime();
  for (const source of [
    "#f64 -1 at@", "#f64 4 at@", "#f64 nan at@", "#f64 inf at@", "#f64 0.5 at@",
    "#f64 2 #f64 4294967296 at!", "#f64 2 #f64 -inf at!", "#f32 1 #f64 0 at!",
    "#f64 0 at!", "#u8 0 at@", "#f32 1 sin", "#f64 1 #u8 1 atan2",
    "#f64 2 #f64 3 #f64 2 scale!", "#f64 0 #f64 0.25 #f64 1 scale!",
    "#f64 0 #f64 nan #f64 1 scale!", "#f64 0 #f64 4 #t scale!",
    "#f64 0 #f64 3 #f64 2 copy!", "#f64 1 #f64 0 #f64 4 copy!",
    "#f64 1 #f64 0 #f64 -1 mask!", "#f64 0 #f64 1 #f64 4 mask!",
  ]) {
    machine.vm.init();
    const slots = new Float64Array([1, 2, 3, 4]);
    machine.vm.bindFunctions(fieldWords(slots));
    machine.recv(source);
    machine.advance();
    assert.equal(machine.vm.status(), FAULT, source);
    assert.deepEqual([...slots], [1, 2, 3, 4], source);
  }
});
