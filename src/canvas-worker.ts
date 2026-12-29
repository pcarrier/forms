import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";
import { withCanvas } from "../wat/canvas.js";
import { getCompiler } from "./compiler";
import { inspector } from "./inspect";
import { compileLife } from "./life";
import step from "./life-step.stor?raw";
import { Type } from "./sap";
import { bootstrap } from "./script";

function packed(value: unknown) {
  if (!(value instanceof Uint8Array) || value.byteLength % 4) throw TypeError("Invalid packed board.");
  return new Uint32Array(value.buffer, value.byteOffset, value.byteLength / 4);
}

const ready = Promise.all([bootstrap(createVM()), getCompiler()]).then(([instance, compile]) => {
  // Keep the Form definitions visible to the debugger. Canvas bindings
  // shadow only the switch and supply the compiled implementation.
  instance.recv(0, 0, step);
  instance.advance(0, -1);
  if (instance.status() !== 2) throw Error(instance.error() || "Could not load the Life rules.");
  const evolve = compileLife(compile);
  const vm = withCanvas(withBrowser(instance));
  let debugging = false;
  let preview: { cells: Uint32Array<ArrayBuffer>; scale: number } | undefined;
  vm.enableJavaScript(1);
  vm.enableCanvas({
    "life-compiled?": [0, () => !debugging],
    "life-step": [4, args => {
      const indices = args.kind(0) === Type.Bin ? packed(args.value(0)) : args.u32Keys(0);
      const { next, cells } = evolve(indices, Number(args.integer(1)), Number(args.integer(2)));
      preview = { cells, scale: Number(args.integer(3)) };
      return next;
    }],
    // Keep edits on a running board binary too. The VM gives us an owned
    // copy, so we can compact in place without touching the displayed board.
    "life-resize": [4, args => {
      const cells = packed(args.value(0));
      const old = Number(args.integer(1)), cols = Number(args.integer(2)), rows = Number(args.integer(3));
      let n = 0;
      for (const index of cells) {
        const x = index % old, y = Math.floor(index / old);
        if (x < cols && y < rows) cells[n++] = y * cols + x;
      }
      return new Uint8Array(cells.buffer, 0, n * 4);
    }],
    "life-edit": [3, args => {
      const cells = packed(args.value(0)), stamp = args.u32Keys(1);
      if (args.value(2)) {
        const at = cells.indexOf(stamp[0]);
        if (at >= 0) {
          cells.copyWithin(at, at + 1);
          return new Uint8Array(cells.buffer, 0, (cells.length - 1) * 4);
        }
      }
      const result = new Uint32Array(cells.length + stamp.length);
      result.set(cells);
      let n = cells.length;
      for (const index of stamp) if (!cells.includes(index)) result[n++] = index;
      return new Uint8Array(result.buffer, 0, n * 4);
    }],
    "life-map": [1, args => {
      let stor = "{";
      for (const index of packed(args.value(0))) stor += " #u32 " + index + " #t";
      return { stor: stor + " }" };
    }],
  });
  let continuing = false;
  const { debug, refresh } = inspector(vm, count => { if (!continuing) run(count); });

  function run(count?: number) {
    const packet = count === undefined ? vm.nextFrame() : vm.stepFrame(count);
    // Keep partial drawings in the worker until the next complete frame.
    continuing = !packet && count === undefined;
    if (continuing) return void setTimeout(run, 0);
    if (packet && preview) {
      self.postMessage({ packet, ...preview }, { transfer: [preview.cells.buffer] });
      preview = undefined;
    } else if (packet) self.postMessage(packet);
    refresh();
  }

  return ({ data }: MessageEvent) => {
    if (data?.debug) {
      if (data.debug === "open") debugging = true;
      if (data.debug === "close") debugging = false;
      return debug(data);
    }
    if (data?.sources) {
      if (data.sizes) vm.canvasInput(JSON.stringify(data.sizes));
      for (const source of data.sources) vm.recv(0, 0, source);
    } else if (data) vm.canvasInput(JSON.stringify(data));
    if (!continuing) run();
  };
});

// Queue startup messages in order until the kernel is ready.
onmessage = async event => {
  const handle = await ready;
  onmessage = handle;
  handle(event);
};
