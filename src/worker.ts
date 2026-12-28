// Vite selects wat/runtime.js by default and the Emscripten loader in Nim mode.
import Module from "./formicid.js";
import stork from "./stork.stor?raw";

type Commands = [number, ...[number, number | string][]];

const ready = Module().then((module) => {
  const enableJavaScript = module.cwrap("enableJavaScript", null, ["number"]),
    send = module.cwrap("recv", null, ["number", "number", "string"]),
    advance = module.cwrap("advance", null, ["number", "number"]),
    snapshot = module.cwrap("displayVM", "string", ["number"]),
    deFault = module.cwrap("deFault", null, ["number"]);

  send(0, 0, stork);
  advance(0, -1);

  function playground([slot, ...rest]: Commands) {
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
          advance(slot, payload);
          const elapsed = performance.now() - start;
          if (elapsed > 10) console.log(`spent ${elapsed}ms`);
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

  return (data: Commands | { sources: string[] }) => {
    if (Array.isArray(data)) playground(data);
    else embedded(data.sources);
  };
});

onmessage = async ({ data }) => (await ready)(data);
