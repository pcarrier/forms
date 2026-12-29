import { HALT, type VM } from "../../wat/runtime.js";
import type { Compiler } from "../compiler";
import { fieldWords } from "./fields";
import { actions } from "./policy";
import {
  CELL, MAX_FOOD, MAX_PILES, brushRadius, limits, defaults, type Layout, type Settings, type Tool, type Ant, type Food,
} from "./model";

// Slots 33–255 belong to the simulation programs.
const sizes = {
  "cell-size": CELL, "ant-size": 9, "food-start": 256,
  "max-piles": MAX_PILES, "max-food": MAX_FOOD,
};
const ants = sizes["food-start"] + 3 * MAX_PILES;
const walls = ants + sizes["ant-size"] * limits.count[1];
const area = limits.width[1] * limits.height[1] / CELL ** 2;
const trail = walls + area, scratch = trail + area;
const controls = 16, controlKeys = Object.keys(defaults) as (keyof Settings)[];
const offsets = {
  "width-slot": 0, "height-slot": 1, "nest-x-slot": 2, "nest-y-slot": 3,
  "piles-slot": 4, "population-slot": 5, "tick-slot": 6, "delivered-slot": 7,
  "observed-slot": 8, "route-slot": 9, "current-slot": 32,
};
export const fields = {
  ...sizes, ...offsets, "ant-start": ants, walls, trail, scratch,
  ...Object.fromEntries(controlKeys.map((key, i) => [key + "-slot", controls + i])),
  ...Object.fromEntries(Object.entries(brushRadius).map(([key, r]) => [key + "-radius", r])),
};
const bindings = Object.entries(fields).map(([name, value]) => name + " #f64 " + value).join(" ");
const tools: Record<Tool, number> = { food: 0, wall: 1, erase: 2, nest: 3 };

// Only the shipped colony definitions reach the compiler. Policy edits
// run in a separate, bounded VM, including while stepping through an ant.
export function compileDistance(compile: Compiler, colony: string) {
  const { bytes } = compile(colony + "\nx1 y1 x2 y2 distance2 leave",
    { x1: "f64", y1: "f64", x2: "f64", y2: "f64" });
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  const run = exports.run as (out: number, capacity: number, x1: number, y1: number, x2: number, y2: number) => number;
  return run.bind(null, 0, 0);
}

function colonyWords(state: Float64Array) {
  // Only scan needs these two queries. Keep them out of the host vocabulary.
  const { "nearest-visible": nearest, "ray@": ray, ...words } = fieldWords(state);
  const current = () => state[offsets["current-slot"]];

  function blocked(x: number, y: number) {
    const width = state[offsets["width-slot"]], height = state[offsets["height-slot"]];
    return x < 0 || y < 0 || x >= width || y >= height ||
      state[walls + Math.floor(y / CELL) * (width / CELL) + Math.floor(x / CELL)] > 0;
  }

  // Take the food, scent and obstacle readings together, before any ant moves.
  function scan(smell: number, reach: number) {
    const width = state[offsets["width-slot"]], height = state[offsets["height-slot"]];
    const cols = width / CELL, rows = height / CELL, piles = state[offsets["piles-slot"]];
    const p = current();
    const x = state[p], y = state[p + 1], angle = state[p + 2];
    const food = nearest(walls, cols, rows, CELL, x, y, smell, sizes["food-start"], piles, 3);
    state[p + 6] = Math.max(0, food);

    // The strongest scent wins. On ties prefer straight ahead, then left.
    const threshold = 0.015;
    let best = threshold;
    for (const direction of [angle, angle - 0.62, angle + 0.62]) {
      const strength = ray(walls, cols, rows, CELL, x, y, direction, reach, trail);
      if (strength > best) {
        best = strength;
        state[p + 7] = direction;
      }
    }

    const aheadX = x + Math.cos(angle) * 8, aheadY = y + Math.sin(angle) * 8;
    return (food > 0 ? 2 : 0) | (best > threshold ? 4 : 0) | (blocked(aheadX, aheadY) ? 8 : 0);
  }
  return {
    ...words,
    scan,
    "blocked?": blocked,
    "try-step!"(distance: number) {
      const p = current();
      const angle = state[p + 2];
      const x = state[p] + Math.cos(angle) * distance, y = state[p + 1] + Math.sin(angle) * distance;
      if (blocked(x, y)) return false;
      state[p] = x;
      state[p + 1] = y;
      return true;
    },
    "ant@"(offset: number) { return words["at@"](current() + offset); },
    "ant!"(value: number, offset: number) { words["at!"](value, current() + offset); },
  };
}

export class World {
  readonly slots = new Float64Array(scratch + area);

  constructor(private vm: VM, source: string, distance2?: ReturnType<typeof compileDistance>) {
    this.run("{ " + bindings + " } %8\n" + source);
    // Install the compiled word above its Form definition and below the policy.
    const words = colonyWords(this.slots);
    if (!vm.bindFunctions(distance2 ? { ...words, distance2 } : words)) throw Error("Colony needs an unbound VM");
    this.run("{ } enter");
  }

  private run(command: string, ...args: number[]) {
    const { vm } = this;
    vm.recv(0, 0, args.map(value => "#f64 " + value + " ").join("") + command);
    vm.advance(0, -1);
    if (vm.status() !== HALT) throw Error(JSON.parse(vm.result(0)!)[1][1] || "Colony program failed.");
  }

  reset(layout: Layout, count: number) {
    const state = this.slots;
    state.fill(0);
    const { width, height, nest, food } = layout;
    state.set([width, height, nest.x, nest.y, food.length]);
    state.set(layout.walls, walls);
    food.forEach(({ x, y, amount }, i) => state.set([x, y, amount], sizes["food-start"] + 3 * i));
    this.settings(defaults);
    this.run("start", count);
  }

  settings(values: Settings) {
    this.slots.set(controlKeys.map(key => values[key]), controls);
  }

  // The trusted VM only sees validated action words. User code runs in
  // a separate, bounded VM without access to the field.
  policy(decisions: readonly (readonly string[])[]) {
    if (decisions.length !== 32 || decisions.some(row =>
      row.length > 16 || row.some(word => !actions.includes(word)))) throw Error("Invalid ant policy.");
    const table = decisions.map(row => "[ " + row.join(" ") + " ]").join(" ");
    this.run("leave { policy [ " + table + " ] } enter");
  }

  step() { this.run("tick"); }
  paint(tool: Tool, x: number, y: number, amount = defaults.drop) { this.run("paint", tools[tool], x, y, amount); }
  stroke(tool: "wall" | "erase", x: number, y: number, endX: number, endY: number) {
    this.run("stroke", tools[tool], x, y, endX, endY);
  }
  resize(width: number, height: number) { this.run("resize", width, height); }
  setPopulation(count: number) { this.run("populate", count); }

  sense(index: number) {
    this.run("inspect", index);
    return this.slots[offsets["observed-slot"]];
  }

  snapshot() {
    const state = this.slots;
    const [width, height, x, y, piles, count, tick, delivered] = state;
    const cells = width * height / CELL ** 2;
    const food: Food[] = Array.from({ length: piles }, (_, i) => {
      const p = sizes["food-start"] + 3 * i;
      return { x: state[p], y: state[p + 1], amount: state[p + 2] };
    });
    const colony: Ant[] = Array.from({ length: count }, (_, i) => {
      const p = ants + sizes["ant-size"] * i;
      return { x: state[p], y: state[p + 1], angle: state[p + 2], carrying: !!state[p + 3],
        speed: state[p + 4], curiosity: state[p + 5] };
    });
    return {
      layout: { width, height, nest: { x, y }, food, walls: new Uint8Array(state.subarray(walls, walls + cells)) },
      ants: colony, tick, delivered, trail: new Float32Array(state.subarray(trail, trail + cells)),
    };
  }
}
export type Snapshot = ReturnType<World["snapshot"]>;
