// Run from the repository with pnpm exec node benchmarks/persistent/run.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check } from "./check.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "../..");
const revision = "9ab7239b309e4a934faf93aa51762d2caea8ca5b";
const read = path => execFileSync("git", ["show", revision + ":" + path], { cwd: root, encoding: "utf8" });
const stork = read("src/stork.stor");
const life = read("public/life.stor");
const stats = process.argv.includes("--stats");

// Use production flags in a scratch directory. Keep the checkout and its
// generated wasm intact. Each patch builds on the previous variant.
async function builds() {
  const dir = mkdtempSync(join(tmpdir(), "storm-"));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: dir, stdio: "inherit" });
  const result = [];
  try {
    const input = execFileSync("git", ["archive", revision, "wat", "src", "public", "package.json"],
      { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    execFileSync("tar", ["-xf", "-"], { cwd: dir, input });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
    if (stats) run("git", "apply", "--no-index", join(here, "counters.patch"));
    const { default: createVM } = await import(pathToFileURL(join(dir, "wat/runtime.js")));
    for (const name of ["stock", "bulk", "pages"]) {
      if (name !== "stock") run("git", "apply", "--no-index", join(here, name + ".patch"));
      console.log(name);
      run(process.execPath, "wat/build.mjs");
      run(process.execPath, "--test", "--test-reporter=dot", "wat/test*.mjs");
      const bytes = readFileSync(join(dir, "wasm/storm.wasm"));
      await check(bytes, createVM, stork);
      result.push(await createVM(bytes, () => {}));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return result;
}

// Mirror the Beats notebook's input in src/beats/score.ts and tests/beats.test.js.
function techno() {
  const source = name => read("src/beats/" + name + ".stor").trim();
  const parts = name => source(name).split(/\n\n+/);
  const blocks = [...parts("library"), ...parts("sound"), source("perform"), ...parts("plots"), ...parts("techno")];
  const sources = blocks.map(code => JSON.stringify("[ " + code + " ]")).join("\n");
  return `${stork}\n{ bar #u32 0 inspecting #f blocks [ ${sources} ] } %8\n${source("notebook")}`;
}

// Counters are compiled in a separate run. Read them before collecting
// snapshots, which allocate their own buffers on the VM heap.
function measure(vm, batch, run) {
  const before = vm.stats?.();
  const start = performance.now();
  const output = run();
  const ms = (performance.now() - start) / batch;
  if (!stats) return { ms, output };
  const [end, collections] = vm.stats();
  return { output, bytes: ((end - before[0]) >>> 0) / batch, gc: collections - before[1] };
}

function program(name, code, batch = 1, setup = stork, inspect = "") {
  const input = setup ? ("clear-data\n" + code + "\n").repeat(batch) : code;
  return { name, batch, sample(vm) {
    vm.init();
    if (setup) {
      vm.recv(0, 0, setup);
      vm.advance(0, -1);
    }
    vm.recv(0, 0, input);
    const result = measure(vm, batch, () => vm.advance(0, -1));
    if (inspect) {
      vm.collect();
      vm.recv(0, 0, inspect);
      vm.advance(0, -1);
    }
    const output = vm.displayVM(0);
    const [, status, , , error] = JSON.parse(output);
    assert.equal(status[1], "HALT", error[1]);
    return { ...result, output };
  } };
}

function frame(vm) {
  for (let i = 0; i < 50; i++) {
    const packet = vm.nextFrame();
    if (packet) return packet;
  }
  throw Error("No Life frame after 25 million steps");
}

const generations = { name: "Life frame", batch: 50, sample(vm) {
  vm.init();
  vm.enableCanvas();
  vm.enableJavaScript(1);
  vm.recv(0, 0, stork + "\n" + life);
  for (let i = 0; i < 3; i++) frame(vm);
  const result = measure(vm, this.batch, () => Array.from({ length: this.batch }, () => frame(vm)));
  for (const [i, packet] of result.output.entries()) {
    const [status, error, { labels }] = JSON.parse(packet);
    assert.equal(status, "YIELDED", error);
    assert.equal(Object.fromEntries(labels).generation, String(i + 3));
  }
  return result;
} };

const jobs = [
  ...[["factorial", 500], ["prng", 300], ["fibonacci", 1], ["fizzbuzz", 50]].map(
    ([name, batch]) => program(name, read("src/examples/" + name + ".stor"), batch)),
  generations,
  program("Beats techno", techno(), 1, ""),
];
for (const n of [64, 256, 1024, 4096]) {
  const vector = "[ " + "#u8 1 ".repeat(n) + "]";
  jobs.push(program("Stork map " + n, vector + " [ #u8 1 + ] map", 4096 / n));
}

// Read the previous value through an alias on every increment. Keep the
// original and final versions on the stack. The blind writes skip that read.
for (const kind of ["vector", "map"]) {
  const n = 4096;
  const items = Array.from({ length: n }, (_, i) => (kind === "map" ? "#u32 " + i + " " : "") + "#u32 0");
  const collection = kind === "map" ? "{ " + items.join(" ") + " }" : "[ " + items.join(" ") + " ]";
  for (const shared of [false, true]) {
    const value = shared ? "over over get #u32 1 +" : "#u32 1";
    jobs.push(program(kind + (shared ? " increment" : " fill"), `
      ${collection} dup #u32 0
      [ dup #u32 ${n} < ] [ swap over ${value} set swap #u32 1 + ] while drop`));
  }
  // Keep the original and all 256 successors live. After timing, force GC
  // and check the boundary between the modified prefix and untouched suffix
  // of each version without serializing millions of repeated elements.
  const keys = Array.from({ length: 256 }, (_, i) => i);
  const edits = keys.map(i => `dup #u32 ${i} #u32 1 set`);
  const checks = keys.reverse().map(i => `
    dup #u32 ${i} get #u32 1 = ! [ "lost update" fault ] when
    #u32 ${i + 1} get #u32 0 = ! [ "changed older version" fault ] when`);
  jobs.push(program(kind + " history", collection + " " + edits.join(" "), 1, stork, checks.join(" ")));
}

function median(xs) {
  const sorted = xs.toSorted((a, b) => a - b);
  return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}

const vms = await builds();
const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1], [1, 0, 2]];
console.log(process.version, process.versions.v8, cpus()[0].model);
if (stats) {
  console.log("Allocated bytes per run / collections per batch");
  console.log("Workload                     stock              bulk             pages");
} else {
  console.log("Median milliseconds per run, 12 samples after 6 warmups. Speedups greater than 1 are faster.");
  console.log("Workload            stock      bulk     pages  stock/pages  bulk/pages");
}
for (const job of jobs) {
  if (stats) {
    const results = vms.map(vm => job.sample(vm));
    for (const { output } of results) assert.deepEqual(output, results[0].output, job.name);
    console.log(job.name.padEnd(16), ...results.map(({ bytes, gc }) => (Math.round(bytes) + " / " + gc).padStart(17)));
    continue;
  }
  const times = vms.map(() => []);
  let expected;
  for (let round = 0; round < 18; round++) {
    for (const index of orders[round % orders.length]) {
      const { ms, output } = job.sample(vms[index]);
      expected ??= output;
      assert.deepEqual(output, expected, job.name);
      if (round >= 6) times[index].push(ms);
    }
  }
  const [stock, bulk, pages] = times.map(median);
  console.log(job.name.padEnd(16), ...[stock, bulk, pages].map(n => n.toFixed(5).padStart(9)),
    ...[stock / pages, bulk / pages].map(n => n.toFixed(3).padStart(10) + "×"));
  if (process.argv.includes("--raw")) console.log(JSON.stringify({ job: job.name, batch: job.batch, times }));
}
