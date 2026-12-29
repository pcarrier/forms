import type { VM } from "../wat/runtime.js";

export type Debug = { debug: "open" | "close" | "refresh" | "step" | "run"; count?: number };

export function inspector(vm: VM, step: (count: number | undefined, finished: boolean) => void) {
  // A snapshot can reuse the previous contexts even after closing the panel.
  let contexts: unknown;
  let open = false;
  let finished = false;
  function refresh() {
    if (!open) return;
    const state = JSON.parse(vm.displayVM(0)!);
    // A halted program with a nonempty stream can still resume.
    finished = state[1][1] === "HALT" && state[7].length === 1;
    if (state[5] === null) state[5] = contexts;
    else contexts = state[5];
    self.postMessage({ debug: state });
  }

  function debug({ debug, count = 1 }: Debug) {
    if (debug === "open") open = true;
    if (debug === "close") open = false;
    if (!open) return;
    if (debug === "run") step(undefined, finished);
    else if (debug === "step") {
      if (Number.isInteger(count) && count > 0 && count <= 500000) step(count, finished);
    } else refresh();
  }
  return { refresh, debug };
}
