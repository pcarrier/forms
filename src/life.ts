import type { Compiler } from "./compiler";
import source from "./life-step.stor?raw";

// Compile the same two words the debugger runs in STORM. Keep their memories
// across frames. No allocation proportional to the area of an empty board.
export function compileLife(compile: Compiler) {
  const { bytes } = compile(source + "\ntally leave",
    { cells: "u32[]", cols: "u32", rows: "u32", population: "u32" });
  const { memory, run } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as {
    memory: WebAssembly.Memory;
    run(out: number, capacity: number, cells: number, cols: number, rows: number, population: number): number;
  };
  const rule = compile(source + "\nscore transition leave", { score: "u32" });
  const decide = new WebAssembly.Instance(new WebAssembly.Module(rule.bytes)).exports.run as
    (out: number, capacity: number, score: number) => number;
  // Nine possible neighbor counts for each of the two states. Evaluate
  // the compiled rule once for each, then use its table for every frame.
  const transitions = Uint8Array.from({ length: 18 }, (_, score) => decide(0, 0, score));

  return (cells: Uint32Array, cols: number, rows: number) => {
    if (!cells.length) return { next: new Uint8Array(), cells: new Uint32Array() };
    const candidates = Math.min(cols * rows, cells.length * 9);
    const capacity = 2 ** Math.ceil(Math.log2(candidates * 2));
    const offset = (cells.length + 3) & ~1;
    const extra = offset * 4 + 4 + capacity * 12 - memory.buffer.byteLength;
    if (extra > 0) memory.grow(Math.ceil(extra / 65536));
    const words = new Uint32Array(memory.buffer);
    words[0] = cells.length;
    words.set(cells, 2);
    run(offset * 4, capacity, 0, cols, rows, cells.length);
    // The tally is complete. Reuse its buckets for the live indices and
    // compact the colored preview in front of the unread key/value pairs.
    const bucket = offset + 1 + capacity * 2;
    const end = offset + 1 + (words[offset] & 0x7fffffff) * 2;
    let visible = 0, live = 0;
    for (let i = offset + 1; i < end; i += 2) {
      const state = transitions[words[i + 1]];
      if (!state) continue;
      const index = words[i];
      words[visible++] = index * 4 + state;
      if (state & 1) words[bucket + live++] = index;
    }
    // The host copies the binary result into STORM before the next call.
    // Only the preview needs its own buffer to transfer to the canvas.
    return {
      next: new Uint8Array(memory.buffer, bucket * 4, live * 4),
      cells: words.slice(0, visible),
    };
  };
}
