import { MAX_SOURCE } from "./policy";
import { CELL, HEIGHT, MAX_FOOD, MAX_PILES, WIDTH, defaultLayout, defaults, type Layout, type Settings } from "./world";

type Colony = { source: string; settings: Settings; layout: Layout };

function check(condition: boolean) {
  if (!condition) throw Error("Invalid colony link.");
}

// The recipient starts a new colony on this layout. Each run of wall cells
// in the flat grid needs just a start index and a length.
export function encode({ source, settings, layout }: Colony) {
  const { evaporation, curiosity, memory } = settings;
  const { nest, food, walls } = layout;
  const runs = [];
  for (let i = 0; i < walls.length;) {
    if (!walls[i]) { i++; continue; }
    const start = i;
    while (walls[i]) i++;
    runs.push([start, i - start]);
  }
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  return [
    "1", [evaporation, curiosity, memory], [nest.x, nest.y],
    food.map(p => [p.x, p.y, p.amount]).join(";"), runs.join(";"), encodeURIComponent(source),
  ].join(":");
}

function numbers(text: string, ...maxima: number[]) {
  const fields = text.split(",");
  check(fields.length === maxima.length);
  return fields.map((s, i) => {
    const n = Number(s);
    check(/^\d+$/.test(s) && n <= maxima[i]);
    return n;
  });
}

export function decode(hash: string, forage: string): Colony {
  const fragment = hash.replace(/^#/, "");
  if (!fragment) return { source: forage, settings: { ...defaults }, layout: defaultLayout() };
  // Even a checkerboard of single-cell runs fits within this limit.
  check(fragment.length <= 128 * 1024);
  const fields = fragment.split(":");
  const [version, sliders, home, piles, runs, program] = fields;
  check(version === "1" && fields.length === 6);
  const [evaporation, curiosity, memory] = numbers(sliders, 100, 100, 100);
  const [x, y] = numbers(home, WIDTH - 1, HEIGHT - 1);
  const points = piles ? piles.split(";") : [];
  check(points.length <= MAX_PILES);
  const food = points.map(p => {
    const [x, y, amount] = numbers(p, WIDTH - 1, HEIGHT - 1, MAX_FOOD);
    check(amount > 0);
    return { x, y, amount };
  });
  const walls = new Uint8Array((WIDTH / CELL) * (HEIGHT / CELL));
  let end = 0;
  for (const run of runs ? runs.split(";") : []) {
    const [start, length] = numbers(run, walls.length - 1, walls.length);
    check(start >= end && length > 0 && start + length <= walls.length);
    end = start + length;
    walls.fill(1, start, end);
  }
  const nest = { x, y };
  for (const point of [nest, ...food]) {
    check(!walls[Math.floor(point.y / CELL) * (WIDTH / CELL) + Math.floor(point.x / CELL)]);
  }
  const source = decodeURIComponent(program);
  check(new TextEncoder().encode(source).length <= MAX_SOURCE);
  return { source, settings: { evaporation, curiosity, memory }, layout: { nest, food, walls } };
}
