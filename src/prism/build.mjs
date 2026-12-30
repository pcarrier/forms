import { readFileSync, writeFileSync } from "node:fs";
import { bundleFunctions } from "../../compiler/bundle.mjs";
import { createCompiler } from "../../compiler/index.mjs";
import createVM from "../../wat/runtime.js";
import { unpack } from "../sap.ts";
import { soundtrack, pack } from "./soundtrack.ts";

const source = path => readFileSync("src/" + path, "utf8");
const program = name => source("prism/" + name + ".stor");

// Tests compile the same sources and signatures as the shipped module.
const signatures = {
  game: {
    state: "u32[]", command: "u32", elapsed: "u32", seed: "u32",
    "show-ghost": "bool", "preview-count": "u32", "random-pieces": "bool", "allow-hold": "bool",
  },
  viewport: { width: "u32", players: "u32" },
  room: { index: "u32", last: "u32" },
  mixer: { "old-song": "f64", "old-sfx": "f64", song: "f64", sfx: "f64" },
  link: { rules: "u32[]", state: "u32[]", action: "u32" },
  events: { rules: "u32[]", state: "u32[]", command: "u32", previous: "u32", published: "u32", opened: "bool" },
  settings: { rules: "u32[]", draft: "u32[]", state: "u32[]", action: "u32", entropy: "u32" },
  panel: { rules: "u32[]", draft: "u32[]", state: "u32[]", pads: "u32", controller: "bool" },
  menu: { command: "u32", mode: "u32", row: "u32", rows: "u32", choice: "u32", width: "u32" },
  decimal: { digits: "u32[]" },
  volume: { remembered: "u32", amount: "u32", enabled: "bool", restoring: "bool" },
  turn: { state: "u32[]", command: "u32", value: "u32", targets: "u32", pads: "u32", duel: "bool", "allow-hold": "bool" },
  resolve: { state: "u32[]", other: "u32[]", first: "u32", second: "u32", duel: "bool", previous: "u32" },
  devices: { "old-one": "u32", "old-two": "u32", one: "u32", two: "u32", duel: "bool", mode: "u32", menu: "bool" },
  buttons: { one: "u32", two: "u32", previous: "u32", mode: "u32", opened: "bool", menu: "bool" },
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
  const source = ["layout", "transport", "mixer", "room"].includes(name) ? program(name) : withState(name);
  return { source, signature: signatures[name] };
}

// Preserve the GLSL version directive, token boundaries and separate signs.
function shader(text) {
  return Buffer.from(text.replace(/#.*\n|\s+/g, (space, i) => {
    if (space.startsWith("#")) return space;
    const left = text[i - 1], right = text[i + space.length];
    return /[\w.)]/.test(left) && /[\w.]/.test(right) || /[+-]/.test(left) && left === right ? " " : "";
  }));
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
  const [keys, commands, fields, labels, shortcuts] = evaluate(withState("controls"));
  const room = new WebAssembly.Instance(new WebAssembly.Module(functions.room)).exports.run;
  const sections = {
    "prism.wgsl": shader(wgsl),
    "prism.vert": shader(vertex),
    "prism.frag": shader(fragment),
    "prism.controls": Buffer.from(JSON.stringify({ keys, commands, fields, labels, shortcuts })),
    "prism.music": Buffer.from(JSON.stringify(pack(await soundtrack(storm, source), room))),
  };
  const bindings = evaluate(withState("dispatch")).join("");
  writeFileSync("wasm/prism.wasm", bundleFunctions(game, functions, sections, bindings));
}
