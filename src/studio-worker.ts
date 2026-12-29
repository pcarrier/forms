import createVM from "../wat/runtime.js";
import type { renderer, Instruction } from "./picture/gpu";
import { run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
let draw: ReturnType<typeof renderer>, unavailable = false;
let lastCode: string | undefined, ops: Instruction[] | undefined;
onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const vm = await ready;
    const { gpu, width, time = 0 } = data;
    if (gpu && width && !unavailable) {
      try {
        const { pack, renderer } = await import("./picture/gpu");
        if (lastCode !== gpu.code) {
          ops = pack(vm, gpu.compiler, gpu.code);
          lastCode = gpu.code;
        }
        if (ops) {
          draw ??= renderer();
          unavailable = !draw;
          const size = width === 160 ? 320 : width;
          const result = draw?.(ops, size, time);
          if (result) {
            self.postMessage({ result, ops, width: size }, { transfer: [result.buffer] });
            return;
          }
        }
      } catch (error) {
        unavailable = true;
        console.warn("WebGL renderer unavailable", error);
      }
    }
    const result = run(vm, data);
    self.postMessage({ result, width }, { transfer: typeof result === "string" ? [] : [result.buffer] });
  } catch (problem) {
    self.postMessage({ error: (problem as Error).message });
  }
};
