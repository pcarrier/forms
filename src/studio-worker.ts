import createVM from "../wat/runtime.js";
import type { renderer, Instruction } from "./picture/gpu";
import { prepare, run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
let draw: ReturnType<typeof renderer>, unavailable = false;
let lastRequest: string | undefined, prepared: ReturnType<typeof prepare>;
let ops: Instruction[] | undefined;
onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const vm = await ready;
    const { picture, width, height, time = 0 } = data;
    if (!picture || !width || !height) {
      self.postMessage({ result: run(vm, data) });
      return;
    }
    const { setup, compiler, library } = picture;
    if (lastRequest !== data.program) {
      prepared = prepare(vm, setup, data.program);
      lastRequest = data.program;
      ops = undefined;
    }
    const { code, vars, controls, program } = prepared;
    if (compiler && !unavailable) {
      try {
        const { pack, renderer } = await import("./picture/gpu");
        ops ??= pack(vm, compiler, code, vars);
        if (ops) {
          draw ??= renderer();
          unavailable = !draw;
          const result = draw?.(ops, width, time, height);
          if (result) {
            self.postMessage({ result, ops, width, controls }, { transfer: [result.buffer] });
            return;
          }
        }
      } catch (error) {
        unavailable = true;
        console.warn("WebGL renderer unavailable", error);
      }
    }
    const result = run(vm, { program: library + "\n" + program, width, height, time });
    if (typeof result !== "string") {
      self.postMessage({ result, width, controls }, { transfer: [result.buffer] });
    }
  } catch (problem) {
    self.postMessage({ error: (problem as Error).message });
  }
};
