import createVM from "../wat/runtime.js";
import { getCompiler } from "./compiler";
import { clock } from "./ants/clock";
import { compileDistance, World, type Snapshot } from "./ants/world";
import type { Layout, Settings, Tool } from "./ants/model";

export type Update = {
  reset?: [Layout, number];
  resize?: [number, number];
  population?: number;
  paint?: [Tool, number, number, number];
  stroke?: Parameters<World["stroke"]>;
  settings?: Settings;
  policy?: string[][];
  rate?: number;
  step?: boolean;
};
export type Frame = { revision: number; world: Snapshot; mask?: number };

const ready = Promise.all([createVM(), getCompiler()]);
let colony: World;
let revision = 0, selected = -1;
let dirty = false, waiting = false;

// Only one snapshot may be in flight. At ∞ the VM can run many ticks
// between paints without queuing a copy of the map for each one.
function present() {
  if (waiting || !dirty) return;
  const mask = selected < 0 ? undefined : colony.sense(selected);
  const world = colony.snapshot();
  const frame: Frame = { revision, world, mask };
  self.postMessage(frame, { transfer: [world.layout.walls.buffer, world.trail.buffer] });
  dirty = false;
  waiting = true;
}

const setRate = clock(() => {
  colony.step();
  dirty = true;
  present();
});

type Request = { stork: string; colony: string; terrain: string }
  | { revision: number; selected: number; update: Update } | null;
async function receive(data: Request) {
  const [vm, compile] = await ready;
  if (data && "colony" in data) {
    const source = [data.stork, data.colony, data.terrain].join("\n");
    colony = new World(vm, source, compileDistance(compile, data.colony));
    return;
  }
  if (!data) {
    waiting = false;
  } else {
    ({ revision, selected } = data);
    const { reset, resize, population, paint, stroke, settings, policy, rate, step } = data.update;
    if (reset) colony.reset(...reset);
    if (resize) colony.resize(...resize);
    if (population !== undefined) colony.setPopulation(population);
    if (paint) colony.paint(...paint);
    if (stroke) colony.stroke(...stroke);
    if (settings) colony.settings(settings);
    if (policy) colony.policy(policy);
    if (rate !== undefined) setRate(rate);
    if (step) colony.step();
    dirty = true;
  }
  present();
}

onmessage = ({ data }: MessageEvent<Request>) => { receive(data).catch(reportError); };
