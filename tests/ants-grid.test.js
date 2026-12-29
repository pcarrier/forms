import assert from "node:assert/strict";
import { test } from "vitest";
import { fieldWords } from "../src/ants/fields";
import { runtime } from "../wat/harness.mjs";

const reals = values => values.map(n => "#f64 " + n).join(" ");

function run(machine, program) {
  machine.recv(program);
  machine.advance();
  const [, status, , , error, , data] = machine.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  return data.slice(1);
}

test("line-clear? samples only the interior every cell length or less", async () => {
  const machine = await runtime();
  const slots = new Float64Array(16);
  machine.vm.bindFunctions(fieldWords(slots));
  // A 5 × 3 grid starts at slot 1. Its outermost corners and center are walls.
  slots[1] = slots[15] = 1;
  slots[8] = -1;
  const line = (...points) => reals([1, 5, 3, 4, ...points]) + " line-clear?";
  const data = run(machine, [
    line(2, 2, 18, 2), line(18, 10, 2, 2), line(2, 6, 18, 6), line(10, 2, 10, 10),
    line(10, 6, 10, 6), line(10, 6, 14, 6), line(9.9, 6, 14, 6),
  ].join(" "));
  assert.deepEqual(data, [true, false, false, false, true, true, false].map(v => [3, v]));
});

test("nearest-visible skips occluded records and preserves input order on ties", async () => {
  const machine = await runtime();
  const slots = new Float64Array(50);
  machine.vm.bindFunctions(fieldWords(slots));
  slots[6] = 1;
  slots.set([10, 6, 12, 2, 18, 8, 2, 18, 3], 40);
  const query = (radius, count) => reals([0, 5, 5, 4, 2, 6, radius, 40, count, 3]) + " nearest-visible";
  const code = [query(15, 3), query(12, 3), query(15, 0), query(15, 1)].join(" ");
  assert.deepEqual(run(machine, code).map(([, n]) => Number(n)), [43, -1, -1, -1]);
  slots[6] = 0;
  assert.equal(Number(run(machine, query(15, 3)).at(-1)[1]), 40);
});

test("ray@ returns the sampled value only for visible, unblocked cells", async () => {
  const machine = await runtime();
  const slots = new Float64Array(40);
  machine.vm.bindFunctions(fieldWords(slots));
  slots[6] = 1;
  slots[20 + 6] = slots[20 + 7] = 1;
  slots[20 + 15] = .25;
  const ray = (angle, distance) => reals([0, 5, 4, 4, 2, 6, angle, distance, 20]) + " ray@";
  const code = [ray(0, 4), ray(0, 8), ray(Math.PI / 2, 8), ray(Math.PI, 4)].join(" ");
  assert.deepEqual(run(machine, code).map(([, n]) => Number(n)), [0, 0, .25, 0]);
});

async function flood(cols, rows, start, walls) {
  const machine = await runtime(), n = cols * rows;
  const slots = new Float64Array(2 * n);
  machine.vm.bindFunctions(fieldWords(slots));
  for (const index of walls) slots[index] = 1;
  assert.deepEqual(run(machine, reals([0, cols, rows, start, n]) + " flood!"), []);
  machine.vm.collect();
  return [...slots.slice(n)];
}

test("flood! gives visible waypoints to the start, bending around a wall", async () => {
  assert.deepEqual(await flood(7, 4, 8, []), Array(28).fill(8));
  const map = await flood(7, 4, 8, [3, 10, 17]);
  assert.deepEqual(map, [
    8, 8, 8, -1, 25, 25, 25,
    8, 8, 8, -1, 25, 25, 25,
    8, 8, 8, -1, 25, 25, 25,
    8, 8, 8, 23, 23, 23, 23,
  ]);
  for (const waypoint of map) {
    if (waypoint !== -1) assert.equal(map[map[waypoint]], 8);
  }
});

test("flood! cannot clip either side of a corner, wrap a row or cross a wall", async () => {
  assert.deepEqual(await flood(2, 2, 0, [1]), [0, -1, 0, 2]);
  assert.deepEqual(await flood(2, 2, 3, [1]), [2, -1, 3, 3]);
  assert.deepEqual(await flood(2, 2, 1, [0, 3]), [-1, 1, -1, -1]);
  assert.deepEqual(await flood(1, 4, 3, [1]), [-1, -1, 3, 3]);
  assert.deepEqual(await flood(3, 1, 0, [0]), [-1, -1, -1]);
});

test("resample! copies nearest cells when enlarging and pools maxima when shrinking", async () => {
  const machine = await runtime();
  const slots = new Float64Array(20);
  machine.vm.bindFunctions(fieldWords(slots));
  const input = [-1, 0, 1, 2, 0.5, 0];
  slots.set(input, 2);
  function resize(w, h) {
    assert.deepEqual(run(machine, reals([2, 3, 2, 8, w, h]) + " resample!"), []);
    assert.deepEqual([...slots.slice(2, 8)], input);
    return [...slots.slice(8, 8 + w * h)];
  }
  assert.deepEqual(resize(6, 2), [-1, -1, 0, 0, 1, 1, 2, 2, 0.5, 0.5, 0, 0]);
  assert.deepEqual(resize(2, 3), [-1, 1, 2, 0.5, 2, 0.5]);
  assert.deepEqual(resize(4, 1), [2, 0.5, 0.5, 1]);
  assert.deepEqual(resize(3, 1), [2, 0.5, 1]);
  assert.deepEqual(resize(1, 1), [2]);
});

test("invalid grid arguments fault before modifying either field", async () => {
  for (const code of [
    "flood!", reals([0, 4, 2, 8, 8]) + " flood!", reals([0, 4, 2, 0.5, 8]) + " flood!",
    reals([0, 2.5, 2, 0, 8]) + " flood!", reals([0, 65536, 65536, 0, 8]) + " flood!",
    reals([0, 4, 2, 2, 7]) + " flood!", reals([0, 4, 2, 8, 3, 3]) + " resample!",
    reals([8, 4, 2, 1, 4, 2]) + " resample!", reals([0, 4, 2, 8, 0, 2]) + " resample!",
    reals([0, 4, 2, 0, 0, 0, 1, 1]) + " line-clear?",
    reals([0, 4, 2, 1, 0, 0, "nan", 1]) + " line-clear?",
    reals([0, 4, 2, 1, 0, 0, 1e30, 1]) + " line-clear?",
    reals([0, 4, 2, 1, 0, 0, 0, 2, 9]) + " ray@",
    reals([0, 4, 2, 1, 0, 0, "nan", 2, 8]) + " ray@",
    reals([0, 4, 2, 1, 0, 0, 8, 8, 1, 1]) + " nearest-visible",
    reals([0, 4, 2, 1, 0, 0, 8, 8, 3, 3]) + " nearest-visible",
    reals([0, 4, 2, 1, 0, 0, 8, 8, 0.5, 2]) + " nearest-visible",
  ]) {
    const machine = await runtime();
    const slots = new Float64Array(16);
    machine.vm.bindFunctions(fieldWords(slots));
    slots.fill(42);
    machine.recv(code);
    machine.advance();
    assert.equal(machine.snapshot()[1][1], "FAULT", code);
    assert.deepEqual([...slots], Array(16).fill(42));
  }
});
