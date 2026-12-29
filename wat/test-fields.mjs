import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./harness.mjs";

function run(machine, source) {
  machine.recv(source);
  machine.advance();
  assert.equal(machine.vm.status(), 2, machine.snapshot()[4][1]);
}

test("fields are opt-in, mutually exclusive with other bindings and reset on init", async () => {
  const machine = await runtime();
  const { vm } = machine;
  for (const n of [0, -1, 1.5, 2 ** 25 + 1, 2 ** 32 + 1, Infinity, NaN]) {
    assert.throws(() => vm.enableFields(n), RangeError);
  }
  assert.equal(vm.fields().length, 0);
  for (const enable of [vm.enableCanvas, vm.enableFetch]) {
    vm.init();
    enable();
    vm.enableFields(4);
    assert.equal(vm.fields().length, 0);
    machine.recv("at@");
    machine.advance();
    assert.equal(machine.snapshot()[4][1], "undefined symbol at@");
  }
  vm.init();
  vm.enableFields(4);
  vm.enableFetch();
  vm.enableCanvas();
  vm.enableFields(8);
  assert.equal(vm.fields().length, 4);
  for (const name of ["canvas-size", "fetch"]) {
    machine.recv(name);
    machine.advance();
    assert.equal(machine.snapshot()[4][1], "undefined symbol " + name);
    machine.deFault();
  }
  machine.recv("'hello %13");
  machine.advance();
  assert.equal(machine.snapshot()[4][1], "JavaScript disabled");
  assert.deepEqual(machine.scripts, []);
  vm.init();
  assert.equal(vm.fields().length, 0);
  machine.recv("#f64 0 %129");
  machine.advance();
  assert.equal(vm.status(), 1);
});

test("enabling fields preserves loaded code and data, and fields survive heap growth and GC", async () => {
  const machine = await runtime();
  const { vm } = machine;
  machine.bootstrap();
  run(machine, "#f64 1.5");
  machine.recv("dup #f64 199999 at! #f64 0 at@ +");
  vm.enableFields(200000);
  assert.equal(vm.fields().length, 200000);
  assert.ok(vm.fields().every(x => x === 0));
  vm.fields()[0] = 8;
  machine.advance(1);
  assert.equal(vm.status(), 0);
  vm.collect();
  machine.advance();
  assert.deepEqual(machine.snapshot()[6], [11, [48, "9.5"]]);
  run(machine, '"' + "a".repeat(1024 * 1024) + '" drop');
  vm.collect();
  run(machine, "#f64 0 #f64 200000 #f64 2 scale!");
  assert.equal(vm.fields()[0], 16);
  assert.equal(vm.fields().at(-1), 3);
  assert.deepEqual(machine.snapshot()[6], [11, [48, "9.5"]]);
});

test("field math consumes and returns f64 values in stack order", async () => {
  const machine = await runtime();
  machine.vm.enableFields(1);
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
  vm.enableFields(6);
  vm.fields().set([1, 2, 3, 4, 5, 6]);
  run(machine, "#f64 0 #f64 1 #f64 5 copy!");
  assert.deepEqual([...vm.fields()], [1, 1, 2, 3, 4, 5]);
  run(machine, "#f64 0 #f64 1 #f64 5 mask!");
  assert.deepEqual([...vm.fields()], [1, 0, 0, 0, 0, 0]);
  run(machine, "#f64 2 #f64 3 #f64 0.5 fill! #f64 3 #f64 2 #f64 -2 scale!");
  assert.deepEqual([...vm.fields()], [1, 0, .5, -1, -1, 0]);
  run(machine, "#f64 3 #f64 0 #f64 3 mask! #f64 6 #f64 0 #f64 1 fill!");
  assert.deepEqual([...vm.fields()], [0, 0, .5, -1, -1, 0]);
});

test("invalid addresses, sizes and operand types fault before any write", async () => {
  const machine = await runtime();
  for (const source of [
    "#f64 -1 at@", "#f64 4 at@", "#f64 nan at@", "#f64 inf at@", "#f64 0.5 at@",
    "#f64 2 #f64 4294967296 at!", "#f64 2 #f64 -inf at!", "#f32 1 #f64 0 at!",
    "#f64 0 at!", "#u8 0 at@", "#f32 1 sin", "#f64 1 #u8 1 atan2",
    "#f64 2 #f64 3 #f64 2 scale!", "#f64 0 #f64 0.25 #f64 1 fill!",
    "#f64 0 #f64 nan #f64 1 scale!", "#f64 0 #f64 4 #t fill!",
    "#f64 0 #f64 3 #f64 2 copy!", "#f64 1 #f64 0 #f64 4 copy!",
    "#f64 1 #f64 0 #f64 -1 mask!", "#f64 0 #f64 1 #f64 4 mask!",
  ]) {
    machine.vm.init();
    machine.vm.enableFields(4);
    machine.vm.fields().set([1, 2, 3, 4]);
    machine.recv(source);
    machine.advance();
    assert.equal(machine.vm.status(), 1, source);
    assert.deepEqual([...machine.vm.fields()], [1, 2, 3, 4], source);
  }
});
