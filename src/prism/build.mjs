import { readFileSync, writeFileSync } from "node:fs";
import { bundleFunctions } from "../../compiler/bundle.mjs";
import { createCompiler } from "../../compiler/index.mjs";
import createVM from "../../wat/runtime.js";
import { unpack } from "../sap.ts";
import { soundtrack, encode } from "./soundtrack.ts";

const source = path => readFileSync("src/" + path, "utf8");
const program = name => source("prism/" + name + ".stor");

// Tests compile the same sources and signatures as the shipped module.
const signatures = {
  game: {
    state: "u32[]", command: "u32", elapsed: "u32", seed: "u32",
    "show-ghost": "bool", "preview-count": "u32", "random-pieces": "bool", "allow-hold": "bool",
  },
  viewport: { width: "u32", players: "u32" },
  room: { index: "u32" },
  noise: { length: "u32", index: "u32" },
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
  gamepad: { history: "u32[]", mode: "u32", buttons: "u32", x: "f64", y: "f64", now: "u32",
    das: "u32", arr: "u32", soft: "u32", repeating: "bool" },
  layout: { rects: "f64[]", ratio: "f64" },
  frame: { mode: "u32", now: "u32", previous: "u32", rendered: "u32", dirty: "bool", reduced: "bool" },
  view: { state: "u32[]", command: "u32" },
  series: { format: "u32", first: "u32", second: "u32", winner: "u32", reset: "bool" },
  gesture: { dx: "f64", dy: "f64", cell: "f64", committed: "bool", release: "bool",
    "left-half": "bool", elapsed: "u32", "next-row": "u32", soft: "u32" },
  intensity: { state: "u32[]", other: "u32[]", duel: "bool" },
  sequence: { score: "u32[]", step: "u32", part: "u32", speed: "u32", danger: "bool" },
  transport: { score: "u32[]", now: "f64", start: "f64", index: "u32" },
};

function withState(name) {
  return [program("state"), "enter commands enter", program(name), "leave leave"].join("\n");
}

export function prismProgram(name) {
  const source = ["layout", "sequence", "transport", "mixer", "room", "noise"].includes(name) ? program(name) : withState(name);
  return { source, signature: signatures[name] };
}

// Use the combined WGSL stages to name locals consistently in both languages.
// Locals in disjoint scopes can share a letter. Reserve existing short names.
function shaders(...stages) {
  const text = stages.join("\n");
  const uses = new Map(), conflicts = new Map(), scopes = [[]];
  for (const word of text.match(/\w+/g)) uses.set(word, (uses.get(word) ?? 0) + 1);
  for (const [, name, brace] of stages[0].matchAll(/\b(?:var|let) (\w\w+)|([{}])/g)) {
    if (brace === "{") scopes.push([]);
    else if (brace === "}") scopes.pop();
    else if (!text.includes("fn " + name + "(")) {
      if (!conflicts.has(name)) conflicts.set(name, new Set());
      for (const other of scopes.flat()) {
        conflicts.get(name).add(other);
        conflicts.get(other).add(name);
      }
      scopes.at(-1).push(name);
    }
  }
  const letters = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"].filter(c => !uses.has(c));
  const names = new Map();
  for (const name of [...conflicts.keys()].sort((a, b) => uses.get(b) - uses.get(a))) {
    const busy = new Set([...conflicts.get(name)].map(other => names.get(other)));
    const alias = letters.find(c => !busy.has(c));
    if (alias) names.set(name, alias);
  }

  return stages.map(stage => Buffer.from(stage
    .replace(/\b\w+\b/g, word => names.get(word) ?? word)
    .replace(/\b0\.(?=\d)/g, ".")
    .replace(/(\.\d*?[1-9])0+\b/g, "$1")
    // Preserve preprocessor lines, token boundaries and separate signs.
    .replace(/#.*\n|\s+/g, (space, i, source) => {
      if (space.startsWith("#")) return space;
      const left = source[i - 1], right = source[i + space.length];
      return /[\w.)]/.test(left) && /[\w.]/.test(right) || /[+-]/.test(left) && left === right ? " " : "";
    })));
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
  const shaderSource = [program("state"), "enter", program("shader"), program("vertex"),
    program("horizon"), program("fragment")].join("\n");
  const [vertex, fragment] = evaluate("{ wgsl #f } enter\n" + shaderSource);
  const wgsl = evaluate("{ wgsl #t } enter\n" + shaderSource).join("");
  const [keys, commands, fields, labels, shortcuts] = evaluate(withState("controls"));
  const kernel = bytes => new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.run;
  const track = await soundtrack(storm, source, { room: kernel(functions.room), noise: kernel(functions.noise) });
  const [gpu, vert, frag] = shaders(wgsl, vertex, fragment);
  const sections = {
    "prism.controls": Buffer.from(JSON.stringify({ keys, commands, fields, labels, shortcuts })),
    "prism.wgsl": gpu,
    "prism.vert": vert,
    "prism.frag": frag,
  };
  const bindings = evaluate(withState("dispatch")).join("");
  const data = [{ offset: 8192, bytes: encode(track) }];
  writeFileSync("wasm/prism.wasm", bundleFunctions(game, functions, sections, { bindings, data }));
}
