export const WIDTH = 768, HEIGHT = 512, CELL = 4;
export const MAX_FOOD = 960, MAX_PILES = 128, DEFAULT_COUNT = 220;
export const limits = {
  width: [256, 1536], height: [192, 1024], count: [1, 2000],
  evaporation: [0, 100], curiosity: [0, 100], memory: [0, 100],
  smell: [14, 128], reach: [4, 48], strength: [0, 100], turn: [1, 90],
  drop: [10, MAX_FOOD], stride: [25, 150],
} as const;
export const defaults = {
  evaporation: 35, curiosity: 24, memory: 65,
  smell: 46, reach: 14, strength: 20, turn: 15, drop: 480, stride: 100,
};

export type Point = { x: number; y: number };
export type Food = Point & { amount: number };
export type Layout = { width: number; height: number; nest: Point; food: Food[]; walls: Uint8Array };
export type Settings = typeof defaults;
export type Tool = "food" | "wall" | "erase" | "nest";
export type Ant = Point & { angle: number; carrying: boolean; speed: number; curiosity: number };
export const brushRadius = { food: 13, wall: 8, erase: 18, nest: 17 };

export function defaultLayout(): Layout {
  return {
    width: WIDTH, height: HEIGHT,
    nest: { x: 384, y: 256 },
    food: [
      { x: 92, y: 154, amount: 640 },
      { x: 285, y: 66, amount: 360 },
      { x: 617, y: 105, amount: 580 },
      { x: 695, y: 331, amount: 440 },
      { x: 481, y: 442, amount: 510 },
      { x: 172, y: 390, amount: 660 },
    ],
    walls: new Uint8Array(WIDTH / CELL * (HEIGHT / CELL)),
  };
}

function distance2(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

function bearing(a: Point, b: Point) {
  return Math.atan2(b.y - a.y, b.x - a.x);
}

export class World {
  layout: Layout;
  ants: Ant[] = [];
  trail: Float32Array; // pheromone concentration, 0 to 1
  delivered = 0;
  tick = 0;
  private seed = 193;
  private route?: Int32Array;

  constructor(layout = defaultLayout(), count = DEFAULT_COUNT) {
    this.layout = structuredClone(layout);
    this.trail = new Float32Array(layout.walls.length);
    // Piles describe the food still on the ground, separate from crumbs in transit.
    if (layout.food.length) {
      for (let i = 0; i < Math.round(count * .19); i++) this.spawn(layout.food[i % layout.food.length]);
    }
    this.setPopulation(count);
  }

  private spawn(pile?: Food) {
    const { nest, width, height } = this.layout;
    const t = this.random();
    const x = pile ? nest.x + (pile.x - nest.x) * t : this.random() * width;
    const y = pile ? nest.y + (pile.y - nest.y) * t : this.random() * height;
    const point = this.blocked(x, y) ? nest : { x, y };
    const angle = pile ? bearing(point, nest) : this.random() * Math.PI * 2;
    this.ants.push({ ...point, carrying: !!pile, angle, speed: 1.7 + .7 * this.random(), curiosity: this.random() * 100 });
  }

  setPopulation(count: number) {
    if (this.ants.length > count) this.ants.length = count;
    while (this.ants.length < count) this.spawn();
  }

  private cell(x: number, y: number) {
    return Math.floor(y / CELL) * (this.layout.width / CELL) + Math.floor(x / CELL);
  }

  private center(id: number) {
    const cols = this.layout.width / CELL;
    return { x: (id % cols + .5) * CELL, y: (Math.floor(id / cols) + .5) * CELL };
  }

  resize(width: number, height: number) {
    const old = this.layout;
    if (width === old.width && height === old.height) return;
    const sx = width / old.width, sy = height / old.height;
    const cols = width / CELL, rows = height / CELL;
    const oldCols = old.width / CELL, oldRows = old.height / CELL;
    const walls = new Uint8Array(cols * rows), trail = new Float32Array(cols * rows);
    // Sample the denser grid along each axis. Copy cells when enlarging and keep
    // the strongest signal when shrinking so thin trails and walls survive.
    const nx = Math.max(cols, oldCols), ny = Math.max(rows, oldRows);
    for (let y = 0; y < ny; y++) {
      const oldRow = Math.floor((y + .5) * oldRows / ny) * oldCols;
      const row = Math.floor((y + .5) * rows / ny) * cols;
      for (let x = 0; x < nx; x++) {
        const from = oldRow + Math.floor((x + .5) * oldCols / nx);
        const to = row + Math.floor((x + .5) * cols / nx);
        walls[to] |= old.walls[from];
        trail[to] = walls[to] ? 0 : Math.max(trail[to], this.trail[from]);
      }
    }
    const scale = (point: Point) => ({
      x: Math.min(width - 1, Math.round(point.x * sx)),
      y: Math.min(height - 1, Math.round(point.y * sy)),
    });
    const nest = scale(old.nest), food = old.food.map(p => ({ ...scale(p), amount: p.amount }));
    this.layout = { width, height, walls, nest, food };
    this.trail = trail;
    this.route = undefined;
    this.brush("nest", nest);
    for (const pile of food) this.brush("food", pile);
    for (const ant of this.ants) {
      ant.x *= sx;
      ant.y *= sy;
    }
    this.freeAnts();
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private blocked(x: number, y: number) {
    const { width, height, walls } = this.layout;
    return x < 0 || y < 0 || x >= width || y >= height || !!walls[this.cell(x, y)];
  }

  private clearPath(a: Point, b: Point, distance: number) {
    const steps = Math.ceil(distance / CELL);
    for (let i = 1; i < steps; i++) {
      if (this.blocked(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps)) return false;
    }
    return true;
  }

  paint(tool: Tool, x: number, y: number, drop = defaults.drop) {
    const radius = brushRadius[tool];
    const { width, height, food, nest } = this.layout;
    if (tool === "food" || tool === "nest") {
      x = Math.max(radius, Math.min(width - radius, Math.round(x)));
      y = Math.max(radius, Math.min(height - radius, Math.round(y)));
    }
    const point = { x, y };
    if (tool === "food") {
      if (distance2(point, nest) < 30 ** 2) return;
      const pile = food.find(p => distance2(point, p) < 26 ** 2);
      if (pile) pile.amount = Math.min(MAX_FOOD, pile.amount + drop);
      else if (food.length < MAX_PILES) food.push({ ...point, amount: drop });
      else return;
    } else if (tool === "nest") {
      this.layout.nest = point;
      this.layout.food = food.filter(p => distance2(point, p) >= 30 ** 2);
    } else if (tool === "erase") {
      this.layout.food = food.filter(p => distance2(point, p) > radius ** 2);
    }
    this.brush(tool, point);
    this.route = undefined;
    if (tool === "wall") this.freeAnts();
  }

  private brush(tool: Tool, point: Point) {
    const { width, height, food, nest, walls } = this.layout;
    const { x, y } = point, radius = brushRadius[tool];
    const bottom = Math.min(y + radius, height - 1), right = Math.min(x + radius, width - 1);
    for (let row = Math.max(0, Math.floor((y - radius) / CELL)); row * CELL <= bottom; row++) {
      for (let col = Math.max(0, Math.floor((x - radius) / CELL)); col * CELL <= right; col++) {
        const id = row * (width / CELL) + col;
        const c = this.center(id);
        if (distance2(c, point) > radius ** 2) continue;
        if (tool === "wall" && (distance2(c, nest) < 17 ** 2 || food.some(p => distance2(c, p) < 13 ** 2))) continue;
        walls[id] = Number(tool === "wall");
        if (tool === "wall" || tool === "erase") this.trail[id] = 0;
      }
    }
  }

  private freeAnts() {
    for (const ant of this.ants) {
      if (!this.blocked(ant.x, ant.y)) continue;
      // Push ants out of newly painted or rescaled walls.
      let nearest = this.layout.nest;
      for (let dx = -12; dx <= 12; dx += CELL) {
        for (let dy = -12; dy <= 12; dy += CELL) {
          const p = { x: ant.x + dx, y: ant.y + dy };
          if (!this.blocked(p.x, p.y) && distance2(ant, p) < distance2(ant, nearest)) nearest = p;
        }
      }
      Object.assign(ant, nearest);
    }
  }

  // A breadth-first wave from the nest supplies detours around painted walls.
  // Cache it until the next edit. Unreachable cells stay at -1.
  private routes() {
    const cells = this.layout.walls.length, cols = this.layout.width / CELL;
    const next = new Int32Array(cells).fill(-1), queue = new Int32Array(cells);
    const start = this.cell(this.layout.nest.x, this.layout.nest.y);
    next[start] = queue[0] = start;
    let end = 1;
    for (let i = 0; i < end; i++) {
      const p = queue[i];
      for (const q of [p - cols, p + cols, p - 1, p + 1]) {
        if (next[q] !== -1 || this.layout.walls[q] || Math.abs(q % cols - p % cols) > 1) continue;
        next[q] = p;
        queue[end++] = q;
      }
    }
    return next;
  }

  private homeward(ant: Ant) {
    const nest = this.layout.nest;
    const distance = Math.sqrt(distance2(ant, nest));
    if (!this.clearPath(ant, nest, distance)) {
      const routes = this.route ??= this.routes();
      let id = this.cell(ant.x, ant.y);
      if (routes[id] < 0) return ant.angle;
      for (let i = 0; i < 4; i++) id = routes[id];
      return bearing(ant, this.center(id));
    }
    // A slowly changing drift bends the paths of nearby carriers together.
    const drift = .54 * Math.sin(distance * .029 + ant.x * .008 + ant.y * .006 + this.tick * .002);
    return bearing(ant, nest) + drift * Math.min(1, distance / 65);
  }

  private sensors(ant: Ant, settings: Settings) {
    let food: Food | undefined, nearest = settings.smell ** 2;
    for (const pile of this.layout.food) {
      const d = distance2(ant, pile);
      if (d < nearest && this.clearPath(ant, pile, Math.sqrt(d))) {
        nearest = d;
        food = pile;
      }
    }
    let trail: number | undefined, best = .015;
    for (const turn of [0, -.62, .62]) {
      const direction = ant.angle + turn;
      const x = ant.x + settings.reach * Math.cos(direction), y = ant.y + settings.reach * Math.sin(direction);
      if (this.blocked(x, y)) continue;
      const strength = this.trail[this.cell(x, y)];
      if (strength > best && this.clearPath(ant, { x, y }, settings.reach)) {
        best = strength;
        trail = direction;
      }
    }
    const blocked = this.blocked(ant.x + 8 * Math.cos(ant.angle), ant.y + 8 * Math.sin(ant.angle));
    const mask = Number(ant.carrying) + (food ? 2 : 0) + (trail !== undefined ? 4 : 0)
      + (blocked ? 8 : 0) + (ant.curiosity < settings.curiosity ? 16 : 0);
    return { mask, food, trail };
  }

  sense(index: number, settings: Settings) {
    return this.sensors(this.ants[index], settings).mask;
  }

  private forward(ant: Ant, stride: number, food?: Food) {
    const distance = ant.speed * stride / 100;
    const x = ant.x + distance * Math.cos(ant.angle), y = ant.y + distance * Math.sin(ant.angle);
    if (this.blocked(x, y)) {
      ant.angle += this.random() < .5 ? 1.7 : -1.7;
      return;
    }
    ant.x = x;
    ant.y = y;
    if (ant.carrying && distance2(ant, this.layout.nest) < 16 ** 2) {
      ant.carrying = false;
      this.delivered++;
      ant.angle += Math.PI + (this.random() - .5) * 1.6;
    } else if (!ant.carrying && food?.amount && distance2(ant, food) < 13 ** 2) {
      food.amount--;
      ant.carrying = true;
      ant.angle += Math.PI;
    }
  }

  step(policy: readonly (readonly string[])[], settings: Settings) {
    // All ants observe the same instant, including the ant in the inspector.
    const readings = this.ants.map(ant => this.sensors(ant, settings));
    const decay = 1 - settings.evaporation * .0005, turn = settings.turn * Math.PI / 180;
    for (let i = 0; i < this.trail.length; i++) this.trail[i] *= decay;
    for (const [index, ant] of this.ants.entries()) {
      const { mask, food, trail } = readings[index];
      const noise = (this.random() - .5) * (.8 - settings.memory * .006);
      for (const action of policy[mask]) {
        switch (action) {
          case "homeward":
          case "toward-food":
          case "follow-trail": {
            const target = action === "homeward" ? this.homeward(ant)
              : action === "toward-food" ? food && bearing(ant, food) : trail;
            if (target !== undefined) {
              const delta = target - ant.angle;
              ant.angle += (.62 - settings.memory * .004) * Math.atan2(Math.sin(delta), Math.cos(delta));
            }
            ant.angle += noise;
            break;
          }
          case "wander": ant.angle += noise; break;
          case "left": ant.angle -= turn; break;
          case "right": ant.angle += turn; break;
          case "forward": this.forward(ant, settings.stride, food); break;
          case "leave-trail": {
            const i = this.cell(ant.x, ant.y);
            this.trail[i] += settings.strength / 100 * (1 - this.trail[i]);
            break;
          }
        }
      }
      // Hold curiosity for 40 ticks so explorers can wander off the trail.
      if ((index + this.tick) % 40 === 0) ant.curiosity = this.random() * 100;
    }
    if (this.layout.food.some(p => !p.amount)) this.layout.food = this.layout.food.filter(p => p.amount);
    this.tick++;
  }
}
