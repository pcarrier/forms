import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { run as interpret } from "../wat/harness.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("game");
const { bytes } = compile(source, signature);
const game = new WebAssembly.Module(bytes);

function start(seed = 123, options = {}) {
  const { memory, run } = new WebAssembly.Instance(game).exports;
  const state = new Uint32Array(memory.buffer, 8, 112);
  new Uint32Array(memory.buffer)[0] = state.length;
  const send = (command, elapsed = 0, nextSeed = seed) => {
    const { showGhost = true, previewCount = 5, randomPieces = false, allowHold = true } = options;
    const map = run(2048, 128, 0, command, elapsed, nextSeed, showGhost, previewCount, randomPieces, allowHold);
    const pairs = new Uint32Array(memory.buffer, map + 4, state.length * 2);
    for (let i = 0; i < state.length; i++) {
      if (pairs[2 * i] !== i) throw Error("Game returned out-of-order state slot " + i);
      state[i] = pairs[2 * i + 1];
    }
  };
  const cells = (start = 40) => Array.from(state.slice(start, start + 4), cell => cell & 65535);
  const place = (piece, rotation = 0, origin = 325) => {
    state[77] = 1;
    state[83] = piece;
    state[84] = rotation;
    state[82] = origin;
    send(0);
  };
  const occupy = (row, columns, color = 7) => {
    state[row] = columns.reduce((word, column) => word | color << 3 * column, 0);
  };
  send(7);
  return { state, send, cells, place, occupy };
}

test.each([
  { showGhost: true, previewCount: 5, randomPieces: false, allowHold: true },
  { showGhost: false, previewCount: 2, randomPieces: true, allowHold: false },
])("the standalone module matches STORM with options %o", async options => {
  expect(WebAssembly.Module.imports(game)).toEqual([]);
  const { showGhost, previewCount, randomPieces, allowHold } = options;
  const { state, send } = start(123, options);
  const board = "#u32 112 [ dup i get swap ] each-index drop";
  for (const command of [7, 13, 5, 3, 0, 1, 4, 10, 21, 5, 6, 11, 13, 12, 14, 16, 15, 6, 22, 7]) {
    const elapsed = command === 11 ? 12 : command === 21 ? 3 : 996;
    const cells = Array.from(state, n => "#u32 " + n).join(" ");
    const inputs = `{ state [ ${cells} ] command #u32 ${command} elapsed #u32 ${elapsed} seed #u32 123
      show-ghost ${showGhost ? "#t" : "#f"} preview-count #u32 ${previewCount}
      random-pieces ${randomPieces ? "#t" : "#f"} allow-hold ${allowHold ? "#t" : "#f"} } enter`;
    const { status, error, data } = await interpret(`${inputs}\n${source}\n${board} leave`, 20_000_000);
    expect(status, error).toBe("HALT");
    send(command, elapsed);
    expect(Array.from(state)).toEqual(data.map(([, value]) => Number(value)));
  }
});

test("the randomizer deals every tetromino once per bag and shows five next pieces", () => {
  const { state, send, cells } = start();
  expect(state[77]).toBe(0);
  expect(cells()).toHaveLength(4);
  for (let start = 53; start < 73; start += 4) {
    expect(Array.from(state.slice(start, start + 4)).every(cell => (cell >>> 16) > 0)).toBe(true);
  }
  const dealt = [state[83], ...state.slice(48, 53)];
  expect(new Set(dealt).size).toBe(6);
  send(5);
  expect(new Set([...dealt, state[52]]).size).toBe(7);
  expect(state.slice(48, 53)).toHaveLength(5);
});

test.each([
  ["seven-bag", false, "367524162453173714652"],
  ["random", true, "555423321647751672617"],
])("%s deals reproduce across restarts and replays regardless of timing", (_, randomPieces, seedOne) => {
  const deals = [0, 1, 0xffff_ffff].map(seed => {
    const { state, send } = start(seed, { randomPieces });
    function deal(elapsed) {
      send(6);
      return Array.from({ length: 21 }, () => {
        state.fill(0, 0, 40); // Keep the well clear across bags.
        send(0, elapsed);
        const piece = state[83];
        send(5);
        return piece;
      });
    }
    const first = deal(16);
    if (randomPieces) {
      expect(state[85]).toBe(0);
      expect(state[86]).toBe(0);
    } else {
      for (let i = 0; i < first.length; i += 7) expect(new Set(first.slice(i, i + 7)).size).toBe(7);
    }
    send(7);
    expect(deal(1200)).toEqual(first);
    state[77] = 3;
    expect(deal(250)).toEqual(first);
    return first.join("");
  });
  expect(deals[1]).toBe(seedOne);
  expect(new Set(deals).size).toBe(deals.length);
});

test.each([false, true])("changing visible sprites preserves gameplay with random pieces %s", randomPieces => {
  const options = { randomPieces, showGhost: true, previewCount: 5 };
  const full = start(123, { randomPieces }), game = start(123, options);
  function step(command) {
    full.send(command);
    game.send(command);
    const expected = full.state.slice();
    if (!options.showGhost) expected.fill(0, 44, 48);
    expected.fill(0, 53 + 4 * options.previewCount, 73);
    expect(game.state).toEqual(expected);
  }
  step(10);
  for (const count of [4, 3, 2, 1, 0]) {
    options.previewCount = count;
    step(0);
  }
  options.showGhost = false;
  for (const { occupy, place } of [full, game]) {
    occupy(39, [0, 1, 2, 7, 8, 9]);
    place(1);
  }
  step(5);
  expect(game.state[79]).toBe(1);
  step(10);
  step(5);
  options.previewCount = 5;
  step(0);
  options.showGhost = true;
  step(0);
});

test("clockwise and counterclockwise SRS rotations are inverse and kicks stay in the well", () => {
  const { state, send, cells, place } = start();
  place(1);
  const first = cells();
  send(3);
  expect(state[84]).toBe(1);
  expect(cells()).not.toEqual(first);
  send(9);
  expect(cells()).toEqual(first);
  for (let i = 0; i < 8; i++) send(1);
  send(3);
  for (const cell of cells()) {
    expect(cell & 15).toBeLessThan(10);
    expect(cell >> 4).toBeLessThan(40);
  }
  expect(state[84]).toBe(1);
});

test("hold swaps once per piece and preserves the queue", () => {
  const { state, send, cells } = start();
  const current = state[83], next = state.slice(48, 53);
  send(10);
  expect(state[92]).toBe(current);
  expect(state[83]).toBe(next[0]);
  expect(state[93]).toBe(1);
  expect(new Set(cells(73)).size).toBe(4);
  expect(Array.from(state.slice(48, 53)).every(piece => piece > 0)).toBe(true);
  const held = state.slice();
  send(10);
  expect(state).toEqual(held);
  send(5);
  expect(state[93]).toBe(0);
  const queue = state.slice(48, 53), beforeSwap = state[83];
  const bag = state.slice(85, 87), seed = state[88];
  send(10);
  expect(state[83]).toBe(current);
  expect(state[92]).toBe(beforeSwap);
  expect(state.slice(48, 53)).toEqual(queue);
  expect(state.slice(85, 87)).toEqual(bag);
  expect(state[88]).toBe(seed);
});

test("disabled hold cannot start play or consume a queued piece", () => {
  const { state, send } = start(123, { allowHold: false });
  for (const mode of [0, 1]) {
    if (mode === 1) send(6);
    const before = state.slice();
    send(10);
    expect(state[77]).toBe(mode);
    expect(state).toEqual(before);
  }
});

test("disabling hold hides the saved piece and preserves the once-per-piece limit", () => {
  const options = { allowHold: true };
  const { state, send } = start(123, options);
  const first = state[83];
  send(10);
  const held = state.slice();
  options.allowHold = false;
  send(0);
  expect(state.slice(73, 77)).toEqual(new Uint32Array(4));
  expect(state[92]).toBe(first);
  expect(state[93]).toBe(1);
  options.allowHold = true;
  send(10);
  expect(state).toEqual(held);
  options.allowHold = false;
  send(5);
  send(0);
  const before = state.slice();
  send(10);
  expect(state).toEqual(before);
  options.allowHold = true;
  send(10);
  expect(state[83]).toBe(first);
  expect(state[92]).toBe(before[83]);
});

test("soft and hard drops score by distance and stamp the ghost", () => {
  const { state, send, cells } = start();
  send(4);
  expect(state[78]).toBe(1);
  const distance = (state[89] - state[82]) / 16;
  const final = cells(44);
  send(5);
  expect(state[78]).toBe(1 + 2 * distance);
  const settled = [];
  for (let row = 0; row < 40; row++) {
    for (let column = 0; column < 10; column++) {
      if (state[row] >>> 3 * column & 7) settled.push(row * 16 + column);
    }
  }
  expect(settled.sort((a, b) => a - b)).toEqual(final.slice().sort((a, b) => a - b));
});

async function viewReader() {
  const { source, signature } = prismProgram("view");
  const { instance } = await WebAssembly.instantiate(compile(source, signature).bytes);
  const { memory, run: view } = instance.exports;
  return (state, command) => {
    new Uint32Array(memory.buffer).set([state.length, 0, ...state]);
    return view(0, 0, 0, command);
  };
}

async function audioGame() {
  const view = await viewReader();
  const seed = 0x89ab_cdef;
  const { state, send, occupy, place } = start(seed);
  function audio(command, elapsed = 16) {
    send(command, elapsed, 0); // Only a new deal can replace the seed.
    const result = view(state, command);
    const [music, sfx, landing, cleared, dealSeed] = result.slice(18, 23);
    if (landing >= 0 || cleared) expect(result[0]).toBe(1);
    expect(dealSeed >>> 0).toBe(seed);
    return [music, sfx, landing, cleared];
  }
  return { state, audio, occupy, place };
}

test("gravity sounds on contact and chimes only when the line locks", async () => {
  const { state, audio, occupy, place } = await audioGame();
  occupy(39, [0, 1, 2, 7, 8, 9]);
  place(1, 0, 629); // One row above the gap.
  expect(audio(0, 999)).toEqual([1, 1, -1, 0]);
  expect(audio(0, 1)).toEqual([1, 1, 0, 0]);
  expect(audio(0, 498)).toEqual([1, 1, -1, 0]);
  expect(state[79]).toBe(0);
  expect(audio(0, 1)).toEqual([1, 1, -1, 1]);
  expect(state[79]).toBe(1);
  expect(audio(0)).toEqual([1, 1, -1, 0]);
});

test("a soft drop sounds once despite further inputs on the floor", async () => {
  const { state, audio, place } = await audioGame();
  place(7);
  state[82] = state[89] - 32;
  expect(audio(4)).toEqual([1, 1, -1, 0]);
  expect(audio(4)).toEqual([1, 1, 0, 0]);
  for (const command of [4, 1, 3, 0]) expect(audio(command)).toEqual([1, 1, -1, 0]);
  expect(audio(0, 484)).toEqual([1, 1, -1, 0]);
});

test("hard drops and clears respect effect settings independently of music", async () => {
  const { state, audio, occupy, place } = await audioGame();
  expect(audio(3)).toEqual([1, 1, -1, 0]);
  expect(audio(10)).toEqual([1, 1, -1, 0]);
  expect(audio(5)).toEqual([1, 1, 1, 0]); // Hard drop.
  expect(audio(0)).toEqual([1, 1, -1, 0]);
  expect(audio(14)).toEqual([0, 1, -1, 0]);
  state.fill(0, 0, 40);
  occupy(39, [0, 1, 2, 7, 8, 9]);
  place(1, 0, 645);
  expect(audio(5)).toEqual([0, 1, 1, 1]);
  expect(state[79]).toBe(1);
  expect(audio(0)).toEqual([0, 1, -1, 0]);
  expect(audio(16)).toEqual([0, 0, -1, 0]);
  expect(audio(14)).toEqual([1, 0, -1, 0]);
  occupy(39, [0, 1, 2, 7, 8, 9]);
  place(1, 0, 629);
  expect(audio(4)).toEqual([1, 0, -1, 0]);
  expect(audio(5)).toEqual([1, 0, -1, 0]);
  expect(state[79]).toBe(2);
  expect(audio(16)).toEqual([1, 1, -1, 0]);
  expect(audio(15)).toEqual([0, 0, -1, 0]);
  expect(audio(5)).toEqual([0, 0, -1, 0]);
});

test("a single clears only its row and ten lines advance the level", () => {
  const { state, send, place, occupy } = start();
  occupy(39, [0, 1, 2, 7, 8, 9]);
  occupy(38, [0], 5);
  state[79] = 9;
  place(1, 0, 645);
  send(5);
  expect(state[78]).toBe(100);
  expect(state[79]).toBe(10);
  expect(state[80]).toBe(2);
  expect(state[39]).toBe(5);
  expect(state[81]).toBe(1 << 19);
});

test("a vertical I clears four rows for 800 points", () => {
  const { state, send, place, occupy } = start();
  const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (const row of [36, 37, 38, 39]) occupy(row, nine);
  occupy(35, [9], 5);
  place(1, 1, 608);
  send(5);
  expect(state[78]).toBe(800);
  expect(state[79]).toBe(4);
  expect(state[95]).toBe(1);
  expect(state[39]).toBe(5 << 27);
  expect(state[81]).toBe(0b1111 << 16);
});

test("garbage queues only during play and saturates at one visible board", () => {
  const { state, send } = start();
  send(21, 2);
  expect(state[102]).toBe(0);
  send(6);
  const before = state.slice();
  send(21, 2);
  send(21, 3);
  before[102] = 5;
  expect(state).toEqual(before);
  send(6);
  send(21, 7);
  expect(state[102]).toBe(5);
  send(6);
  send(21, 0xffff_ffff);
  expect(state[102]).toBe(20);
  send(7);
  expect(state[102]).toBe(0);
});

test.each([[1, 0], [2, 1], [3, 2], [4, 4]])("%i cleared rows counter up to %i before attacking", async (count, damage) => {
  const view = await viewReader();
  for (const incoming of [0, 1, 4, 5]) {
    const { state, send, occupy, place } = start();
    for (let i = 0; i < count; i++) occupy(39 - i, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    place(1, 1, 608);
    send(21, incoming);
    expect(view(state, 21).slice(16, 18)).toEqual([incoming, 0]);
    send(5);
    const pending = Math.max(0, incoming - damage);
    expect(view(state, 5).slice(16, 18)).toEqual([pending, Math.max(0, damage - incoming)]);
    expect(state[79]).toBe(count);
    expect(state.slice(0, 40).every(row => row < 8)).toBe(true); // Only the vertical I can remain.
    send(0);
    expect(view(state, 0).slice(16, 18)).toEqual([pending, 0]);
    send(5);
    expect(state[102]).toBe(0);
  }
});

test("a non-clearing lock raises the well with seeded holes independent of the piece stream", () => {
  function raised(seed, randomPieces) {
    const game = start(seed, { randomPieces }), solo = start(seed, { randomPieces });
    for (const { send, occupy } of [game, solo]) {
      send(10);
      occupy(36, [0], 5);
    }
    game.send(21, 4);
    game.send(5);
    solo.send(5);
    const { state } = game;
    expect(state.slice(0, 36)).toEqual(solo.state.slice(4, 40));
    expect(state.slice(40, 44)).toEqual(solo.state.slice(40, 44)); // New active piece.
    expect(state.slice(48, 89)).toEqual(solo.state.slice(48, 89)); // Queue, hold, bag and RNG.
    expect(state[102]).toBe(0);
    const rows = state.slice(36, 40);
    for (const row of rows) {
      const cells = Array.from({ length: 10 }, (_, x) => row >> (3 * x) & 7);
      expect(cells.filter(cell => !cell)).toHaveLength(1);
    }
    return rows;
  }
  const first = raised(123, false);
  expect(raised(123, true)).toEqual(first);
  expect(raised(124, false)).not.toEqual(first);
});

test("garbage overflow ends play even away from the spawn columns", () => {
  const { state, send, occupy } = start();
  send(6);
  occupy(1, [9]);
  send(21, 2);
  expect(state[77]).toBe(1);
  send(5);
  expect(state[77]).toBe(3);
});

test("finishing a match freezes the winner's board until replay", () => {
  const { state, send } = start();
  send(5);
  const board = state.slice(0, 40), score = state[78];
  send(22);
  send(0, 1000);
  send(5);
  send(21, 4);
  expect(state[77]).toBe(3);
  expect(state.slice(0, 40)).toEqual(board);
  expect(state[78]).toBe(score);
  expect(state[102]).toBe(0);
  send(6);
  expect(state[77]).toBe(1);
  expect(state[78]).toBe(0);
});

test("back-to-back clears multiply the base score before the combo bonus", async () => {
  const { state, send, place, occupy } = start();
  for (let i = 0; i < 2; i++) {
    for (let row = 36; row < 40; row++) occupy(row, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    occupy(35, [9]);
    place(1, 1, 608);
    send(5);
  }
  expect(state[107]).toBe(4); // Back-to-back banner.
  expect(state[94]).toBe(2);
  const view = await viewReader();
  expect(view(state, 5).slice(23)).toEqual([4, 2]);
  expect(view(state, 23)[23]).toBe(-1); // No repeat on the opponent's turn.
  expect(state[78]).toBe(800 + 1200 + 50);
  expect(state[79]).toBe(8);
});

test("a three-corner T-spin scores 400 without clearing a row", () => {
  const { state, send, place, occupy } = start();
  occupy(38, [3, 5]);
  place(4, 0, 645);
  state[96] = 1;
  send(5);
  expect(state[78]).toBe(400);
  expect(state[107]).toBe(2); // Full spin without a clear.
  expect(state[79]).toBe(0);
});

test("lock delay waits 500 ms and pause freezes gravity", () => {
  const { state, send } = start();
  const piece = state[83];
  send(6);
  state[82] = state[89];
  send(0, 499);
  expect(state[83]).toBe(piece);
  send(6);
  const paused = state.slice();
  send(0, 1000);
  expect(state.slice(0, 90)).toEqual(paused.slice(0, 90));
  send(6);
  send(0, 1);
  expect(state[83]).not.toBe(piece);
  send(7);
  expect(state[77]).toBe(0);
  expect(state[78]).toBe(0);
  expect(state[79]).toBe(0);
});

test("the selected start level sets gravity and cannot change during play or after game over", () => {
  const { state, send } = start();
  send(11, 7);
  expect(state[80]).toBe(7);
  expect(state[77]).toBe(0);
  send(6);
  const origin = state[82];
  send(0, 189);
  expect(state[82]).toBe(origin);
  send(0, 1);
  expect(state[82]).toBe(origin + 16);
  send(11, 12);
  expect(state[80]).toBe(7);
  state[77] = 3;
  send(11, 12);
  expect(state[80]).toBe(7);
});

test("a paused jump changes only the level and restarts the gravity timer", () => {
  const { state, send } = start();
  send(11, 3);
  send(5);
  const queue = state.slice(48, 53);
  send(6);
  expect(state.slice(48, 53)).toEqual(queue);
  send(6);
  send(0, 500);
  send(6);
  expect(state[77]).toBe(2);
  expect(state[87]).toBe(500);
  const paused = state.slice(0, 99);
  for (const level of [2, 3, 20]) {
    send(11, level);
    expect(state.slice(0, 99)).toEqual(paused);
  }
  send(11, 19);
  paused[80] = 19;
  paused[87] = 0;
  expect(state.slice(0, 99)).toEqual(paused);
  send(6);
  send(0, 1);
  expect(state[82]).toBe(paused[82] + 16);
});

test("clears preserve the start level and advance a jumped level across ten rows", () => {
  const { state, send, place, occupy } = start();
  send(11, 7);
  occupy(39, [0, 1, 2, 7, 8, 9]);
  occupy(38, [0]);
  place(1, 0, 645);
  send(5);
  expect(state[79]).toBe(1);
  expect(state[80]).toBe(7);
  state[79] = 8;
  send(6);
  send(11, 12);
  expect(state[79]).toBe(8);
  expect(state[80]).toBe(12);
  send(6);
  for (const row of [36, 37, 38, 39]) occupy(row, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  place(1, 1, 608);
  send(5);
  expect(state[79]).toBe(12);
  expect(state[80]).toBe(13);
});

test("pause previews respect the current level and only take effect on resume", () => {
  const { state, send } = start();
  for (let i = 0; i < 20; i++) send(13);
  expect(state[80]).toBe(15);
  send(12);
  send(5);
  const board = state.slice(0, 40), score = state[78];
  send(8);
  send(12);
  expect(state[110]).toBe(14);
  for (let i = 0; i < 12; i++) send(13);
  expect(state[110]).toBe(19);
  expect(state[80]).toBe(14);
  send(20);
  expect(state[77]).toBe(1);
  expect(state[80]).toBe(14);
  send(8);
  expect(state[110]).toBe(14);
  for (let i = 0; i < 5; i++) send(13);
  send(12);
  send(6);
  expect(state[80]).toBe(18);
  expect(state[78]).toBe(score);
  expect(state.slice(0, 40)).toEqual(board);
  state[77] = 3;
  send(6);
  expect(state[77]).toBe(1);
  expect(state[80]).toBe(14);
  expect(state[78]).toBe(0);
});

test.each([[14, 1], [16, 2], [15, 3]])("mute mask from command %i survives restart and replay", (command, mask) => {
  const { state, send } = start();
  expect(state[111]).toBe(0);
  send(command);
  expect(state[77]).toBe(0);
  expect(state[111]).toBe(mask);
  send(7);
  expect(state[111]).toBe(mask);
  state[77] = 3;
  send(6);
  expect(state[111]).toBe(mask);
  send(6);
  send(14);
  send(16);
  expect(state[77]).toBe(2);
  expect(state[111]).toBe(mask ^ 3);
});

test("hard drop records the impact even without a visible ghost and pause freezes the shockwave", () => {
  const { state, send, place } = start(42, { showGhost: false });
  place(1, 0, 325);
  send(5);
  expect(state[105]).toBe(260);
  expect((state[106] & 65535) >> 4).toBe(39);
  send(0, 60);
  expect(state[105]).toBe(200);
  send(6);
  send(0, 200);
  expect(state[105]).toBe(200);
  send(6);
  send(0, 201);
  expect(state[105]).toBe(0);
});

function gestures() {
  const { source, signature } = prismProgram("gesture");
  const gesture = compile.callable(source, signature);
  return (dx, dy, { committed = false, release = false, left = false, elapsed = 50, next = 250, soft = 80 } = {}) =>
    gesture(dx, dy, 30, committed, release, left, elapsed, next, soft);
}

test("a Solo tap turns toward the starting half and a swipe only fires on release", () => {
  const move = gestures();
  expect(move(0, 0)).toEqual([23, 0, 0, 250]);
  expect(move(4, -5, { release: true })).toEqual([3, 1, 0, 0]);
  expect(move(-3, 5, { release: true, left: true })).toEqual([9, 1, 0, 0]);
  expect(move(5, 65)).toEqual([23, 0, 0, 0]);
  expect(move(5, 65, { release: true, next: 0 })).toEqual([5, 1, 0, 0]);
  expect(move(4, -70, { release: true, left: true })).toEqual([10, 1, 0, 0]);
  expect(move(8, 24, { release: true })).toEqual([23, 0, 0, 0]);
});

test("dragging disarms the hold timer and cannot end in a tap or drop", () => {
  const move = gestures();
  expect(move(64, 15)).toEqual([2, 2, 60, 0]);
  const drag = { committed: true, next: 0, elapsed: 450 };
  expect(move(-24, 0, drag)).toEqual([1, 1, -30, 0]);
  expect(move(0, 0, drag)).toEqual([23, 0, 0, 0]);
  expect(move(0, 0, { ...drag, release: true })).toEqual([23, 0, 0, 0]);
  expect(move(2, 90, { ...drag, release: true })).toEqual([23, 0, 0, 0]);
});

test("a long press soft drops on the configured beat and stops on release", () => {
  const move = gestures();
  expect(move(1, -2, { elapsed: 249 })).toEqual([23, 0, 0, 250]);
  expect(move(0, 0, { elapsed: 250 })).toEqual([4, 1, 0, 330]);
  expect(move(0, 0, { elapsed: 251, release: true })).toEqual([4, 1, 0, 0]);
  const held = { committed: true, next: 330, soft: 30 };
  expect(move(0, 0, { ...held, elapsed: 329 })).toEqual([23, 0, 0, 330]);
  expect(move(0, 0, { ...held, elapsed: 330 })).toEqual([4, 1, 0, 360]);
  expect(move(3, 12, { ...held, elapsed: 444 })).toEqual([4, 1, 0, 450]);
  expect(move(0, 0, { ...held, elapsed: 450, release: true })).toEqual([23, 0, 0, 0]);
  expect(move(0, 90, { ...held, elapsed: 500, release: true })).toEqual([23, 0, 0, 0]);
});
