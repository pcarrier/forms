import assert from "node:assert/strict";

// Keep the fixture independent of the program's scatter generator and brushes.
export function randomBoard(cols, rows, seed = 1, density = 0.3) {
  const live = new Set();
  for (let i = 0; i < cols * rows; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (seed / 2 ** 32 < density) live.add(i);
  }
  return live;
}

// Scan every cell, including empty cells and isolated live cells. Count its
// eight neighbors directly, wrapping the two coordinates independently.
export function generation(cols, rows, live) {
  const neighbors = new Uint8Array(cols * rows);
  const born = new Set(), stay = new Set(), die = new Set(), next = new Set();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const row = (y + dy + rows) % rows, col = (x + dx + cols) % cols;
          if (live.has(row * cols + col)) neighbors[i]++;
        }
      }
      const n = neighbors[i];
      if (n === 3 || (n === 2 && live.has(i))) {
        next.add(i);
        (live.has(i) ? stay : born).add(i);
      } else if (live.has(i)) die.add(i);
    }
  }
  return { neighbors, born, stay, die, next };
}

// Population describes the current board. Colors preview the next step.
export function checkLifeFrame(frame, cols, rows, live, scale = 4) {
  const labels = Object.fromEntries(frame.labels);
  assert.equal(labels.population, String(live.size));
  assert.equal(labels.width, String(cols));
  assert.equal(labels.height, String(rows));
  assert.equal(labels.scale, scale + " px");
  assert.equal(frame.width, cols * scale);
  assert.equal(frame.height, rows * scale);
  const expected = generation(cols, rows, live);
  const colors = { "#5599ff": "born", "#ffffff": "stay", "#ffff00": "die" };
  const actual = { born: new Set(), stay: new Set(), die: new Set() };
  if (frame.cells) {
    assert.equal(frame.scale, scale);
    assert.equal(frame.rects, undefined);
    const groups = [null, actual.born, actual.die, actual.stay];
    for (const packed of frame.cells) {
      const cells = groups[packed & 3], index = packed >>> 2;
      assert.ok(cells, "Only colored cells should cross the worker boundary");
      assert.ok(!cells.has(index), `Duplicate cell ${index}`);
      cells.add(index);
    }
  }
  const side = scale >= 3 ? scale - 1 : scale;
  for (const [x, y, w, h, color] of frame.rects ?? []) {
    if (color === "#111111" || color === "#222222") continue;
    const cells = actual[colors[color]];
    assert.ok(cells, `Unexpected cell color ${color}`);
    assert.ok(x >= 0 && x < frame.width && x % scale === 0);
    assert.ok(y >= 0 && y < frame.height && y % scale === 0);
    assert.equal(w, side);
    assert.equal(h, side);
    const i = (y * cols + x) / scale;
    assert.ok(!cells.has(i), `Duplicate cell ${i}`);
    cells.add(i);
  }
  for (const key of Object.keys(actual)) assert.deepEqual(actual[key], expected[key], key);
  return expected;
}
