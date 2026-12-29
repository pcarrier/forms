// Vite selects wat/runtime.js by default and the Emscripten loader in Nim mode.
import Module from "./formicid.js";
import { fetchForm } from "./fetch";

type Debug = { debug: "open" | "close" | "refresh" | "step" | "run"; count?: number };
type Commands = [number, ...[number, number | string][]];

let ready = Module().then((module) => {
  const enableJavaScript = module.cwrap("enableJavaScript", null, ["number"]),
    enableFetch = module.cwrap("enableFetch", null, []),
    send = module.cwrap("recv", null, ["number", "number", "string"]),
    advance = module.cwrap("advance", "string", ["number", "number"]),
    snapshot = module.cwrap("displayVM", "string", ["number"]),
    deFault = module.cwrap("deFault", null, ["number"]);

  // Snapshots omit unchanged scopes. Remember them across normal evaluations
  // so opening the debugger on an idle VM still shows the actual contexts.
  let contexts: unknown;
  let debugging = false;
  function readState() {
    const state = JSON.parse(snapshot(0)!);
    if (state[5] === null) state[5] = contexts;
    else contexts = state[5];
    if (debugging) self.postMessage({ debug: state });
    return state;
  }

  function debug(message: Debug, step: (count?: number) => void) {
    if (message.debug === "open") debugging = true;
    if (message.debug === "close") debugging = false;
    if (!debugging) return;
    if (message.debug === "run") step();
    else if (message.debug === "step") {
      const count = message.count ?? 1;
      if (Number.isInteger(count) && count > 0 && count <= 500000) step(count);
    } else readState();
  }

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
    const stepFrame = module.cwrap("stepFrame", "string", ["number"]);
    for (const source of sources) send(0, 0, source);
    let continuing = false;
    function run(count?: number) {
      const packet = count === undefined ? next() : stepFrame(count);
      // A partial instruction step leaves the canvas buffer intact. Send it
      // to the page only once the real program reaches its next frame.
      continuing = !packet && count === undefined;
      if (continuing) return void setTimeout(run, 0);
      if (packet) self.postMessage(packet);
      if (debugging) readState();
    }
    onmessage = ({ data }) => {
      if (data?.debug) return debug(data, count => { if (!continuing) run(count); });
      if (data) input(JSON.stringify(data));
      if (!continuing) run();
    };
    run();
  }

  // Untrusted notebook programs run in their own worker with browser
  // bindings disabled. Reset all stacks, including the stream after a fault.
  let music = "";
  let halted = true;
  function load(program: string | string[]) {
    deFault(0);
    send(0, 1, "[ [ ] [ ] [ ] ] %12");
    advance(0, 2);
    for (const part of typeof program === "string" ? [program] : program) send(0, 0, part);
  }

  function play(count = 500000) {
    advance(0, count);
    const state = readState();
    halted = state[1][1] === "HALT";
    return state;
  }

  function evaluate(id: number, program: string | string[]) {
    if (typeof program === "string") music = program;
    load(program);
    const [, , , , error, , stack] = play();
    self.postMessage({ id, stack, error: halted ? undefined : error[1] || "Too many instructions." });
  }

  let started = false;
  return async (data: Commands | Debug | { sources: string[] } | { id: number; program: string | string[] }) => {
    if ("debug" in data) return debug(data, count => {
      // The completed bar stays inspectable until a step replays its exact input.
      if (halted && music) load(music);
      play(count);
    });
    if ("program" in data) return evaluate(data.id, data.program);
    // The notebook supplies its own editable stork. Life and the playground
    // use the same plain source linked on the site.
    if (!started) {
      const response = await fetch("/stork.stor");
      if (!response.ok) throw Error("Could not load stork.stor");
      send(0, 0, await response.text());
      advance(0, -1);
      started = true;
    }
    if (Array.isArray(data)) return playground(data);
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
