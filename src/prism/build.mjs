import { readFileSync, writeFileSync } from "node:fs";
import { bundleFunctions } from "../../compiler/bundle.mjs";
import { createCompiler } from "../../compiler/index.mjs";
import createVM from "../../wat/runtime.js";
import { unpack } from "../sap.ts";
import { soundtrack } from "./soundtrack.ts";

const source = path => readFileSync("src/" + path, "utf8");
const program = name => source("prism/" + name + ".stor");

// Tests compile the same sources and signatures as the shipped module.
const signatures = {
  game: {
    state: "u32[]", command: "u32", elapsed: "u32", seed: "u32",
    "show-ghost": "bool", "preview-count": "u32", "random-pieces": "bool", "allow-hold": "bool",
  },
  gamepad: { history: "u32[]", mode: "u32", buttons: "u32", x: "f64", y: "f64", now: "u32" },
  layout: { rects: "f64[]", ratio: "f64" },
  frame: { mode: "u32", now: "u32", previous: "u32", rendered: "u32", dirty: "bool", reduced: "bool" },
  view: { state: "u32[]", command: "u32" },
  transport: { offsets: "f64[]", duration: "f64", now: "f64", start: "f64", index: "u32" },
};

function withState(name) {
  return [program("state"), "enter commands enter", program(name), "leave leave"].join("\n");
}

export function prismProgram(name) {
  const source = name === "layout" || name === "transport" ? program(name) : withState(name);
  return { source, signature: signatures[name] };
}

export async function buildPrism() {
  const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
  const { game, ...functions } = Object.fromEntries(Object.keys(signatures).map(name => {
    const { source, signature } = prismProgram(name);
    return [name, compile(source, signature).bytes];
  }));

  // Evaluate static Form programs once. Keep their results alongside the
  // executable code so the browser can read only the sections it needs.
  const storm = readFileSync("wasm/storm.wasm");
  const vm = await createVM(storm);
  const stork = source("stork.stor");
  function evaluate(code) {
    vm.init();
    vm.recv(0, 0, stork + "\n" + code);
    vm.advance(0, 1_000_000);
    const [status, error, stack] = JSON.parse(vm.result(0));
    if (status[1] !== "HALT") throw Error("Prism build failed: " + (error[1] ?? status[1]));
    return unpack(stack, true);
  }
  const shaders = [program("state"), "enter", program("shader"), program("vertex"),
    program("horizon"), program("fragment")].join("\n");
  const [vertex, fragment] = evaluate("{ wgsl #f } enter\n" + shaders);
  const wgsl = evaluate("{ wgsl #t } enter\n" + shaders).join("");
  const [keys, order, personal, commands] = evaluate(withState("controls"));
  const sections = {
    "prism.wgsl": Buffer.from(wgsl),
    "prism.vert": Buffer.from(vertex),
    "prism.frag": Buffer.from(fragment),
    "prism.controls": Buffer.from(JSON.stringify({ keys, order, personal, commands })),
    "prism.music": Buffer.from(JSON.stringify(await soundtrack(storm, source))),
  };
  writeFileSync("wasm/prism.wasm", bundleFunctions(game, functions, sections));
}
