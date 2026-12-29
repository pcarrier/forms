import createVM from "../wat/runtime.js";
import { scopeNames } from "./sap";
import type { renderer, Shader } from "./picture/gpu";
import { prepare, run, type Job } from "./studio-run";

// Edited and shared programs never run on the UI thread.
const ready = createVM();
type Backend = { draw?: ReturnType<typeof renderer> | null; shader?: Shader | null };
const webgpu: Backend = {}, webgl: Backend = {};
let lastRequest: string | undefined, prepared: ReturnType<typeof prepare>, concert = false;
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
      webgpu.shader = webgl.shader = undefined;
    }
    const { code, vars, controls, program } = prepared;
    if (compiler && picture.renderer !== "wasm") {
      // Cache missing devices across frames, failed shaders only for this draft.
      for (const backend of picture.renderer === "webgl" ? [webgl] : [webgpu, webgl]) {
        if (backend.draw === null || backend.shader === null) continue;
        const wgsl = backend === webgpu;
        try {
          const { compile, renderer } = await import("./picture/gpu");
          backend.draw ??= (wgsl ? await (await import("./picture/webgpu")).renderer() : renderer()) ?? null;
          if (!backend.draw) continue;
          backend.shader ??= compile(vm, compiler, code, vars, wgsl, concert) ?? null;
          if (!backend.shader) continue;
          const result = await backend.draw(backend.shader, width, time, height, signals);
          if (!result) continue;
          self.postMessage({ result, width, controls, wgsl, ...backend.shader }, { transfer: [result] });
          return;
        } catch (error) {
          if (!backend.draw) backend.draw = null;
          else if (wgsl) backend.draw = undefined;
          backend.shader = null;
          console.warn(wgsl ? "WebGPU unavailable" : "Could not render this shader in WebGL", error);
        }
      }
    }
    const result = run(vm, { program: library + "\n" + program, width, height, time, signals },
      progress => self.postMessage({ progress }));
    if (typeof result !== "string") {
      self.postMessage({ result, width, controls }, { transfer: [result.buffer] });
    }
  } catch (problem) {
    self.postMessage({ error: (problem as Error).message });
  }
};
