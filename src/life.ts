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
  const transitions = Array.from({ length: 18 }, (_, score) => decide(0, 0, score));

  return (cells: Uint32Array, cols: number, rows: number) => {
    if (!cells.length) return "{ }";
    const candidates = Math.min(cols * rows, cells.length * 9);
    const capacity = 2 ** Math.ceil(Math.log2(candidates * 2));
    const offset = (cells.length + 3) & ~1;
    const extra = offset * 4 + 4 + capacity * 12 - memory.buffer.byteLength;
    if (extra > 0) memory.grow(Math.ceil(extra / 65536));
    const words = new Uint32Array(memory.buffer);
    words[0] = cells.length;
    words.set(cells, 2);
    run(offset * 4, capacity, 0, cols, rows, cells.length);
    // The high bit marks integer keys. Skip untouched dead cells at the
    // boundary, so only colored cells cross back into STORM.
    const end = offset + 1 + (words[offset] & 0x7fffffff) * 2;
    let result = "{";
    for (let i = offset + 1; i < end; i += 2) {
      const state = transitions[words[i + 1]];
      if (state) result += " #u32 " + words[i] + " #u32 " + state;
    }
    return result + " }";
  };
}
