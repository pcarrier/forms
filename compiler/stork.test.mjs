import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cases } from "../wat/stork-cases.mjs";
import { runtime } from "../wat/harness.mjs";
import createVM, { floatText } from "../wat/runtime.js";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const template = readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));

function scalar(kind, value) {
  if (kind === 3) return [kind, value];
  return [kind, kind >= 48 ? floatText(value, 64 >> (kind - 48)) : String(value)];
}

function typedStack(program, raw, values, kinds) {
  const view = new DataView(program.exports.memory.buffer);
  return [11, ...kinds.map((kind, i) => {
    if (kind === 11) {
      const element = view.getUint32((raw[i] >>> 0) + 4, true) || 48;
      return [11, ...values[i].map(item => scalar(element, item))];
    }
    return scalar(kind, values[i]);
  })];
}

test("automatic compilation agrees with STORM on the STORK suite", async t => {
  const reference = await runtime();
  let typed = 0, mixed = 0, traps = 0;
  for (const [, source, , fault] of cases) {
    reference.vm.init();
    reference.bootstrap();
    reference.recv(source);
    reference.advance(100_000);
    const { bytes, resultKind, nativeRegions } = await compile.program(source, () => template);
    if (!resultKind) {
      const vm = await createVM(bytes);
      assert.equal(vm.runCompiled(), reference.vm.result(0), source);
      assert.deepEqual(JSON.parse(vm.displayVM(0)), reference.snapshot(), source);
      if (nativeRegions) mixed++;
      continue;
    }
    const program = instantiate(bytes, {}, resultKind);
    const { run, read } = program.prepare({}, { capacity: 65536 });
    if (fault) {
      assert.throws(run, WebAssembly.RuntimeError, source);
      traps++;
      continue;
    }
    const raw = run(), values = read(raw);
    const stack = Array.isArray(resultKind)
      ? typedStack(program, raw, values, resultKind)
      : typedStack(program, [raw], [values], [resultKind]);
    assert.deepEqual(stack, reference.snapshot()[6], source);
    typed++;
  }
  t.diagnostic(`${typed} of ${cases.filter(c => !c[3]).length} successful cases use standalone Wasm. ` +
    `${traps} faults trap in Wasm. ${mixed} linked cases contain native regions.`);
});
