import { readFileSync } from "node:fs";
import binaryen from "binaryen";

// Only the build uses these exports to learn the final function and global
// indices. Exporting the writable globals keeps them mutable during optimization.
function runtime() {
  const helpers = ["getFloat", "getString", "emptyVector", "append",
    "emptyMap", "get", "has", "set", "markU32Keys", "accumulate", "copyVector", "copyMap"];
  const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
  const module = binaryen.parseText(`(module
    (memory (export "memory") 1)
    (global $out (export "out") (mut i32) (i32.const 0))
    (global $capacity (export "capacity") (mut i32) (i32.const 0))
    ${read("vector.wat")}
    ${read("map.wat")}
    ${helpers.map(name => `(export "${name}" (func $${name}))`).join("\n")}
  )`, binaryen.Features.BulkMemory | binaryen.Features.BulkMemoryOpt | binaryen.Features.MutableGlobals);
  module.optimize();
  const bytes = Buffer.from(module.emitBinary());
  module.dispose();
  return bytes;
}

// The typed runtime is ordered by dependency: vector readers, vector
// writers, then maps. Keep one template and index its function prefixes.
export function runtimeTemplate(offset) {
  const bytes = runtime();
  const wat = [];
  let p = 8; // magic and version
  function u32() {
    let value = 0, shift = 0, byte;
    do {
      byte = bytes[p++];
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    return value;
  }
  function constant(name, value) {
    wat.push(`(global $${name} i32 (i32.const ${value}))`);
  }
  function store(data) {
    const start = offset;
    wat.push(`(data (i32.const ${offset}) "${data.toString("hex").replace(/../g, "\\$&")}")`);
    offset += data.length;
    return start;
  }
  function embed(name, data, lengths) {
    const size = lengths
      ? `(i32.load offset=${store(lengths)} (i32.shl (global.get $helperCount) (i32.const 2)))`
      : `(i32.const ${data.length})`;
    wat.push(`(func $copy${name} (param $out i32)
      (call $write (local.get $out) (i32.const ${store(data)}) ${size}))`);
  }
  while (p < bytes.length) {
    const start = p, id = bytes[p++], size = u32(), end = p + size;
    if (id === 1) {
      constant("nTypes", u32());
      embed("Types", bytes.subarray(p, end));
    } else if (id === 3 || id === 10) {
      const count = u32(), base = p;
      const lengths = Buffer.alloc((count + 1) * 4);
      for (let i = 1; i <= count; i++) {
        const n = u32(); // Type index in Functions, body length in Code.
        if (id === 10) p += n;
        lengths.writeUInt32LE(p - base, i * 4);
      }
      embed(id === 3 ? "Functions" : "Code", bytes.subarray(base, end), lengths);
    } else if (id === 5 || id === 6) {
      embed(id === 5 ? "Memory" : "Globals", bytes.subarray(start, end));
    } else if (id === 7) {
      for (let n = u32(); n; n--) {
        const length = u32();
        const name = bytes.toString("utf8", p, p + length);
        p += length;
        const kind = bytes[p++], index = u32();
        if (kind === 0 || kind === 3) constant("idx" + name[0].toUpperCase() + name.slice(1), index);
      }
    } else if (id !== 0) throw Error("Unexpected runtime section " + id);
    p = end;
  }
  return { wat: wat.join("\n"), end: offset };
}
