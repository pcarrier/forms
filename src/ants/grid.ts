// Bound the number of cells traversed by a single flood or point query.
const maxSamples = 2 ** 26;

function dimension(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 0xffffffff) throw Error("expected positive grid dimensions");
}

// Trace a shortcut between cell centers. At a corner both side cells must
// be clear, even though the path spends no time inside either one.
function visible(walls: Float64Array, cols: number, p: number, goal: number, limit: number) {
  const x = goal % cols - p % cols, y = Math.floor(goal / cols) - Math.floor(p / cols);
  const dx = Math.abs(x), dy = Math.abs(y);
  if (dx + dy > limit) return false;
  const sx = x < 0 ? -1 : 1, sy = y < 0 ? -cols : cols;
  let error = dy - dx;
  while (p !== goal) {
    if (error === 0) {
      if (walls[p + sx] !== 0 || walls[p + sy] !== 0) return false;
      p += sx + sy;
      error = 2 * (dy - dx);
    } else if (error < 0) {
      p += sx;
      error += 2 * dy;
    } else {
      p += sy;
      error -= 2 * dx;
    }
    if (walls[p] !== 0) return false;
  }
  return true;
}

// Sample centers on the denser axis, pooling repeated hits by maximum.
// Each slice is one cell horizontally or one whole row vertically.
function resample(src: Float64Array, dst: Float64Array, from: number, to: number, slice: number) {
  const steps = Math.max(from, to);
  let previous = -1;
  for (let a = 0, b = 0; a < src.length; a += from * slice, b += to * slice) {
    for (let i = 0.5; i < steps; i++) {
      const p = a + Math.floor(i * from / steps) * slice;
      const q = b + Math.floor(i * to / steps) * slice;
      if (q !== previous) {
        for (let j = 0; j < slice; j++) dst[q + j] = src[p + j];
      } else {
        for (let j = 0; j < slice; j++) dst[q + j] = Math.max(dst[q + j], src[p + j]);
      }
      previous = q;
    }
  }
}

export function gridWords(slots: Float64Array, range: (start: number, length: number) => void) {
  function grid(base: number, cols: number, rows: number) {
    dimension(cols);
    dimension(rows);
    range(base, cols * rows);
  }

  function grids(src: number, cols: number, rows: number, dst: number, w = cols, h = rows) {
    dimension(w);
    dimension(h);
    grid(src, cols, rows);
    range(dst, w * h);
    const end = src + cols * rows, outEnd = dst + w * h;
    if (src < outEnd && dst < end) throw Error("grid ranges overlap");
    return [slots.subarray(src, end), slots.subarray(dst, outEnd)];
  }

  function query(size: number, x: number, y: number, distance: number, angle = 0) {
    if (!(size > 0 && size < Infinity && distance >= 0 && distance < Infinity &&
      Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(angle))) throw Error("invalid grid query");
  }

  // Sample the interior only. A line crossing the grid cannot be longer
  // than its width plus its height.
  function clear(base: number, cols: number, rows: number, size: number,
                 x: number, y: number, x2: number, y2: number) {
    const dx = x2 - x, dy = y2 - y;
    const steps = Math.ceil(Math.sqrt(dx * dx + dy * dy) / size);
    if (!(size > 0 && size < Infinity && steps <= cols + rows)) throw Error("invalid grid line");
    for (let i = 1; i < steps; i++) {
      const col = Math.floor((x + dx * i / steps) / size);
      const row = Math.floor((y + dy * i / steps) / size);
      if (col < 0 || col >= cols || row < 0 || row >= rows || slots[base + row * cols + col] !== 0) return false;
    }
    return true;
  }

  return {
    "line-clear?"(base: number, cols: number, rows: number, size: number,
                  x: number, y: number, x2: number, y2: number) {
      grid(base, cols, rows);
      return clear(base, cols, rows, size, x, y, x2, y2);
    },

    "flood!"(src: number, cols: number, rows: number, start: number, dst: number) {
      const [walls, route] = grids(src, cols, rows, dst);
      const n = walls.length;
      if (!Number.isInteger(start) || start < 0 || start >= n) throw Error("invalid flood start");
      let firstWall = 0;
      while (firstWall < n && walls[firstWall] === 0) firstWall++;
      if (firstWall === n) {
        route.fill(start);
        return;
      }
      route.fill(-1);
      if (walls[start] !== 0) return;
      const queue = new Uint32Array(n), limit = Math.floor(maxSamples / n);
      let tail = 1;
      queue[0] = start;
      route[start] = start;

      // Inherit the parent's waypoint when visible. Breadth-first traversal
      // breaks ties in up, down, left, right order.
      function visit(p: number, q: number) {
        if (route[q] !== -1 || walls[q] !== 0) return;
        const goal = route[p] >>> 0;
        route[q] = visible(walls, cols, q, goal, limit) ? goal : p;
        queue[tail++] = q;
      }
      for (let head = 0; head < tail; head++) {
        const p = queue[head], col = p % cols;
        if (p >= cols) visit(p, p - cols);
        if (p + cols < n) visit(p, p + cols);
        if (col > 0) visit(p, p - 1);
        if (col + 1 < cols) visit(p, p + 1);
      }
    },

    "resample!"(src: number, cols: number, rows: number, dst: number, w: number, h: number) {
      const [input, output] = grids(src, cols, rows, dst, w, h);
      if (rows === h) return resample(input, output, cols, w, 1);
      if (cols === w) return resample(input, output, rows, h, cols);
      // Keep even a 1 × N to N × 1 resize linear by using the smaller intermediate grid.
      if (w * rows <= cols * h) {
        const tmp = new Float64Array(w * rows);
        resample(input, tmp, cols, w, 1);
        resample(tmp, output, rows, h, w);
      } else {
        const tmp = new Float64Array(cols * h);
        resample(input, tmp, rows, h, cols);
        resample(tmp, output, cols, w, 1);
      }
    },

    "nearest-visible"(base: number, cols: number, rows: number, size: number, x: number, y: number,
                      radius: number, records: number, count: number, stride: number) {
      dimension(stride);
      grid(base, cols, rows);
      query(size, x, y, radius);
      if (stride < 2 || count !== Math.floor(count) || count * (cols + rows) > maxSamples) {
        throw Error("invalid point table");
      }
      range(records, count * stride);
      let best = -1, distance = radius * radius;
      for (let i = 0; i < count; i++) {
        const p = records + i * stride, x2 = slots[p], y2 = slots[p + 1];
        const dx = x2 - x, dy = y2 - y, d2 = dx * dx + dy * dy;
        if (d2 < distance && clear(base, cols, rows, size, x, y, x2, y2)) {
          distance = d2;
          best = p;
        }
      }
      return best;
    },

    "ray@"(base: number, cols: number, rows: number, size: number, x: number, y: number,
           angle: number, distance: number, values: number) {
      grid(base, cols, rows);
      query(size, x, y, distance, angle);
      range(values, cols * rows);
      const x2 = x + distance * Math.cos(angle), y2 = y + distance * Math.sin(angle);
      const col = Math.floor(x2 / size), row = Math.floor(y2 / size);
      if (col < 0 || col >= cols || row < 0 || row >= rows) return 0;
      const i = row * cols + col, value = slots[values + i];
      if (slots[base + i] !== 0 || value === 0) return 0;
      return clear(base, cols, rows, size, x, y, x2, y2) ? value : 0;
    },
  };
}
