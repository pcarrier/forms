import { DEFAULT_SPEED, speeds } from "./clock";
import { MAX_SOURCE } from "./policy";
import {
  CELL, DEFAULT_COUNT, HEIGHT, MAX_FOOD, MAX_PILES, WIDTH,
  defaultLayout, defaults, limits, type Layout, type Settings,
} from "./model";

export type Colony = { source: string; settings: Settings; layout: Layout; count: number; speed: number; trails?: boolean };
type Presets = readonly (readonly [string, string])[];

// The first three sliders were the only controls in version 1.
const controls = [
  "evaporation", "curiosity", "memory", "smell", "reach", "strength", "turn", "drop", "stride",
] as const;

function check(condition: boolean): asserts condition {
  if (!condition) throw Error("Invalid colony link.");
}

// The recipient starts a new colony on this layout. Each run of wall cells
// in the flat grid needs just a start index and a length.
function map({ width, height, nest, food, walls }: Layout) {
  const runs = [];
  for (let i = 0; i < walls.length;) {
    if (!walls[i]) { i++; continue; }
    const start = i;
    while (walls[i]) i++;
    runs.push([start, i - start]);
  }
  return [
    [width, height], [nest.x, nest.y], food.map(p => [p.x, p.y, p.amount]).join(";"), runs.join(";"),
  ].join(":");
}
const originalMap = map(defaultLayout());

export function encode({ source, settings, layout, count, speed, trails }: Colony, presets: Presets = []) {
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  const preset = presets.find(([, program]) => source === program)?.[0];
  const params = new URLSearchParams(preset ? { preset } : { code: source });
  if (count !== DEFAULT_COUNT) params.set("count", String(count));
  if (speed !== DEFAULT_SPEED) params.set("speed", String(speed));
  if (trails === false) params.set("trails", "0");
  for (const key of controls) {
    if (settings[key] !== defaults[key]) params.set(key, String(settings[key]));
  }
  // Keep the numeric map's separators literal even for dense wall runs.
  const board = map(layout);
  return params.toString() + (board === originalMap ? "" : "&map=" + board);
}

function numbers(text: string, ...ranges: (readonly [number, number])[]) {
  const fields = text.split(",", ranges.length + 1);
  check(fields.length === ranges.length);
  return fields.map((s, i) => {
    const n = Number(s), [min, max] = ranges[i];
    check(/^\d+$/.test(s) && n >= min && n <= max);
    return n;
  });
}

function parameters(fragment: string) {
  if (!/^([12]):/.test(fragment)) return new URLSearchParams(fragment);
  const [version, ...fields] = fragment.split(":", 9);
  check(fields.length === (version === "1" ? 5 : 7));
  const [size, speed, sliders, home, piles, runs, program] = version === "1"
    ? [`${WIDTH},${HEIGHT},${DEFAULT_COUNT}`, String(DEFAULT_SPEED), ...fields] : fields;
  const dimensions = size.split(",", 4);
  check(dimensions.length === 3);
  const count = dimensions.pop()!;
  const params = new URLSearchParams({
    code: decodeURIComponent(program), map: [dimensions, home, piles, runs].join(":"), count, speed,
  });
  const keys = version === "1" ? controls.slice(0, 3) : controls;
  const values = sliders.split(",", keys.length + 1);
  check(values.length === keys.length);
  keys.forEach((key, i) => params.set(key, values[i]));
  return params;
}

export function decode(hash: string, forage: string, presets: Presets = [["forage", forage]]): Colony {
  const fragment = hash.replace(/^#/, "");
  if (!fragment) {
    return { source: forage, settings: { ...defaults }, layout: defaultLayout(), count: DEFAULT_COUNT, speed: DEFAULT_SPEED };
  }
  // Even a checkerboard of 49,152 single-cell runs fits within this limit.
  check(fragment.length <= 512 * 1024);
  const params = parameters(fragment);
  check(params.has("code") !== params.has("preset"));
  const source = params.get("code") ?? presets.find(([name]) => name === params.get("preset"))?.[1];
  check(source !== undefined);
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  const fields = (params.get("map") ?? originalMap).split(":", 5);
  check(fields.length === 4);
  const [size, home, piles, runs] = fields;
  const [width, height] = numbers(size, limits.width, limits.height);
  const [count] = numbers(params.get("count") ?? String(DEFAULT_COUNT), limits.count);
  check(width % 32 === 0 && height % 32 === 0);
  const rate = params.get("speed") ?? String(DEFAULT_SPEED);
  const speed = speeds.find(s => String(s) === rate);
  check(speed !== undefined);

  const settings = { ...defaults };
  for (const key of controls) {
    const value = params.get(key);
    if (value !== null) [settings[key]] = numbers(value, limits[key]);
  }

  const bounds = [[0, width - 1], [0, height - 1]] as const;
  const [x, y] = numbers(home, ...bounds);
  const points = piles ? piles.split(";", MAX_PILES + 1) : [];
  check(points.length <= MAX_PILES);
  const food = points.map(p => {
    const [x, y, amount] = numbers(p, ...bounds, [1, MAX_FOOD]);
    return { x, y, amount };
  });
  const walls = new Uint8Array((width / CELL) * (height / CELL));
  let end = 0;
  for (const run of runs ? runs.split(";", walls.length + 1) : []) {
    const [start, length] = numbers(run, [end, walls.length - 1], [1, walls.length]);
    end = start + length;
    check(end <= walls.length);
    walls.fill(1, start, end);
  }
  const nest = { x, y };
  for (const point of [nest, ...food]) {
    check(!walls[Math.floor(point.y / CELL) * (width / CELL) + Math.floor(point.x / CELL)]);
  }
  const colony: Colony = { source, settings, count, speed, layout: { width, height, nest, food, walls } };
  if (params.get("trails") === "0") colony.trails = false;
  return colony;
}
