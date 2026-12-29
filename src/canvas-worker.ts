import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";
import { withCanvas } from "../wat/canvas.js";
import { getCompiler } from "./compiler";
import { inspector } from "./inspect";
import { compileLife } from "./life";
import step from "./life-step.stor?raw";
import { Type } from "./sap";
import { bootstrap } from "./script";

const ready = Promise.all([bootstrap(createVM()), getCompiler()]).then(([instance, compile]) => {
  // Keep the Form definitions visible to the debugger. Canvas bindings
  // shadow only the switch and supply the compiled implementation.
  instance.recv(0, 0, step);
  instance.advance(0, -1);
  if (instance.status() !== 2) throw Error(instance.error() || "Could not load the Life rules.");
  const evolve = compileLife(compile);
  const vm = withCanvas(withBrowser(instance));
  let debugging = false;
  vm.enableJavaScript(1);
  vm.enableCanvas({
    "life-compiled?": [0, () => !debugging],
    "life-step": [3, args => {
      const board = JSON.parse(args.sap(0));
      if (board[0] !== Type.Map) throw TypeError("Expected a Life board.");
      const cells = new Uint32Array((board.length - 1) / 2);
      for (let i = 0; i < cells.length; i++) {
        const [kind, index] = board[1 + 2 * i];
        if (kind !== Type.U32) throw TypeError("Expected a cell index.");
        cells[i] = Number(index);
      }
      return { stor: evolve(cells, Number(args.integer(1)), Number(args.integer(2))) };
    }],
  });
  let continuing = false;
  const { debug, refresh } = inspector(vm, count => { if (!continuing) run(count); });

  function run(count?: number) {
    const packet = count === undefined ? vm.nextFrame() : vm.stepFrame(count);
    // Keep partial drawings in the worker until the next complete frame.
    continuing = !packet && count === undefined;
    if (continuing) return void setTimeout(run, 0);
    if (packet) self.postMessage(packet);
    refresh();
  }

  return ({ data }: MessageEvent) => {
    if (data?.debug) {
      if (data.debug === "open") debugging = true;
      if (data.debug === "close") debugging = false;
      return debug(data);
    }
    if (data?.sources) {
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
