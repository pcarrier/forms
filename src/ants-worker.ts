import createVM from "../wat/runtime.js";
import { compile, prepare } from "./ants/policy";

// Each submission runs in isolation. Nothing enables JS, canvas or fetch.
const ready = createVM();
let decision: { stork: string; source: string; mask: number };
let contexts: unknown;
let finished = false;

onmessage = async ({ data }) => {
  try {
    const vm = await ready;
    if (data.source !== undefined) {
      if (data.mask === undefined) return self.postMessage({ policy: compile(vm, data.stork, data.source) });
      decision = data;
      prepare(vm, decision.stork, decision.source, decision.mask);
      finished = false;
    } else if (data.debug === "step" || data.debug === "run") {
      if (finished) prepare(vm, decision.stork, decision.source, decision.mask);
      const count = data.debug === "run" ? 4096 : data.count;
      vm.advance(0, count);
    } else if (data.debug !== "refresh") return;
    const state = JSON.parse(vm.displayVM(0)!);
    finished = state[1][1] === "HALT" && state[7].length === 1;
    if (state[5] === null) state[5] = contexts;
    else contexts = state[5];
    self.postMessage({ debug: state });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
