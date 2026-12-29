// Command-line drivers for the same Wasm entry points used by the browser.
import { readFileSync } from "node:fs";
import WAT from "./runtime.js";

const read = name => readFileSync(new URL("../" + name, import.meta.url));
export const example = name => read("src/examples/" + name + ".stor").toString().trimEnd();
export const stork = read("src/stork.stor").toString();
export const life = read("public/life.stor").toString();
const binary = read("wasm/storm.wasm");

let nimModule;
async function nim(scripts) {
  // The Emscripten output targets workers. Supply the two browser callbacks
  // it needs, instantiating the compiled module directly from disk.
  const source = read("wasm/formicid").toString("base64");
  const { default: create } = await import("data:text/javascript;base64," + source);
  nimModule ??= new WebAssembly.Module(read("wasm/formicid.wasm"));
  globalThis.self = { postMessage: ({ js }) => scripts.push(js) };
  return create({
    instantiateWasm(imports, receive) {
      const instance = new WebAssembly.Instance(nimModule, imports);
      receive(instance, nimModule);
      return instance.exports;
    },
  });
}

export async function runtime(name = "wat") {
  const scripts = [];
  const module = name === "nim" ? await nim(scripts) : await WAT(binary, js => scripts.push(js));
  const wrap = (id, ret, ...args) => module.cwrap(id, ret, args);
  const recv = wrap("recv", null, "number", "number", "string");
  const advance = wrap("advance", "string", "number", "number");
  const display = wrap("displayVM", "string", "number");
  const next = wrap("nextFrame", "string");
  const input = wrap("canvasInput", null, "string");
  return {
    scripts,
    vm: module.vm,
    recv: (text, mode = 0) => recv(0, mode, text),
    advance: (steps = -1) => advance(0, steps),
    display: () => display(0),
    snapshot: () => JSON.parse(display(0)),
    deFault: () => wrap("deFault", null, "number")(0),
    enableJS: wrap("enableJavaScript", null, "number"),
    enableFetch: wrap("enableFetch", null),
    canvas: wrap("enableCanvas", null),
    event: event => input(JSON.stringify(event)),
    frame() {
      for (let i = 0; i < 50; i++) {
        const packet = next();
        if (packet) return packet;
      }
      throw Error("No frame after 25 million instructions");
    },
    bootstrap() {
      this.recv(stork);
      this.advance();
    },
  };
}
