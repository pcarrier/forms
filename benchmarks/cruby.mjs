// node wat/build.mjs && node benchmarks/cruby.mjs
// Requires Node 24 and CRuby 3.1+ on PATH. Set RUBYOPT=--yjit to try YJIT.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import examples from "../src/examples.ts";
import { life, runtime } from "../wat/harness.mjs";

// Leave the definitions in scope and time only the calls in both languages.
function split(source, entry) {
  const i = source.lastIndexOf(entry);
  assert(i >= 0, entry);
  return [source.slice(0, i), source.slice(i)];
}

const prng = examples.prng.replace(/^locally \( /, "").replace(/\) drop$/, "drop");
const jobs = [
  ["factorial", 2000, ...split(examples.factorial.replace(/leave$/, ""), "#u64 20")],
  ["prng", 500, ...split(prng, "#u64 0 #u8 0")],
  ["fibonacci", 1, ...split(examples.fibonacci, "#u64 25")],
  ["life", 50],
];
const vm = await runtime();
const script = fileURLToPath(new URL("./cruby.rb", import.meta.url));
const ruby = spawn("ruby", [script], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: ruby.stdout })[Symbol.asyncIterator]();
async function readLine() {
  const { value, done } = await lines.next();
  if (done) throw Error("CRuby closed the benchmark stream");
  return value;
}

async function sampleRuby(name, batch, cells) {
  ruby.stdin.write(JSON.stringify([name, batch, cells]) + "\n");
  return JSON.parse(await readLine());
}

function prepare(name, batch, setup, call) {
  vm.vm.init();
  vm.bootstrap();
  if (name !== "life") {
    vm.recv(setup);
    vm.advance();
    vm.recv((call + "\n").repeat(batch));
    return;
  }
  vm.enableJS(1);
  vm.canvas();
  vm.recv(life);
  vm.frame();
  vm.frame();
  // Generation 2 already encodes the whole next board in insertion order.
  // Time the same 50 frame intervals as benchmarks/life.cjs, including JSON.
  const [, , { rects, labels, delay }] = JSON.parse(vm.frame());
  const { width, height, scale, generation, population } = Object.fromEntries(labels);
  assert.deepEqual([width, height, scale, generation, population, delay], ["128", "128", "4 px", "2", "406", 0]);
  return rects.filter(r => r[4] === "#ffffff" || r[4] === "#5599ff")
    .map(([x, y]) => y / 4 * 128 + x / 4);
}

function sampleForm(name, batch) {
  const start = process.hrtime.bigint();
  const frames = name === "life" ? Array.from({ length: batch }, () => vm.frame()) : vm.advance();
  const elapsed = Number(process.hrtime.bigint() - start);
  if (name === "life") return [elapsed, frames];
  const [, status, , , error, , data] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  return [elapsed, data.slice(1).map(([kind, value]) => {
    assert.equal(kind, 16); // U64
    return value;
  })];
}

function median(ns) {
  ns.sort((a, b) => a - b);
  return (ns[4] + ns[5]) / 2;
}

async function compare(name, batch, setup, call) {
  const watTimes = [], rubyTimes = [];
  for (let round = 0; round < 13; round++) {
    const cells = prepare(name, batch, setup, call);
    const [[wat, forms], [rb, values]] = round % 2
      ? [sampleForm(name, batch), await sampleRuby(name, batch, cells)]
      : [await sampleRuby(name, batch, cells), sampleForm(name, batch)].reverse();
    assert.deepEqual(forms, values, name);
    if (round >= 3) {
      watTimes.push(wat / batch);
      rubyTimes.push(rb / batch);
    }
  }
  const wat = median(watTimes), rb = median(rubyTimes);
  const rate = name === "life" ? ns => (1e9 / ns).toFixed(1) : ns => (ns / 1000).toFixed(3);
  console.log(name.padEnd(10), name === "life" ? "frames/s" : "µs/run  ",
    rate(wat).padStart(10), rate(rb).padStart(10), (rb / wat).toFixed(3).padStart(10) + "×");
}

try {
  console.log("Form/Wasm on Node", process.version, "·", await readLine());
  console.log("Median of 10 alternating samples after 3 warmups. Life includes JSON, no DOM.");
  console.log("Workload   Unit           Form      CRuby   Form/CRuby throughput");
  for (const job of jobs) await compare(...job);
} finally {
  ruby.stdin.end();
}
