import { readFileSync, writeFileSync } from "node:fs";
import { createCompiler } from "../../compiler/index.mjs";
import createVM from "../../wat/runtime.js";

// The browser needs only the typed game module and one set of generated shaders.
const read = file => readFileSync(new URL(file, import.meta.url));
const wasm = new URL("../../wasm/", import.meta.url);
const compile = createCompiler(read(new URL("compiler.wasm", wasm)));
const { bytes } = compile(String(read("game.stor")), {
  state: "u32[]", command: "u32", elapsed: "u32", seed: "u32",
});
writeFileSync(new URL("prism.wasm", wasm), bytes);

const vm = await createVM(read(new URL("storm.wasm", wasm)));
const program = ["shader", "vertex", "horizon", "fragment"]
  .map(name => read(name + ".stor")).join("\n");
for (const wgsl of [true, false]) {
  vm.init();
  vm.recv(0, 0, `${read("../stork.stor")}\n{ wgsl ${wgsl ? "#t" : "#f"} } enter\n${program}`);
  vm.advance(0, 1_000_000);
  const [status, error, stack] = JSON.parse(vm.result(0));
  if (status[1] !== "HALT" || stack.length !== 3 || stack[1][0] !== 9 || stack[2][0] !== 9) {
    throw Error("Prism shader generation failed: " + (error[1] ?? status[1]));
  }
  if (wgsl) {
    writeFileSync(new URL("prism.wgsl", wasm), stack[1][1] + stack[2][1]);
  } else {
    writeFileSync(new URL("prism.vert", wasm), stack[1][1]);
    writeFileSync(new URL("prism.frag", wasm), stack[2][1]);
  }
}
