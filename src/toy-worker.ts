import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";
import { fetchForm } from "./fetch";
import { bootstrap } from "./script";

type Commands = [number, ...[number, number | string][]];

let ready = bootstrap(createVM()).then(instance => {
  const vm = withBrowser(instance);
  vm.enableFetch();
  return vm;
});

// A step or a new submission must not overtake an in-flight fetch.
onmessage = ({ data }: MessageEvent<Commands>) => {
  ready = ready.then(async vm => {
    const [slot, ...rest] = data;
    for (const [fmt, payload] of rest) {
      switch (fmt) {
        case -4:
          vm.enableJavaScript(Number(payload));
          break;
        case -3:
          vm.deFault(slot);
          break;
        case -2: {
          const text = vm.displayVM(slot);
          if (text) self.postMessage(text);
          break;
        }
        case -1: {
          const start = performance.now();
          const request = vm.advance(slot, Number(payload));
          const elapsed = performance.now() - start;
          if (elapsed > 10) console.log(`spent ${elapsed}ms`);
          if (request) {
            // Resume with a literal ahead of the suspended program, even
            // when the user is stepping through one instruction at a time.
            try {
              vm.recv(slot, 1, await fetchForm(request));
            } catch (error) {
              vm.recv(slot, 1, JSON.stringify(`fetch failed: ${error}`) + " %7");
            }
          }
          break;
        }
        default:
          vm.recv(slot, fmt, typeof payload === "string" ? payload : JSON.stringify([fmt, payload]));
      }
    }
    return vm;
  });
};
