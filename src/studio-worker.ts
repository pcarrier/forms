import createVM from "../wat/runtime.js";
import { scopeNames } from "./sap";
import type { renderer, Shader } from "./picture/gpu";
import { prepare, run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
type Draw = ReturnType<typeof renderer>;
let webgl: Draw | null, webgpu: Draw | null;
let lastRequest: string | undefined, prepared: ReturnType<typeof prepare>;
let shader: Shader | null | undefined, wgsl = false, concert = false;
onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const vm = await ready;
    const { picture, width, height, signals, time = 0 } = data;
    if (!picture || !width || !height) {
      const result = run(vm, data);
      const state = vm.displayVM(0);
      const contexts = state && JSON.parse(state)[5];
      self.postMessage({ result, words: contexts && scopeNames(contexts) });
      return;
    }
    const { setup, compiler, library } = picture;
    if (lastRequest !== data.program || concert !== !!signals) {
      prepared = prepare(vm, setup, data.program);
      lastRequest = data.program;
      concert = !!signals;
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
          shader ??= compile(vm, compiler, code, vars, wgsl, concert) ?? null;
          if (!shader) break;
          if (!wgsl && webgl === undefined) webgl = renderer() ?? null;
          const draw = wgsl ? webgpu : webgl;
          const result = await draw?.(shader, width, time, height, signals);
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
    // Keep the CPU fallback responsive enough to follow the music.
    const scale = concert ? Math.min(1, 128 / Math.max(width, height)) : 1;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const result = run(vm, { program: library + "\n" + program, width: w, height: h, time, signals });
    if (typeof result !== "string") {
      self.postMessage({ result, width: w, controls }, { transfer: [result.buffer] });
    }
  } catch (problem) {
    self.postMessage({ error: (problem as Error).message });
  }
};
