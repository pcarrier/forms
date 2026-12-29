import program from "./band.stor?raw";
import type { Compiler } from "../compiler";

// Each offline preview has its own FFT buffer. All its voices and columns
// use the same compiled program, even when previews render concurrently.
let module: WebAssembly.Module | undefined;
export function bandReader(compile: Compiler, count: number) {
  module ??= new WebAssembly.Module(compile(program, {
    spectrum: "f64[]", first: "u32", blend: "f64", stop: "u32",
  }).bytes);
  const { memory, run } = new WebAssembly.Instance(module).exports as {
    memory: WebAssembly.Memory;
    run(out: number, capacity: number, input: number, first: number, mix: number, stop: number): number;
  };
  // Pass one vector at address zero. Repeat the final bin for interpolation
  // at Nyquist. Even the largest supported FFT fits in the initial page.
  const bins = new Float64Array(memory.buffer, 8, count + 1);
  new DataView(memory.buffer).setUint32(0, bins.length, true);
  return {
    update(spectrum: Uint8Array) {
      bins.set(spectrum);
      bins[count] = spectrum[count - 1];
    },
    level(first: number, mix: number, end: number) {
      return run(0, 0, 0, first, mix, Math.ceil(end));
    },
  };
}
