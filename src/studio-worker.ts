import createVM from "../wat/runtime.js";
import { scopeNames } from "./sap";
import type { renderer, Shader } from "./picture/gpu";
import { prepare, run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
type Draw = ReturnType<typeof renderer>;
let webgl: Draw | null, webgpu: Draw | null;
let lastRequest: string | undefined, prepared: ReturnType<typeof prepare>;
let shader: Shader | null | undefined, wgsl = false;
onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const vm = await ready;
    const { picture, width, height, time = 0 } = data;
    if (!picture || !width || !height) {
      const result = run(vm, data);
      const state = vm.displayVM(0);
      const contexts = state && JSON.parse(state)[5];
      self.postMessage({ result, words: contexts && scopeNames(contexts) });
      return;
    }
    const { setup, compiler, library } = picture;
    if (lastRequest !== data.program) {
      prepared = prepare(vm, setup, data.program);
      lastRequest = data.program;
      shader = undefined;
    }
    const { code, vars, controls, program } = prepared;
    if (compiler && shader !== null) {
      const { compile, renderer } = await import("./picture/gpu");
      // A missing device or a failed pipeline falls back to WebGL.
      if (picture.webgpu && webgpu === undefined) {
        try {
          webgpu = await (await import("./picture/webgpu")).renderer() ?? null;
        } catch (error) {
          webgpu = null;
          console.warn("WebGPU unavailable", error);
        }
      }
      for (let useGPU = !!(picture.webgpu && webgpu); ; useGPU = false) {
        try {
          if (wgsl !== useGPU) shader = undefined;
          wgsl = useGPU;
          shader ??= compile(vm, compiler, code, vars, wgsl) ?? null;
          if (!shader) break;
          if (!wgsl && webgl === undefined) webgl = renderer() ?? null;
          const draw = wgsl ? webgpu : webgl;
          const result = await draw?.(shader, width, time, height);
          if (!result) break;
          self.postMessage({ result, width, controls, wgsl, ...shader }, { transfer: [result] });
          return;
        } catch (error) {
          if (!wgsl) {
            shader = null;
            console.warn("Could not render this shader in WebGL", error);
            break;
          }
          webgpu = null;
          console.warn("Could not render this shader in WebGPU", error);
        }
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
