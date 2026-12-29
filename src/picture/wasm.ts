import type { Compiler } from "../compiler";
import { signalCount, signalNames } from "./signals";

// Match the binding numbers used by pack.stor. Sliders form the innermost scope.
const music = "{ " + signalNames.map((name, i) => name + " %" + (139 + i)).join(" ")
  + " spectrum %151 screen-x %152 } enter";
const offset = signalCount * Float64Array.BYTES_PER_ELEMENT;

type Raster = {
  memory: WebAssembly.Memory;
  run(width: number, height: number, seconds: number, start: number, end: number): void;
};

export function compileRaster(compile: Compiler, library: string, code: string, vars = "{ }", concert = false) {
  const bytes = compile.shader([
    concert ? music : "", library, vars + " enter", code, "%9 %9", concert ? "leave" : "",
  ].join("\n"));
  const { memory, run } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    math: { sin: Math.sin, cos: Math.cos, atan2: Math.atan2, log: Math.log },
  }).exports as Raster;
  return {
    file: new Blob([bytes], { type: "application/wasm" }),
    draw(width: number, height: number, time = 0, signals?: number[], progress?: (pixels: number) => void) {
      const length = width * height * 4;
      const extra = offset + length - memory.buffer.byteLength;
      if (extra > 0) memory.grow(Math.ceil(extra / 65536));
      if (concert) {
        const inputs = new Float64Array(memory.buffer, 0, signalCount);
        inputs.fill(0);
        if (signals) inputs.set(signals);
      }
      // Report completed strips to the worker watchdog, even at 4K.
      const rows = Math.max(1, Math.floor(262144 / width));
      try {
        for (let start = 0; start < height; start += rows) {
          const end = Math.min(start + rows, height);
          run(width, height, time / 1000, start, end);
          if (end < height) progress?.(end * width);
        }
      } catch (problem) {
        if (problem instanceof WebAssembly.RuntimeError) throw Error("Each channel must be finite.");
        throw problem;
      }
      return new Uint8ClampedArray(memory.buffer, offset, length).slice();
    },
  };
}
