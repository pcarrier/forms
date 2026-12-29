import type { VM } from "../../wat/runtime.js";
import { actions } from "./policy";
import {
  CELL, MAX_FOOD, MAX_PILES, brushRadius, limits, defaults, type Layout, type Settings, type Tool, type Ant, type Food,
} from "./model";

// Exchange records directly with STORM. Only the public part of the numeric
// field is defined here. Slots 32–255 belong to the simulation programs.
const sizes = {
  "cell-size": CELL, "ant-size": 9, "food-start": 256,
  "max-piles": MAX_PILES, "max-food": MAX_FOOD,
};
const ants = sizes["food-start"] + 3 * MAX_PILES;
const walls = ants + sizes["ant-size"] * limits.count[1];
const area = limits.width[1] * limits.height[1] / CELL ** 2;
const trail = walls + area, scratch = trail + area;
const controls = 16, controlKeys = Object.keys(defaults) as (keyof Settings)[];
const slots = {
  "width-slot": 0, "height-slot": 1, "nest-x-slot": 2, "nest-y-slot": 3,
  "piles-slot": 4, "population-slot": 5, "tick-slot": 6, "delivered-slot": 7,
  "observed-slot": 8, "route-slot": 9,
};
export const fields = {
  ...sizes, ...slots, "ant-start": ants, walls, trail, scratch,
  ...Object.fromEntries(controlKeys.map((key, i) => [key + "-slot", controls + i])),
  ...Object.fromEntries(Object.entries(brushRadius).map(([key, r]) => [key + "-radius", r])),
};
const bindings = Object.entries(fields).map(([name, value]) => name + " #f64 " + value).join(" ");
const tools: Record<Tool, number> = { food: 0, wall: 1, erase: 2, nest: 3 };

export class World {
  constructor(private vm: VM, source: string) {
    vm.enableFields(scratch + area);
    this.run("{ " + bindings + " } %8\n" + source + "\n{ } enter");
  }

  private run(command: string, ...args: number[]) {
    const { vm } = this;
    vm.recv(0, 0, args.map(value => "#f64 " + value + " ").join("") + command);
    vm.advance(0, -1);
    if (vm.status() !== 2) throw Error(JSON.parse(vm.displayVM(0)!)[4][1] || "Colony program failed.");
  }

  reset(layout: Layout, count: number) {
    const state = this.vm.fields();
    state.fill(0);
    const { width, height, nest, food } = layout;
    state.set([width, height, nest.x, nest.y, food.length]);
    state.set(layout.walls, walls);
    food.forEach(({ x, y, amount }, i) => state.set([x, y, amount], sizes["food-start"] + 3 * i));
    this.settings(defaults);
    this.run("start", count);
  }

  settings(values: Settings) {
    this.vm.fields().set(controlKeys.map(key => values[key]), controls);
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
    return this.vm.fields()[slots["observed-slot"]];
  }

  snapshot() {
    const state = this.vm.fields();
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
