import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { life, runtime } from "../../wat/harness.mjs";
import { decode, tones, words } from "./workloads.mjs";

// Each job starts with its own instance. Wasm memory only grows, so reading
// the capacity before checking results excludes the cost of serializing them.
const paths = process.argv.slice(2);
const workloads = [tones(), words()];
for (const path of paths.length ? paths : ["wasm/storm.wasm"]) {
  const bytes = readFileSync(path);
  console.log(path, "· KiB of Wasm linear memory");
  console.log("Workload            First   After 32   Live heap");
  for (const job of ["STORK", ...workloads, "Life"]) {
    const m = await runtime(bytes);
    m.bootstrap();
    if (job === "Life") {
      m.enableJS(1);
      m.canvas();
      m.recv(life);
    } else if (job.form) {
      m.recv(`{ ${job.bindings} run ( ${job.form} ) } enter`);
      m.advance();
    }
    let first;
    for (let i = 0; i < 32; i++) {
      if (job === "Life") m.frame();
      else if (job.form) {
        m.recv("clear-data run");
        m.advance();
      }
      assert.equal(m.vm.error(), "");
      first ??= m.vm.memoryUsage().linear;
      if (job === "STORK") break;
    }
    const { linear } = m.vm.memoryUsage();
    m.vm.collect();
    const { heap } = m.vm.memoryUsage();
    const name = job.name?.split(" ")[0] ?? job;
    console.log(name.padEnd(16), ...[first, linear, heap].map(n => (n / 1024).toFixed(2).padStart(10)));
    if (job.form) {
      const [, status, , , , , stack] = m.snapshot();
      assert.equal(status[1], "HALT");
      assert.equal(stack.length, 2);
      job.check(decode(stack[1]));
    }
  }
}
