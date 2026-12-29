import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";

const ready = fetch(new URL("../wasm/life.wasm", import.meta.url)).then(async response => {
  if (!response.ok) throw Error("Unable to load Life (" + response.status + ")");
  let packet: Uint32Array<ArrayBuffer> | undefined;
  const instance = await createVM(await response.arrayBuffer(), {
    canvas: {
      present(ptr: number, length: number, population: number, cols: number, rows: number,
              scale: number, generation: number, fps: number, delay: number) {
        // Copy once before Wasm reuses its scratch space. One transferable
        // buffer carries the header and the visible cells to the page.
        packet = new Uint32Array(7 + length);
        packet.set([population, cols, rows, scale, generation, fps, delay]);
        packet.set(new Uint32Array(instance.memory.buffer, ptr, length), 7);
      },
    },
  });
  const vm = withBrowser(instance);
  vm.enableJavaScript(1);
  vm.bindPage({});
  const encoder = new TextEncoder();

  function run() {
    vm.advance(0, 500_000);
    const status = vm.status();
    if (!status) return void setTimeout(run, 0);
    if (status !== 3 || !packet) return self.postMessage(vm.error() || "Life stopped");
    self.postMessage({ packet }, { transfer: [packet.buffer] });
    packet = undefined;
  }

  return ({ data }: MessageEvent) => {
    if (data) {
      // Only a resize, control change or click needs a JSON literal.
      const bytes = encoder.encode(JSON.stringify(data.sizes ?? data));
      const input = new Uint8Array(vm.memory.buffer, 512, 512);
      input.set(bytes, 4);
      new DataView(input.buffer, 512, 4).setUint32(0, bytes.length, true);
    }
    if (data?.sizes) vm.runCompiled();
    run();
  };
});

onmessage = async event => {
  const handle = await ready;
  onmessage = handle;
  handle(event);
};
