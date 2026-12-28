// Vite selects wat/runtime.js by default and the Emscripten loader in Nim mode.
import Module from "./formicid.js";
import { fetchForm } from "./fetch";
import stork from "./stork.stor?raw";

type Commands = [number, ...[number, number | string][]];

let ready = Module().then((module) => {
  const enableJavaScript = module.cwrap("enableJavaScript", null, ["number"]),
    enableFetch = module.cwrap("enableFetch", null, []),
    send = module.cwrap("recv", null, ["number", "number", "string"]),
    advance = module.cwrap("advance", "string", ["number", "number"]),
    snapshot = module.cwrap("displayVM", "string", ["number"]),
    deFault = module.cwrap("deFault", null, ["number"]);

  send(0, 0, stork);
  advance(0, -1);

  async function playground([slot, ...rest]: Commands) {
    enableFetch();
    for (const [fmt, payload] of rest) {
      switch (fmt) {
        case -4:
          enableJavaScript(payload);
          break;
        case -3:
          deFault(slot);
          break;
        case -2: {
          const text = snapshot(slot);
          if (text) self.postMessage(text);
          break;
        }
        case -1: {
          const start = performance.now();
          const request = advance(slot, payload);
          const elapsed = performance.now() - start;
          if (elapsed > 10) console.log(`spent ${elapsed}ms`);
          if (request) {
            // Resume with a literal ahead of the suspended program, even
            // when the user is stepping through one instruction at a time.
            try {
              send(slot, 1, await fetchForm(request));
            } catch (error) {
              send(slot, 1, JSON.stringify(`fetch failed: ${error}`) + " %7");
            }
          }
          break;
        }
        default:
          send(slot, fmt, typeof payload === "string" ? payload : JSON.stringify([fmt, payload]));
      }
    }
  }

  // Embedded pages explicitly load trusted programs into their own worker.
  function embedded(sources: string[]) {
    enableJavaScript(1);
    module.cwrap("enableCanvas", null, [])();
    const input = module.cwrap("canvasInput", null, ["string"]);
    const next = module.cwrap("nextFrame", "string", []);
    for (const source of sources) send(0, 0, source);
    function run() {
      const packet = next();
      // Send one string so the browser need not clone every rectangle.
      if (packet) self.postMessage(packet);
      else setTimeout(run, 0); // Let the worker yield between instruction budgets.
    }
    onmessage = ({ data }) => {
      if (data) input(JSON.stringify(data));
      run();
    };
    run();
  }

  // Untrusted notebook programs run in their own worker with browser
  // bindings disabled. Reset all stacks, including the stream after a fault.
  function evaluate(id: number, program: string) {
    deFault(0);
    send(0, 1, "[ [ ] [ ] [ ] ] %12");
    advance(0, 2);
    send(0, 0, program);
    advance(0, 500000);
    const [, status, , , error, , stack] = JSON.parse(snapshot(0)!);
    self.postMessage({ id, stack, error: status[1] === "HALT" ? undefined : error[1] || "Too many instructions." });
  }

  return (data: Commands | { sources: string[] } | { id: number; program: string }) => {
    if (Array.isArray(data)) return playground(data);
    if ("program" in data) return evaluate(data.id, data.program);
    embedded(data.sources);
  };
});

// A step or a new submission must not overtake an in-flight response.
onmessage = ({ data }) => {
  ready = ready.then(async (run) => {
    await run(data);
    return run;
  });
};
