import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { stork } from "../wat/harness.mjs";
import createVM from "../wat/runtime.js";
import { createCompiler } from "../compiler/index.mjs";
import { CELL, DEFAULT_COUNT, WIDTH, defaultLayout, defaults, limits } from "../src/ants/model";
import { compile } from "../src/ants/policy";
import { World, compileDistance, fields } from "../src/ants/world";

const wasm = readFileSync("wasm/storm.wasm");
const read = name => readFileSync("public/" + name + ".stor", "utf8");
const source = [stork, read("colony"), read("terrain")].join("\n");
const forage = compile(await createVM(wasm), stork, read("forage"));
const always = (...words) => Array(32).fill(words);
const cell = (x, y, width = WIDTH) => Math.floor(y / CELL) * (width / CELL) + Math.floor(x / CELL);
const total = piles => piles.reduce((sum, p) => sum + p.amount, 0);
const carrying = state => state.ants.filter(ant => ant.carrying).length;

async function colony(count = 1, layout = defaultLayout()) {
  const vm = await createVM(wasm);
  const w = new World(vm, source);
  w.reset(layout, count);
  w.policy(forage);
  function place(index, x, y, loaded = false) {
    w.slots.set([x, y, 0, Number(loaded), 2], fields["ant-start"] + fields["ant-size"] * index);
  }
  function scent(x, y, strength) {
    const state = w.slots;
    state[fields.trail + cell(x, y, state[fields["width-slot"]])] = strength;
  }
  return { w, place, scent };
}

function advance(w, ticks = 1) {
  for (let i = 0; i < ticks; i++) w.step();
  return w.snapshot();
}

test("compiled distances preserve every field bit through movement and map edits", async () => {
  const distance2 = compileDistance(createCompiler(readFileSync("wasm/compiler.wasm")), read("colony"));
  expect(distance2.length).toBe(4); // bindFunctions reads the arity from the bound Wasm export.
  expect(distance2(1, 2, 4, 6)).toBe(25);
  let calls = 0;
  const compiled = new World(await createVM(wasm), source, (x, y, a, b) => {
    calls++;
    return distance2(x, y, a, b);
  });
  const interpreted = new World(await createVM(wasm), source);
  function compare(update) {
    calls = 0;
    update(compiled);
    update(interpreted);
    expect(calls).toBeGreaterThan(0);
    expect(Buffer.from(compiled.slots.buffer).equals(Buffer.from(interpreted.slots.buffer))).toBe(true);
  }
  for (const world of [compiled, interpreted]) {
    world.reset(defaultLayout(), 48);
    world.policy(forage);
  }
  compare(world => advance(world, 20));
  compare(world => world.stroke("wall", 250, 90, 321, 295));
  compare(world => world.paint("food", 110, 150));
  compare(world => world.stroke("erase", 315, 225, 260, 145));
  compare(world => world.resize(512, 640));
  compare(world => advance(world, 30));
});

test("the default policy reproduces deliveries and trails after reset", { timeout: 15000 }, async () => {
  const layout = defaultLayout();
  const { w } = await colony(DEFAULT_COUNT, layout);
  const start = w.snapshot();
  expect(start.ants).toHaveLength(DEFAULT_COUNT);
  const a = advance(w, 150);
  expect(a.delivered).toBeGreaterThan(50);
  expect(a.trail.some(v => v > .1)).toBe(true);
  expect(a.trail.every(v => v >= 0 && v <= 1)).toBe(true);
  expect(a.delivered + carrying(a) + total(a.layout.food)).toBe(total(layout.food) + carrying(start));
  expect(a.tick).toBe(150);
  w.reset(layout, DEFAULT_COUNT);
  const replay = advance(w, 150);
  expect(replay.ants).toEqual(a.ants);
  expect(replay.delivered).toBe(a.delivered);
  expect(replay.trail).toEqual(a.trail);
  expect(layout).toEqual(defaultLayout());
});

test("invalid decisions leave the last valid action table in place", async () => {
  const { w, place } = await colony();
  place(0, 100, 100);
  w.policy(always("forward"));
  expect(() => w.policy(always().slice(1))).toThrow(/Invalid ant policy/);
  expect(() => w.policy(always(...Array(17).fill("left")))).toThrow(/Invalid ant policy/);
  expect(() => w.policy(always("unknown"))).toThrow(/Invalid ant policy/);
  expect(advance(w).ants[0]).toMatchObject({ x: 102, y: 100 });
});

test("inspecting an ant predicts its next decision even as another ant takes the last crumb", async () => {
  const { w, place } = await colony(2, { ...defaultLayout(), food: [{ x: 110, y: 120, amount: 1 }] });
  place(0, 100, 120);
  place(1, 100, 120);
  w.settings({ ...defaults, curiosity: 100 });
  const mask = w.sense(1);
  expect(mask).toBe(2 | 16);
  const decisions = always();
  decisions[mask] = ["forward"];
  w.policy(decisions);
  const { layout, ants } = advance(w);
  expect(layout.food).toEqual([]);
  expect(ants[0].carrying).toBe(true);
  expect(ants[1].carrying).toBe(false);
  expect(ants[1].x).toBeGreaterThan(100);
  w.settings({ ...defaults, curiosity: 0 });
  expect(w.sense(0)).toBe(1);
});

test("a carrier goes around a painted wall to reach a moved nest", async () => {
  const { w, place } = await colony();
  place(0, 226, 180, true);
  for (let y = 0; y <= 290; y += 4) w.paint("wall", 240, y);
  w.paint("nest", 330, 200);
  expect(w.sense(0) & 8).toBe(8);
  let bottom = 0, state = w.snapshot();
  while (state.tick < 400 && !state.delivered) {
    state = advance(w);
    const { x, y } = state.ants[0];
    expect(state.layout.walls[cell(x, y)]).toBe(0);
    bottom = Math.max(bottom, y);
  }
  expect(bottom).toBeGreaterThan(290);
  expect(state.delivered).toBe(1);
  w.paint("erase", 240, 180);
  expect(w.snapshot().layout.walls[cell(240, 180)]).toBe(0);
  w.paint("food", 240, 180);
  expect(w.snapshot().layout.food).toContainEqual({ x: 240, y: 180, amount: 480 });
  w.paint("erase", 240, 180);
  expect(w.snapshot().layout.food).toHaveLength(6);
});

test("Forage takes a diagonal shortcut toward the open end of a curved wall", async () => {
  const { w, place } = await colony(1, { ...defaultLayout(), food: [] });
  place(0, 70, 230, true);
  w.paint("nest", 450, 240);
  for (let i = 0; i <= 60; i++) {
    const theta = Math.PI * (i / 60 - .5);
    w.paint("wall", 300 + 85 * Math.cos(theta), 256 + 112 * Math.sin(theta));
  }
  // With axis-aligned steering the ant marched horizontally until it reached the wall.
  const { x, y } = advance(w, 60).ants[0];
  expect(x).toBeGreaterThan(135);
  expect(y).toBeLessThan(205);
  expect(advance(w, 340).delivered).toBe(1);
});

test("a single drag draws a continuous wall, moves trapped ants and erases the same line", async () => {
  const { w, place } = await colony();
  place(0, 120, 110);
  w.stroke("wall", 20, 60, 220, 160);
  const { layout, ants: [ant] } = w.snapshot();
  for (let x = 20; x <= 220; x++) expect(layout.walls[cell(x, 50 + x / 2)]).toBe(1);
  expect(layout.walls[cell(ant.x, ant.y)]).toBe(0);
  w.paint("food", 140, 120);
  expect(w.snapshot().layout.food).toHaveLength(layout.food.length + 1);
  w.stroke("erase", 220, 160, 20, 60);
  const erased = w.snapshot().layout;
  expect(erased.walls.some(Boolean)).toBe(false);
  expect(erased.food).toEqual(layout.food);
});

test("an edit can signal in place, turn and stop while trails evaporate", async () => {
  const { w, place } = await colony(2);
  place(0, 100, 100);
  place(1, 114, 100, true);
  const decisions = always();
  decisions[1] = ["leave-trail", "right"];
  w.settings({ ...defaults, curiosity: 0, evaporation: 0 });
  w.policy(decisions);
  const first = advance(w);
  expect(first.ants[1].angle).toBeGreaterThan(0);
  expect(w.sense(0)).toBe(4);
  const i = cell(114, 100);
  w.policy(always("left"));
  const next = advance(w);
  expect(next.ants[1]).toMatchObject({ x: 114, y: 100, angle: 0 });
  expect(next.trail[i]).toBe(first.trail[i]);
  w.policy(always());
  w.settings(defaults);
  expect(advance(w).trail[i]).toBeLessThan(first.trail[i]);
});

test("an empty map starts with scouts and memory controls their turning", async () => {
  const layout = { ...defaultLayout(), food: [] };
  const { w } = await colony(DEFAULT_COUNT, layout);
  const start = w.snapshot();
  expect(carrying(start)).toBe(0);
  const angle = start.ants[0].angle;
  w.policy(always("wander"));
  w.settings({ ...defaults, memory: 0 });
  const low = advance(w).ants[0];
  w.reset(layout, DEFAULT_COUNT);
  w.settings({ ...defaults, memory: 100 });
  const high = advance(w).ants[0];
  expect(Math.abs(low.angle - angle)).toBeGreaterThan(Math.abs(high.angle - angle));
  w.paint("wall", high.x, high.y);
  const { ants, layout: { walls } } = w.snapshot();
  expect(ants.every(a => !walls[cell(a.x, a.y)])).toBe(true);
});

test("resizing a running colony scales the map, ants and scent while preserving progress", async () => {
  const { w, place, scent } = await colony();
  place(0, 380, 256, true);
  const before = advance(w).ants[0];
  w.paint("wall", 160, 320);
  scent(92, 40, .5);
  w.resize(1536, 256);
  const large = w.snapshot();
  expect(large.layout.nest).toEqual({ x: 768, y: 128 });
  expect(large.layout.food[0]).toEqual({ x: 184, y: 77, amount: 640 });
  expect(large.layout.walls[cell(320, 160, 1536)]).toBe(1);
  expect(large.trail[cell(184, 20, 1536)]).toBe(.5);
  expect(large.ants[0]).toEqual({ ...before, x: before.x * 2, y: before.y / 2 });
  expect(large.tick).toBe(1);
  expect(large.delivered).toBe(1);
  w.paint("food", 1400, 100, 25);
  expect(w.snapshot().layout.food.at(-1)).toEqual({ x: 1400, y: 100, amount: 25 });
  w.resize(256, 192);
  const { layout: { walls, nest, food, width, height }, trail, ants } = w.snapshot();
  expect(walls.length).toBe(width * height / CELL ** 2);
  expect(trail.length).toBe(walls.length);
  for (const { x, y } of [nest, ...food, ...ants]) expect(walls[cell(x, y, width)]).toBe(0);
});

test("carriers find a new route after resizing a walled map", async () => {
  const { w, place } = await colony(1, { ...defaultLayout(), food: [] });
  place(0, 220, 225, true);
  for (let y = 0; y <= 290; y += 4) w.paint("wall", 240, y);
  w.step();
  w.resize(1536, 1024);
  expect(advance(w, 500).delivered).toBe(1);
});

test("population changes retain the first ants and add only scouts", async () => {
  const { w } = await colony(10);
  const original = w.snapshot().ants;
  expect(original).toHaveLength(10);
  w.setPopulation(limits.count[1]);
  const expanded = w.snapshot().ants;
  expect(expanded).toHaveLength(2000);
  expect(expanded.slice(0, 10)).toEqual(original);
  expect(expanded.slice(10).some(a => a.carrying)).toBe(false);
  w.setPopulation(limits.count[0]);
  expect(w.snapshot().ants).toEqual(original.slice(0, 1));
});

test("custom settings control detection, pheromone strength, stride, turn angle and food drops", async () => {
  const { w, place, scent } = await colony(1, { ...defaultLayout(), food: [] });
  place(0, 100, 100);
  const settings = { ...defaults, smell: 100, reach: 30, strength: 70, stride: 150, turn: 90, drop: 110 };
  w.paint("food", 190, 100, settings.drop);
  expect(w.snapshot().layout.food[0].amount).toBe(110);
  scent(130, 100, 1);
  expect(w.sense(0) & 6).toBe(0);
  w.settings(settings);
  expect(w.sense(0) & 6).toBe(6);
  w.policy(always("leave-trail", "right", "forward"));
  const next = advance(w);
  expect(next.trail[cell(100, 100)]).toBeCloseTo(.7);
  expect(next.ants[0]).toMatchObject({ x: 100, y: 103, angle: Math.PI / 2 });
  w.policy(always("left", "forward"));
  w.settings({ ...settings, stride: 25 });
  expect(advance(w).ants[0]).toMatchObject({ x: 100.5, y: 103, angle: 0 });
});
