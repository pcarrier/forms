export const WIDTH = 768, HEIGHT = 512, CELL = 4;
export const MAX_FOOD = 960, MAX_PILES = 128;
const cols = WIDTH / CELL, cells = cols * (HEIGHT / CELL);

export type Point = { x: number; y: number };
export type Food = Point & { amount: number };
export type Layout = { nest: Point; food: Food[]; walls: Uint8Array };
export type Settings = { evaporation: number; curiosity: number; memory: number };
export type Tool = "food" | "wall" | "erase" | "nest";
export type Ant = Point & { angle: number; carrying: boolean; speed: number; curiosity: number };
export const defaults: Settings = { evaporation: 35, curiosity: 24, memory: 65 };
export const brushRadius = { food: 13, wall: 8, erase: 18, nest: 17 };

export function defaultLayout(): Layout {
  return {
    nest: { x: 384, y: 256 },
    food: [
      { x: 92, y: 154, amount: 640 },
      { x: 285, y: 66, amount: 360 },
      { x: 617, y: 105, amount: 580 },
      { x: 695, y: 331, amount: 440 },
      { x: 481, y: 442, amount: 510 },
      { x: 172, y: 390, amount: 660 },
    ],
    walls: new Uint8Array(cells),
  };
}

function cell(x: number, y: number) {
  return Math.floor(y / CELL) * cols + Math.floor(x / CELL);
}

function center(id: number) {
  return { x: (id % cols + .5) * CELL, y: (Math.floor(id / cols) + .5) * CELL };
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
  trail = new Float32Array(cells); // pheromone concentration, 0 to 1
  delivered = 0;
  tick = 0;
  private seed = 193;
  private route?: Int32Array;

  constructor(layout = defaultLayout()) {
    this.layout = structuredClone(layout);
    const { nest, food } = this.layout;
    // Piles describe the food still on the ground, separate from crumbs in transit.
    for (let i = 0; i < 220; i++) {
      const pile = i < 42 && food.length ? food[i % food.length] : undefined;
      const t = this.random();
      const x = pile ? nest.x + (pile.x - nest.x) * t : this.random() * WIDTH;
      const y = pile ? nest.y + (pile.y - nest.y) * t : this.random() * HEIGHT;
      const point = this.blocked(x, y) ? nest : { x, y };
      const angle = pile ? bearing(point, nest) : this.random() * Math.PI * 2;
      this.ants.push({ ...point, carrying: !!pile, angle, speed: 1.7 + .7 * this.random(), curiosity: this.random() * 100 });
    }
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private blocked(x: number, y: number) {
    return x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT || !!this.layout.walls[cell(x, y)];
  }

  private clearPath(a: Point, b: Point, distance: number) {
    const steps = Math.ceil(distance / CELL);
    for (let i = 1; i < steps; i++) {
      if (this.blocked(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps)) return false;
    }
    return true;
  }

  paint(tool: Tool, x: number, y: number) {
    const radius = brushRadius[tool];
    if (tool === "food" || tool === "nest") {
      x = Math.max(radius, Math.min(WIDTH - radius, Math.round(x)));
      y = Math.max(radius, Math.min(HEIGHT - radius, Math.round(y)));
    }
    const point = { x, y };
    const { food, nest, walls } = this.layout;
    if (tool === "food") {
      if (distance2(point, nest) < 30 ** 2) return;
      const pile = food.find(p => distance2(point, p) < 26 ** 2);
      if (pile) pile.amount = Math.min(MAX_FOOD, pile.amount + 480);
      else if (food.length < MAX_PILES) food.push({ ...point, amount: 480 });
      else return;
    } else if (tool === "nest") {
      this.layout.nest = point;
      this.layout.food = food.filter(p => distance2(point, p) >= 30 ** 2);
    } else if (tool === "erase") {
      this.layout.food = food.filter(p => distance2(point, p) > radius ** 2);
    }
    const bottom = Math.min(y + radius, HEIGHT - 1), right = Math.min(x + radius, WIDTH - 1);
    for (let row = Math.max(0, Math.floor((y - radius) / CELL)); row * CELL <= bottom; row++) {
      for (let col = Math.max(0, Math.floor((x - radius) / CELL)); col * CELL <= right; col++) {
        const id = row * cols + col;
        const c = center(id);
        if (distance2(c, point) > radius ** 2) continue;
        if (tool === "wall" && (distance2(c, nest) < 17 ** 2 || food.some(p => distance2(c, p) < 13 ** 2))) continue;
        walls[id] = Number(tool === "wall");
        this.trail[id] = 0;
      }
    }
    this.route = undefined;
    if (tool === "wall") {
      for (const ant of this.ants) {
        if (!this.blocked(ant.x, ant.y)) continue;
        // Push ants out of the stroke instead of trapping them inside it.
        let nearest = nest;
        for (let dx = -12; dx <= 12; dx += CELL) {
          for (let dy = -12; dy <= 12; dy += CELL) {
            const p = { x: ant.x + dx, y: ant.y + dy };
            if (!this.blocked(p.x, p.y) && distance2(ant, p) < distance2(ant, nearest)) nearest = p;
          }
        }
        Object.assign(ant, nearest);
      }
    }
  }

  // A breadth-first wave from the nest supplies detours around painted walls.
  // Cache it until the next edit. Unreachable cells stay at -1.
  private routes() {
    const next = new Int32Array(cells).fill(-1), queue = new Int32Array(cells);
    const start = cell(this.layout.nest.x, this.layout.nest.y);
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
      let id = cell(ant.x, ant.y);
      if (routes[id] < 0) return ant.angle;
      for (let i = 0; i < 4; i++) id = routes[id];
      return bearing(ant, center(id));
    }
    // A slowly changing drift bends the paths of nearby carriers together.
    const drift = .54 * Math.sin(distance * .029 + ant.x * .008 + ant.y * .006 + this.tick * .002);
    return bearing(ant, nest) + drift * Math.min(1, distance / 65);
  }

  private sensors(ant: Ant, settings: Settings) {
    let food: Food | undefined, nearest = 46 ** 2;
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
      const x = ant.x + 14 * Math.cos(direction), y = ant.y + 14 * Math.sin(direction);
      if (this.blocked(x, y)) continue;
      const strength = this.trail[cell(x, y)];
      if (strength > best) {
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

  private forward(ant: Ant, food?: Food) {
    const x = ant.x + ant.speed * Math.cos(ant.angle), y = ant.y + ant.speed * Math.sin(ant.angle);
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
    const decay = 1 - settings.evaporation * .0005;
    for (let i = 0; i < cells; i++) this.trail[i] *= decay;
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
          case "left": ant.angle -= Math.PI / 12; break;
          case "right": ant.angle += Math.PI / 12; break;
          case "forward": this.forward(ant, food); break;
          case "leave-trail": {
            const i = cell(ant.x, ant.y);
            this.trail[i] += .2 * (1 - this.trail[i]);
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
