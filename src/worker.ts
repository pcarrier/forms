import createVM, { HALT } from "../wat/runtime.js";
import type { createReader } from "./beats/score";
import type { penPrelude } from "./plot/series";
import { inspector, type Debug } from "./inspect";

type Program = { id: number; program: string; mode: "plot" } |
  { id: number; program: string; mode: "beats"; count: number; inspecting: boolean };

let ready = createVM().then(vm => {
  const { debug, refresh } = inspector(vm, (count, finished) => {
    // A finished result stays inspectable until a step replays its exact input.
    if (finished && lastProgram) load(lastProgram);
    play(count);
  });

  // Untrusted edits run in their own worker with browser
  // bindings disabled. Reset all stacks, including the stream after a fault.
  let lastProgram = "";
  let budget = 0;
  let halted = true;
  let plot: [string, string] | undefined;
  let pen: ReturnType<typeof penPrelude> | undefined;
  let shapes: typeof import("./plot/drawing");
  let music: typeof import("./beats/score");
  let inspecting = false, compiledPen = false;
  function load(program: string, compiled = false) {
    vm.init();
    pen?.(vm, compiled);
    compiledPen = compiled;
    vm.recv(0, 0, program);
  }

  function play(count = budget) {
    vm.advance(0, count);
    halted = vm.status() === HALT;
    refresh();
  }

  let reader: ReturnType<typeof createReader>;
  async function evaluate(data: Program) {
    const { id, program } = data;
    try {
      if (plot && !pen) {
        const [{ getCompiler }, { penPrelude }, drawing] = await Promise.all([
          import("./compiler"), import("./plot/series"), import("./plot/drawing"),
        ]);
        shapes = drawing;
        pen = penPrelude(await getCompiler(), ...plot);
      }
      lastProgram = program;
      budget = data.mode === "plot" ? 0x7fffffff : music.barStepLimit;
      load(program, data.mode === "plot" && !inspecting);
      play();
      const result = vm.result(0)!;
      if (data.mode === "beats" && halted) {
        self.postMessage({ id, frame: reader(result, data.count, data.inspecting) });
        return;
      }
      const [, error, stack] = JSON.parse(result);
      if (data.mode === "plot") {
        if (!halted) throw Error(error[1] || "Too many instructions.");
        const plot = shapes.drawing(stack);
        self.postMessage({ id, drawing: plot }, { transfer: [plot.offsets.buffer] });
        return;
      }
      const index = Array.isArray(stack[1]) ? Math.min(stack[1].length + 1, data.count - 1) : 0;
      throw new music.Fault(index, error[1] || "Too many instructions.");
    } catch (error) {
      self.postMessage({ id, index: music && error instanceof music.Fault ? error.index : 0, error: (error as Error).message });
    }
  }

  return async (data: Debug | Program | { reader: [string, string] } | { plot: [string, string] }) => {
    if ("debug" in data) {
      if (data.debug === "open") {
        inspecting = true;
        // Replay the original Form so the debugger sees every series step.
        if (compiledPen) {
          load(lastProgram);
          vm.advance(0, budget);
        }
      } else if (data.debug === "close") inspecting = false;
      debug(data);
    } else if ("reader" in data) {
      const [score, vm] = await Promise.all([import("./beats/score"), createVM()]);
      music = score;
      reader = score.createReader(vm, ...data.reader);
    } else if ("plot" in data) plot = data.plot;
    else await evaluate(data);
  };
});

// A step or a new submission must not overtake an in-flight response.
onmessage = ({ data }) => {
  ready = ready.then(async (run) => {
    await run(data);
    return run;
  });
};
