import { DEFAULT_SPEED, speeds } from "./clock";
import { MAX_SOURCE } from "./policy";
import {
  CELL, DEFAULT_COUNT, HEIGHT, MAX_FOOD, MAX_PILES, WIDTH,
  defaultLayout, defaults, limits, type Layout, type Settings,
} from "./model";

export type Colony = { source: string; settings: Settings; layout: Layout; count: number; speed: number };

// The first three sliders were the only controls in version 1.
const controls = [
  "evaporation", "curiosity", "memory", "smell", "reach", "strength", "turn", "drop", "stride",
] as const;

function check(condition: boolean): asserts condition {
  if (!condition) throw Error("Invalid colony link.");
}

// The recipient starts a new colony on this layout. Each run of wall cells
// in the flat grid needs just a start index and a length.
export function encode({ source, settings, layout, count, speed }: Colony) {
  const { width, height, nest, food, walls } = layout;
  const runs = [];
  for (let i = 0; i < walls.length;) {
    if (!walls[i]) { i++; continue; }
    const start = i;
    while (walls[i]) i++;
    runs.push([start, i - start]);
  }
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  return [
    "2", [width, height, count], speed, controls.map(key => settings[key]), [nest.x, nest.y],
    food.map(p => [p.x, p.y, p.amount]).join(";"), runs.join(";"), encodeURIComponent(source),
  ].join(":");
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

export function decode(hash: string, forage: string): Colony {
  const fragment = hash.replace(/^#/, "");
  if (!fragment) {
    return { source: forage, settings: { ...defaults }, layout: defaultLayout(), count: DEFAULT_COUNT, speed: DEFAULT_SPEED };
  }
  // Even a checkerboard of 49,152 single-cell runs fits within this limit.
  check(fragment.length <= 512 * 1024);
  const [version, ...fields] = fragment.split(":", 9);
  check((version === "1" && fields.length === 5) || (version === "2" && fields.length === 7));
  const [size, rate, sliders, home, piles, runs, program] = version === "1"
    ? [`${WIDTH},${HEIGHT},${DEFAULT_COUNT}`, String(DEFAULT_SPEED), ...fields] : fields;
  const [width, height, count] = numbers(size, limits.width, limits.height, limits.count);
  check(width % 32 === 0 && height % 32 === 0);
  const speed = speeds.find(s => String(s) === rate);
  check(speed !== undefined);

  const keys = version === "1" ? controls.slice(0, 3) : controls;
  const values = numbers(sliders, ...keys.map(key => limits[key]));
  const settings = { ...defaults };
  keys.forEach((key, i) => settings[key] = values[i]);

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
  const source = decodeURIComponent(program);
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  return { source, settings, count, speed, layout: { width, height, nest, food, walls } };
}
