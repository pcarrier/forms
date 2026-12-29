import createVM from "../wat/runtime.js";
import type { renderer, Shader } from "./picture/gpu";
import { prepare, run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
let draw: ReturnType<typeof renderer>, unavailable = false;
let lastRequest: string | undefined, prepared: ReturnType<typeof prepare>;
let shader: Shader | null | undefined;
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
      shader = undefined;
    }
    const { code, vars, controls, program } = prepared;
    if (compiler && !unavailable && shader !== null) {
      try {
        const { compile, renderer } = await import("./picture/gpu");
        shader ??= compile(vm, compiler, code, vars) ?? null;
        if (shader) {
          draw ??= renderer();
          unavailable = !draw;
          const result = await draw?.(shader, width, time, height);
          if (result) {
            self.postMessage({ result, width, controls, ...shader }, { transfer: [result] });
            return;
          }
        }
      } catch (error) {
        shader = null;
        console.warn("Could not render this shader in WebGL", error);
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
