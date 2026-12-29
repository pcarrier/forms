// Command-line driver for the same Wasm entry points used by the browser.
import { readFileSync } from "node:fs";
import { withBrowser } from "./browser.js";
import createVM from "./runtime.js";
import { withCanvas } from "./canvas.js";

const read = name => readFileSync(new URL("../" + name, import.meta.url));
export const example = name => read("src/examples/" + name + ".stor").toString().trimEnd();
export const stork = read("src/stork.stor").toString();
export const life = [read("src/life-step.stor"), read("wat/life-reference.stor"), read("public/life.stor")].join("\n");
const binary = read("wasm/storm.wasm");

export async function runtime(bytes = binary) {
  const scripts = [];
  const vm = withCanvas(withBrowser(await createVM(bytes), js => scripts.push(js)));
  return {
    scripts,
    vm,
    recv: (text, mode = 0) => vm.recv(0, mode, text),
    advance: (steps = -1) => vm.advance(0, steps),
    snapshot: () => JSON.parse(vm.displayVM(0)),
    deFault: () => vm.deFault(0),
    enableJS: vm.enableJavaScript,
    enableFetch: vm.enableFetch,
    canvas: vm.enableCanvas,
    event: event => vm.canvasInput(JSON.stringify(event)),
    frame() {
      for (let i = 0; i < 50; i++) {
        const packet = vm.nextFrame();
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

export async function run(source, { browser = false } = {}) {
  const vm = await runtime();
  vm.bootstrap();
  if (browser) vm.vm.bindPage({});
  vm.recv(source);
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  return { status: status[1], error: error[1], data: data.slice(1) };
}
