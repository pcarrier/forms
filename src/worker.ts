import createVM from "../wat/runtime.js";
import { barStepLimit, createReader, Fault } from "./beats/score";
import { drawing } from "./plot/drawing";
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
  let budget = barStepLimit;
  let halted = true;
  function load(program: string) {
    vm.init();
    vm.recv(0, 0, program);
  }

  function play(count = budget) {
    vm.advance(0, count);
    halted = vm.status() === 2;
    refresh();
  }

  let reader: ReturnType<typeof createReader>;
  function evaluate(data: Program) {
    const { id, program } = data;
    try {
      lastProgram = program;
      budget = data.mode === "plot" ? 0x7fffffff : barStepLimit;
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

  return async (data: Debug | Program | { reader: [string, string] }) => {
    if ("debug" in data) debug(data);
    else if ("reader" in data) reader = createReader(await createVM(), ...data.reader);
    else evaluate(data);
  };
});

// A step or a new submission must not overtake an in-flight response.
onmessage = ({ data }) => {
  ready = ready.then(async (run) => {
    await run(data);
    return run;
  });
};
