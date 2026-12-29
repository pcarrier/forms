import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";
import { withCanvas } from "../wat/canvas.js";
import { inspector } from "./inspect";
import { bootstrap } from "./script";

const ready = bootstrap(createVM()).then(instance => {
  const vm = withCanvas(withBrowser(instance));
  vm.enableJavaScript(1);
  vm.enableCanvas();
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
    if (data?.debug) return debug(data);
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
