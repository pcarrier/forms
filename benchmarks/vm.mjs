// Time STORM in Node, excluding parsing and snapshot creation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { example, runtime } from "../wat/harness.mjs";

const bytes = readFileSync(new URL("../wasm/storm.wasm", import.meta.url));
console.log("storm", bytes.length, "bytes,", gzipSync(bytes).length, "gzip");

for (const [name, batch] of [["factorial", 500], ["prng", 300], ["fibonacci", 1]]) {
  const vm = await runtime();
  vm.bootstrap();
  const program = "clear-data\n" + example(name);
  const times = [];
  let expected;
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < batch; j++) vm.recv(program);
    const start = performance.now();
    vm.advance();
    if (i >= 2) times.push((performance.now() - start) / batch);
    const [, status, , , error, , data] = vm.snapshot();
    assert.equal(status[1], "HALT", error[1]);
    expected ??= data;
    assert.deepEqual(data, expected, name);
  }
  times.sort((a, b) => a - b);
  console.log(name, "ms per run", ((times[4] + times[5]) / 2).toFixed(5));
}
