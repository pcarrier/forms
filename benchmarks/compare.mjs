// pnpm exec node benchmarks/compare.mjs /path/to/other/built/checkout
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function answer(vm) {
  const [, status, , , error, , stack, stream] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  assert.deepEqual(stream, [11]);
  return stack;
}

// Generate the same input as the Beats editor. Each build uses its own
// Stork and music library. Only execution of the resulting bar is timed.
async function bar(dir, { runtime, stork }, piece) {
  const source = name => readFileSync(new URL("src/beats/" + name + ".stor", dir), "utf8").trim();
  const parts = name => source(name).split(/\n\n+/);
  const vocals = existsSync(new URL("src/beats/lyrics.stor", dir));
  const controls = vocals ? source("../plot/sliders") + "\n" : "";
  const lines = [stork, controls + source("notebook"), ...parts("library"), ...parts("sound"),
    source("perform"), ...parts("plots"), ...(vocals ? parts("lyrics") : []), ...parts(piece)];
  const editor = await runtime();
  editor.bootstrap();
  editor.recv(source("workspace"));
  const input = JSON.stringify({ lines, bar: 0, inspecting: false });
  // Older workspaces parsed a JSON string inside editor-input.
  if (editor.vm.recvJSON) editor.vm.recvJSON(0, input);
  else editor.recv(JSON.stringify(input));
  editor.recv("editor-input compile leave");
  editor.advance();
  const [, [kind, code]] = answer(editor);
  assert.equal(kind, 9);
  return code;
}

async function workloads(dir) {
  const harness = await import(new URL("wat/harness.mjs", dir));
  const vm = await harness.runtime();
  const jobs = new Map();
  function program(name, code, batch = 1, bootstrap = true, inspect = "") {
    const input = (bootstrap ? "clear-data\n" + code + "\n" : code).repeat(batch);
    jobs.set(name, () => {
      vm.vm.init();
      if (bootstrap) vm.bootstrap();
      vm.recv(input);
      const start = performance.now();
      vm.advance();
      const elapsed = (performance.now() - start) / batch;
      if (inspect) {
        vm.vm.collect();
        vm.recv(inspect);
        vm.advance();
      }
      return [elapsed, answer(vm)];
    });
  }

  for (const [name, batch] of [["factorial", 500], ["prng", 300], ["fibonacci", 1], ["fizzbuzz", 50]]) {
    program(name, harness.example(name), batch);
  }
  // Time resolution separately from parsing. Keep the final binding on the
  // stack so each case checks its answer as well as the interpreter status.
  const reads = name => (name + " %48 ").repeat(128);
  const scope = "{ value #u8 1 total #u8 2 } %8 ";
  const nested = "{ x #u8 0 } %8 ".repeat(32);
  program("many sites", scope + nested + reads("value").repeat(128) + "value");
  // The old cache grouped 'value' with the loop index 'i', but not 'total'.
  program("hot loop", scope + `#u32 256 [ ${reads("total")} ] each-index total`);
  program("colliding names", scope + `#u32 256 [ ${reads("value")} ] each-index value`);
  program("shadow / restore", scope + nested +
    `#u32 4096 [ { value #u8 2 } %8 value %48 %9 value %48 ] each-index value`);
  const wide = Array.from({ length: 1024 }, (_, i) => `v${i} #u32 ${i}`).join(" ");
  program("wide scopes", `#u32 0 #u32 1024 [ { ${wide} } %8 v1000 + %9 ] each-index`);
  // Time the complete host round trip, including UTF-8 transfer in both
  // directions. Keep input generation and comparison outside the interval.
  if (vm.vm.recvJSON && vm.vm.result) {
    const input = JSON.stringify(Array.from({ length: 1000 }, (_, i) => i / 53));
    jobs.set("JSON round trip", () => {
      vm.vm.init();
      const start = performance.now();
      let packet;
      if (vm.vm.runJSON) packet = vm.vm.runJSON("", input, -1);
      else {
        vm.vm.recvJSON(0, input);
        vm.advance();
        packet = vm.vm.result(0);
      }
      const result = JSON.parse(packet);
      const elapsed = performance.now() - start;
      assert.equal(result[0][1], "HALT", result[1][1]);
      assert.equal(result[2][1].length, 1001);
      return [elapsed, result];
    });
  }
  jobs.set("Life frame", () => {
    vm.vm.init();
    vm.bootstrap();
    vm.enableJS(1);
    vm.canvas();
    vm.recv(harness.life);
    for (let i = 0; i < 3; i++) vm.frame();
    const start = performance.now();
    const frames = Array.from({ length: 50 }, () => vm.frame());
    const elapsed = (performance.now() - start) / frames.length;
    for (const [i, packet] of frames.entries()) {
      const [status, error, { labels }] = JSON.parse(packet);
      assert.equal(status, "YIELDED", error);
      assert.equal(Object.fromEntries(labels).generation, String(i + 3));
    }
    return [elapsed, frames];
  });
  for (const piece of ["techno", "jam", "drone"]) {
    if (existsSync(new URL("src/beats/" + piece + ".stor", dir))) {
      program("Beats " + piece, await bar(dir, harness, piece), 1, false);
    }
  }
  for (const n of [64, 256, 1024, 4096]) {
    program("Stork map " + n, "[ " + "#u8 1 ".repeat(n) + "] [ #u8 1 + ] map", 4096 / n);
  }

  for (const kind of ["vector", "map"]) {
    const n = 4096;
    const items = Array.from({ length: n }, (_, i) => (kind === "map" ? "#u32 " + i + " " : "") + "#u32 0");
    const collection = kind === "map" ? "{ " + items.join(" ") + " }" : "[ " + items.join(" ") + " ]";
    // Keep the original. Increment reads through a second reference before
    // every write, whereas fill only writes. Both should leave all ones.
    for (const op of ["fill", "increment"]) {
      const value = op === "increment" ? "over over get #u32 1 +" : "#u32 1";
      program(kind + " " + op, `
        ${collection} dup #u32 0
        [ dup #u32 ${n} < ] [ swap over ${value} set swap #u32 1 + ] while drop`);
    }
    // Keep 257 versions live. Check the last edited and first untouched
    // value of each successor after collection, outside the timed interval.
    const keys = Array.from({ length: 256 }, (_, i) => i);
    const edits = keys.map(i => `dup #u32 ${i} #u32 1 set`);
    const checks = keys.reverse().map(i => `
      dup #u32 ${i} get #u32 1 = ! [ "lost update" fault ] when
      #u32 ${i + 1} get #u32 0 = ! [ "changed older version" fault ] when`);
    program(kind + " history", collection + " " + edits.join(" "), 1, true, checks.join(" "));
  }
  return jobs;
}

function median(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return (sorted[5] + sorted[6]) / 2;
}

if (!process.argv[2]) throw Error("Supply the path to a built baseline checkout");
const before = await workloads(pathToFileURL(resolve(process.argv[2]) + "/"));
const after = await workloads(new URL("../", import.meta.url));
console.log("Node", process.version, "· ms/run · median of 12 alternating samples after 6 warmups");
console.log("Workload              before       after     speedup");
for (const [name, baseline] of before) {
  const current = after.get(name);
  if (!current) continue;
  const original = [], changed = [];
  for (let round = 0; round < 18; round++) {
    const [[a, expected], [b, result]] = round % 2
      ? [current(), baseline()].reverse() : [baseline(), current()];
    assert.deepEqual(result, expected, name);
    if (round >= 6) {
      original.push(a);
      changed.push(b);
    }
  }
  const a = median(original), b = median(changed);
  console.log(name.padEnd(17), a.toFixed(5).padStart(11), b.toFixed(5).padStart(11),
    (a / b).toFixed(2).padStart(10) + "×");
  if (process.argv.includes("--raw")) console.log(JSON.stringify({ name, original, changed }));
}
