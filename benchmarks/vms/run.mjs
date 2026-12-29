import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { runtime } from "../../wat/harness.mjs";
import { decode, tones, words } from "./workloads.mjs";

const [checkout, jssModule, binary, previous] = process.argv.slice(2);
if (!binary) throw Error("Usage: pnpm exec node benchmarks/vms/run.mjs <Nim STORM checkout> <JSS dist/node.js> <native executable> [previous WAT checkout]");
const batch = Number(process.env.BATCH ?? 8);
assert.ok(Number.isSafeInteger(batch) && batch > 0);
const warmups = 10, rounds = 40;
const { createSandbox } = await import(pathToFileURL(jssModule));

// The original Emscripten build targets a browser worker. Supply its Wasm
// directly and capture the message that would update the playground.
async function nimStorm() {
  const root = pathToFileURL(checkout + "/");
  const { default: create } = await import(new URL("wasm/formicid.js", root));
  const wasm = new WebAssembly.Module(readFileSync(new URL("wasm/formicid.wasm", root)));
  let snapshot;
  globalThis.self = { postMessage(message) {
    if (message) snapshot = JSON.parse(message.slice("window.$ui(".length, -1));
  } };
  const mod = await create({
    instantiateWasm(imports, receive) { receive(new WebAssembly.Instance(wasm, imports)); },
  });
  const recv = mod.cwrap("recv", null, ["number", "number", "string"]);
  return {
    recv: text => recv(0, 0, text),
    advance: () => mod._advance(0, -1),
    snapshot() {
      snapshot = undefined;
      mod._displayVM(0);
      return snapshot;
    },
    bootstrap() {
      this.recv(readFileSync(new URL("src/stork.stor", root), "utf8"));
      this.advance();
    },
  };
}

function formDriver(vm, job, runs) {
  vm.bootstrap();
  vm.recv(`{ ${job.bindings} run ( ${job.form} ) } enter`);
  vm.advance();
  const calls = "run ".repeat(runs);
  return () => {
    vm.recv("clear-data");
    vm.advance();
    vm.recv(calls);
    const start = performance.now();
    vm.advance();
    const ms = performance.now() - start;
    const [, status, , , error, , stack, stream] = vm.snapshot();
    assert.equal(status[1], "HALT", error[1]);
    assert.deepEqual(stream, [11]);
    assert.equal(stack.length, runs + 1);
    for (const item of stack.slice(1)) job.check(decode(item));
    return ms / runs;
  };
}

async function benchmark(job) {
  console.log(job.name);
  const box = await createSandbox({ execution: "inline", timeoutMs: 30000 });
  const native = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: native.stdout })[Symbol.asyncIterator]();
  try {
    const input = JSON.stringify(job.input);
    await box.evaluate(`const data = ${input};
      const compute = ${job.js};
      let answers;
      function run() {
        answers = [];
        for (let i = 0; i < ${batch}; i++) answers.push(compute(data));
      }
      function takeAnswers() {
        const results = answers;
        answers = undefined;
        return results;
      }`);
    const drivers = {
      STORM: formDriver(await runtime(), job, batch),
      "Nim STORM": formDriver(await nimStorm(), job, 1),
      async JSS() {
        const start = performance.now();
        await box.call("run", []);
        const ms = performance.now() - start;
        const results = await box.call("takeAnswers", []);
        assert.equal(results.length, batch);
        for (const result of results) job.check(result);
        return ms / batch;
      },
      async "Native Nim"() {
        native.stdin.write(input + "\n");
        const line = await lines.next();
        assert.ok(!line.done, "Nim process exited early");
        const { ms, result } = JSON.parse(line.value);
        job.check(result);
        return ms;
      },
    };
    if (previous) {
      const harness = await import(pathToFileURL(previous + "/wat/harness.mjs"));
      drivers["Prior WAT"] = formDriver(await harness.runtime(), job, batch);
    }
    const names = Object.keys(drivers);
    const times = Object.fromEntries(names.map(name => [name, []]));
    // Rotate the starting engine so each gets the same number of turns in each position.
    for (let i = -warmups; i < rounds; ++i) {
      for (const name of names) {
        const ms = await drivers[name]();
        assert.ok(ms > 0 && Number.isFinite(ms));
        if (i >= 0) times[name].push(ms);
      }
      names.push(names.shift());
    }
    for (const [name, values] of Object.entries(times)) {
      if (process.env.RAW) console.log(name, JSON.stringify(values));
      values.sort((a, b) => a - b);
      const q = p => {
        const i = (values.length - 1) * p;
        const lo = values[Math.floor(i)], hi = values[Math.ceil(i)];
        return (lo + (hi - lo) * (i % 1)).toFixed(5);
      };
      console.log(`${name.padEnd(12)} ${q(0.5)} ms [${q(0.25)}, ${q(0.75)}]`);
    }
  } finally {
    native.stdin.end();
    await box.dispose();
  }
}

console.log(process.version, `· ms/job · median [Q1, Q3] · ${warmups} warmups + ${rounds} timed rounds · WAT/JSS batch ${batch}`);
for (const job of [words(), tones()]) await benchmark(job);
