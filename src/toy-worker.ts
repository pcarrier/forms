import { withBrowser } from "../wat/browser.js";
import createVM from "../wat/runtime.js";
import { fetchForm } from "./fetch";
import { bootstrap } from "./script";

export type Command = [-4, number] | [-3] | [-2] | [-1, number] | [0 | 1, string];
type Commands = [number, ...Command[]];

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
          vm.enableJavaScript(payload);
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
          const request = vm.advance(slot, payload);
          if (request) {
            // Resume with a literal ahead of the suspended program, even
            // when the user is stepping through one instruction at a time.
            vm.recv(slot, 1, await fetchForm(request));
          }
          break;
        }
        default:
          vm.recv(slot, fmt, payload);
      }
    }
    return vm;
  });
};
