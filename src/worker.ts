import createVM from "../wat/runtime.js";
import { createReader, Fault } from "./beats/score";
import { drawing } from "./plot/drawing";
import { fetchForm } from "./fetch";

type Debug = { debug: "open" | "close" | "refresh" | "step" | "run"; count?: number };
type Program = { id: number; program: string; mode: "plot" } |
  { id: number; program: string; mode: "beats"; count: number; inspecting: boolean };
type Commands = [number, ...[number, number | string][]];

let ready = createVM().then((vm) => {
  // Snapshots omit unchanged scopes. Remember them across normal evaluations
  // so opening the debugger on an idle VM still shows the actual contexts.
  let contexts: unknown;
  let debugging = false;
  function readState() {
    const state = JSON.parse(vm.displayVM(0)!);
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
  }

  // Embedded pages explicitly load trusted programs into their own worker.
  function embedded(sources: string[]) {
    vm.enableJavaScript(1);
    vm.enableCanvas();
    for (const source of sources) vm.recv(0, 0, source);
    let continuing = false;
    function run(count?: number) {
      const packet = count === undefined ? vm.nextFrame() : vm.stepFrame(count);
      // A partial instruction step leaves the canvas buffer intact. Send it
      // to the page only once the real program reaches its next frame.
      continuing = !packet && count === undefined;
      if (continuing) return void setTimeout(run, 0);
      if (packet) self.postMessage(packet);
      if (debugging) readState();
    }
    onmessage = ({ data }) => {
      if (data?.debug) return debug(data, count => { if (!continuing) run(count); });
      if (data) vm.canvasInput(JSON.stringify(data));
      if (!continuing) run();
    };
    run();
  }

  // Untrusted edits run in their own worker with browser
  // bindings disabled. Reset all stacks, including the stream after a fault.
  let lastProgram = "";
  let budget = 500000;
  let halted = true;
  function load(program: string) {
    vm.init();
    vm.recv(0, 0, program);
  }

  function play(count = budget) {
    vm.advance(0, count);
    halted = vm.status() === 2;
    if (debugging) readState();
  }

  let reader: ReturnType<typeof createReader>;
  function evaluate(data: Program) {
    const { id, program } = data;
    try {
      lastProgram = program;
      budget = data.mode === "plot" ? 0x7fffffff : 500_000;
      load(program);
      play();
      const result = vm.result(0)!;
      if (data.mode === "beats" && halted) {
        self.postMessage({ id, frame: reader(result, data.count, data.inspecting) });
        return;
      }
      const [, error, stack] = JSON.parse(result);
      if (data.mode === "plot") {
        if (!halted) throw Error(error[1] || "Too many instructions.");
        const plot = drawing(stack);
        self.postMessage({ id, drawing: plot }, { transfer: [plot.offsets.buffer] });
        return;
      }
      const index = Array.isArray(stack[1]) ? Math.min(stack[1].length + 1, data.count - 1) : 0;
      throw new Fault(index, error[1] || "Too many instructions.");
    } catch (error) {
      self.postMessage({ id, index: error instanceof Fault ? error.index : 0, error: (error as Error).message });
    }
  }

  let started = false;
  return async (data: Commands | Debug | { sources: string[] } | Program | { reader: [string, string] }) => {
    if ("debug" in data) return debug(data, count => {
      // The result stays inspectable until a step replays its exact input.
      if (halted && lastProgram) load(lastProgram);
      play(count);
    });
    if ("reader" in data) { reader = createReader(await createVM(), ...data.reader); return; }
    if ("program" in data) return evaluate(data);
    // Form beats and Form shapes supply Stork with the program. Life and the
    // playground use the same plain source linked on the site.
    if (!started) {
      const response = await fetch("/stork.stor");
      if (!response.ok) throw Error("Could not load stork.stor");
      vm.recv(0, 0, await response.text());
      vm.advance(0, -1);
      if (Array.isArray(data)) vm.enableFetch();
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
