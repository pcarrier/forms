import { readFileSync } from "node:fs";
import { stork } from "../wat/harness.mjs";
import { expect, test } from "vitest";
import createVM from "../wat/runtime.js";
import { compile } from "../src/ants/policy";
import { CELL, DEFAULT_COUNT, WIDTH, World, defaultLayout, defaults, limits } from "../src/ants/world";

const forage = readFileSync("public/forage.stor", "utf8");
const policy = compile(await createVM(readFileSync("wasm/storm.wasm")), stork, forage);
const always = (...words) => Array(32).fill(words);
const cell = (x, y, width = WIDTH) => Math.floor(y / CELL) * (width / CELL) + Math.floor(x / CELL);
const total = piles => piles.reduce((sum, p) => sum + p.amount, 0);
const carrying = w => w.ants.filter(ant => ant.carrying).length;

test("the default policy builds trails and delivers food reproducibly without modifying the input map", () => {
  const layout = defaultLayout();
  const a = new World(layout), b = new World(layout);
  expect(a.ants).toHaveLength(DEFAULT_COUNT);
  const initial = total(layout.food) + carrying(a);
  for (let i = 0; i < 300; i++) {
    for (const w of [a, b]) w.step(policy, defaults);
  }
  expect(a.delivered).toBeGreaterThan(50);
  expect(a.trail.some(v => v > .1)).toBe(true);
  expect(a.trail.every(v => v >= 0 && v <= 1)).toBe(true);
  expect(a.delivered + carrying(a) + total(a.layout.food)).toBe(initial);
  expect(a.tick).toBe(300);
  expect(a.ants).toEqual(b.ants);
  expect(layout).toEqual(defaultLayout());
});

test("inspecting an ant predicts its next decision even as another ant takes the last crumb", () => {
  const w = new World();
  w.ants.length = 2;
  for (const ant of w.ants) Object.assign(ant, { x: 100, y: 120, angle: 0, carrying: false });
  w.layout.food = [{ x: 110, y: 120, amount: 1 }];
  const settings = { ...defaults, curiosity: 100 };
  const mask = w.sense(1, settings);
  expect(mask).toBe(2 | 16);
  const decisions = always();
  decisions[mask] = ["forward"];
  w.step(decisions, settings);
  expect(w.layout.food).toEqual([]);
  expect(w.ants[0].carrying).toBe(true);
  expect(w.ants[1].carrying).toBe(false);
  expect(w.ants[1].x).toBeGreaterThan(100);
  expect(w.sense(0, { ...defaults, curiosity: 0 })).toBe(1);
});

test("a carrier goes around a painted wall to reach a moved nest", () => {
  const w = new World();
  w.ants.length = 1;
  const ant = w.ants[0];
  Object.assign(ant, { x: 226, y: 180, carrying: true, angle: 0 });
  for (let y = 0; y <= 290; y += 4) w.paint("wall", 240, y);
  w.paint("nest", 330, 200);
  expect(w.sense(0, defaults) & 8).toBe(8);
  let bottom = 0;
  for (let i = 0; i < 400 && !w.delivered; i++) {
    w.step(policy, defaults);
    expect(w.layout.walls[cell(ant.x, ant.y)]).toBe(0);
    bottom = Math.max(bottom, ant.y);
  }
  expect(bottom).toBeGreaterThan(290);
  expect(w.delivered).toBe(1);
  w.paint("erase", 240, 180);
  expect(w.layout.walls[cell(240, 180)]).toBe(0);
  w.paint("food", 240, 180);
  expect(w.layout.food).toContainEqual({ x: 240, y: 180, amount: 480 });
  w.paint("erase", 240, 180);
  expect(w.layout.food).toHaveLength(6);
});

test("an edit can signal in place, turn and stop while trails evaporate", () => {
  const w = new World();
  w.ants.length = 2;
  const [a, b] = w.ants;
  Object.assign(a, { x: 100, y: 100, angle: 0, carrying: false });
  Object.assign(b, { x: 114, y: 100, angle: 0, carrying: true });
  const decisions = always();
  decisions[1] = ["leave-trail", "right"];
  const settings = { ...defaults, curiosity: 0, evaporation: 0 };
  w.step(decisions, settings);
  expect(b.angle).toBeGreaterThan(0);
  expect(w.sense(0, settings)).toBe(4);
  const i = cell(b.x, b.y), scent = w.trail[i];
  w.step(always("left"), settings);
  expect(b).toMatchObject({ x: 114, y: 100, angle: 0 });
  expect(w.trail[i]).toBe(scent);
  w.step(always(), defaults);
  expect(w.trail[i]).toBeLessThan(scent);
});

test("an empty map starts with scouts and memory controls their turning", () => {
  const layout = { ...defaultLayout(), food: [] };
  const low = new World(layout), high = new World(layout);
  expect(carrying(low)).toBe(0);
  const angle = low.ants[0].angle;
  low.step(always("wander"), { ...defaults, memory: 0 });
  high.step(always("wander"), { ...defaults, memory: 100 });
  expect(Math.abs(low.ants[0].angle - angle)).toBeGreaterThan(Math.abs(high.ants[0].angle - angle));
  low.paint("wall", low.ants[0].x, low.ants[0].y);
  expect(low.ants.every(a => !low.layout.walls[cell(a.x, a.y)])).toBe(true);
});

test("resizing a running colony scales the map, ants and scent while preserving progress", () => {
  const w = new World(defaultLayout(), 1);
  const ant = w.ants[0];
  Object.assign(ant, { x: 380, y: 256, carrying: true });
  w.step(policy, defaults);
  w.paint("wall", 160, 320);
  w.trail[cell(92, 40)] = .5;
  const before = { ...ant };
  w.resize(1536, 256);
  expect(w.layout.nest).toEqual({ x: 768, y: 128 });
  expect(w.layout.food[0]).toEqual({ x: 184, y: 77, amount: 640 });
  expect(w.layout.walls[cell(320, 160, 1536)]).toBe(1);
  expect(w.trail[cell(184, 20, 1536)]).toBe(.5);
  expect(w.ants[0]).toEqual({ ...before, x: before.x * 2, y: before.y / 2 });
  expect(w.tick).toBe(1);
  expect(w.delivered).toBe(1);
  w.paint("food", 1400, 100, 25);
  expect(w.layout.food.at(-1)).toEqual({ x: 1400, y: 100, amount: 25 });
  w.resize(256, 192);
  const { walls, nest, food, width, height } = w.layout;
  expect(walls.length).toBe(width * height / CELL ** 2);
  expect(w.trail.length).toBe(walls.length);
  for (const { x, y } of [nest, ...food, ...w.ants]) expect(walls[cell(x, y, width)]).toBe(0);
});

test("carriers find a new route after resizing a walled map", () => {
  const w = new World(defaultLayout(), 1);
  const ant = w.ants[0];
  Object.assign(ant, { x: 220, y: 225, angle: 0, carrying: true });
  for (let y = 0; y <= 290; y += 4) w.paint("wall", 240, y);
  w.step(policy, defaults);
  w.resize(1536, 1024);
  for (let i = 0; i < 500 && !w.delivered; i++) w.step(policy, defaults);
  expect(w.delivered).toBe(1);
});

test("population changes retain the first ants and add only scouts", () => {
  const w = new World(defaultLayout(), 10);
  expect(w.ants).toHaveLength(10);
  const original = structuredClone(w.ants);
  w.setPopulation(limits.count[1]);
  expect(w.ants).toHaveLength(2000);
  expect(w.ants.slice(0, 10)).toEqual(original);
  expect(w.ants.slice(10).some(a => a.carrying)).toBe(false);
  w.setPopulation(limits.count[0]);
  expect(w.ants).toEqual(original.slice(0, 1));
});

test("custom settings control detection, pheromone strength, stride, turn angle and food drops", () => {
  const w = new World({ ...defaultLayout(), food: [] }, 1);
  const ant = w.ants[0];
  Object.assign(ant, { x: 100, y: 100, angle: 0, speed: 2 });
  const settings = { ...defaults, smell: 100, reach: 30, strength: 70, stride: 150, turn: 90, drop: 110 };
  w.paint("food", 190, 100, settings.drop);
  expect(w.layout.food[0].amount).toBe(110);
  w.trail[cell(130, 100)] = 1;
  expect(w.sense(0, defaults) & 6).toBe(0);
  expect(w.sense(0, settings) & 6).toBe(6);
  w.step(always("leave-trail", "right", "forward"), settings);
  expect(w.trail[cell(100, 100)]).toBeCloseTo(.7);
  expect(ant).toMatchObject({ x: 100, y: 103, angle: Math.PI / 2 });
  w.step(always("left", "forward"), { ...settings, stride: 25 });
  expect(ant).toMatchObject({ x: 100.5, y: 103, angle: 0 });
});
