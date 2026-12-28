// Compare the two web VMs in Node, timing advance() after parsing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { runtime } from "../wat/harness.mjs";
import examples from "../src/examples.ts";

const machines = [await runtime("nim"), await runtime("wat")];
for (const vm of machines) vm.bootstrap();
const median = xs => {
  const sorted = xs.slice().sort((a, b) => a - b);
  return (sorted[4] + sorted[5]) / 2;
};

for (const file of ["formicid", "storm"]) {
  const bytes = readFileSync(new URL("../wasm/" + file + ".wasm", import.meta.url));
  console.log(file, bytes.length, "bytes,", gzipSync(bytes).length, "gzip");
}

for (const [name, batch] of [["factorial", 500], ["prng", 300], ["fibonacci", 1]]) {
  const program = "clear-data\n" + examples[name];
  const times = [[], []];
  for (let i = 0; i < 12; i++) {
    for (const index of i % 2 ? [1, 0] : [0, 1]) {
      const vm = machines[index];
      for (let j = 0; j < batch; j++) vm.recv(program);
      const start = performance.now();
      vm.advance();
      if (i >= 2) times[index].push((performance.now() - start) / batch);
    }
    const [nim, wat] = machines.map(vm => vm.snapshot());
    assert.equal(nim[1][1], "HALT");
    assert.deepEqual(wat, nim);
  }
  const [nim, wat] = times.map(median);
  console.log(name, "ms per run", nim.toFixed(5), "Nim", wat.toFixed(5), "WAT", (nim / wat).toFixed(2) + "×");
}
