import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runtime } from "../wat/harness.mjs";
import { tones, words, decode } from "../benchmarks/vms/workloads.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function measure(job, signature, inputs) {
  const startup = [], compiled = [], interpreted = [];
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(`{ ${job.bindings} run ( ${job.form} ) } enter`);
  vm.advance();
  assert.equal(vm.vm.error(), "");

  let bytes, resultKind;
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    ({ bytes, resultKind } = compile(job.form, signature));
    startup.push(performance.now() - start);
  }
  const { run, read } = instantiate(bytes, signature, resultKind).prepare(inputs);
  function timeVM() {
    vm.recv("clear-data run");
    const start = performance.now();
    vm.advance();
    const ms = performance.now() - start;
    const [, status, , , error, , stack] = vm.snapshot();
    assert.equal(status[1], "HALT", error[1]);
    assert.equal(stack.length, 2);
    job.check(decode(stack[1]));
    return ms;
  }
  function timeCompiled() {
    const start = performance.now();
    const result = run();
    const ms = performance.now() - start;
    job.check(read(result));
    return ms;
  }
  for (let i = 0; i < 150; i++) {
    if (i % 2) interpreted.push(timeVM());
    compiled.push(timeCompiled());
    if (!(i % 2)) interpreted.push(timeVM());
  }
  const a = median(interpreted.slice(30)), b = median(compiled.slice(30));
  console.log(job.name);
  console.log(`  compile ${median(startup).toFixed(3)} ms, output ${bytes.length} bytes`);
  console.log(`  STORM ${a.toFixed(5)} ms, compiled ${b.toFixed(5)} ms (${(a / b).toFixed(1)}x)`);
}

const audio = tones(), text = words();
await measure(audio, { samples: "f64[]", count: "u32", coefficients: "f64[]", bands: "u32" },
  { ...audio.input, count: audio.input.samples.length, bands: audio.input.coefficients.length });
await measure(text, { words: "str[]", count: "u32" }, { ...text.input, count: text.input.words.length });
