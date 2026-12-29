import { readFileSync } from "node:fs";
import binaryen from "binaryen";

// Keep all helpers alive through optimization. Only the build uses these
// exports, to learn the final function indices from the assembled module.
function runtime() {
  const helpers = ["setup", "getFloat", "getString", "emptyVector", "append",
    "emptyMap", "get", "has", "set", "markU32Keys"];
  const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
  const module = binaryen.parseText(`(module
    (memory (export "memory") 1)
    (global $out (mut i32) (i32.const 0))
    (global $capacity (mut i32) (i32.const 0))
    (func $setup (param i32 i32)
      local.get 0 global.set $out
      local.get 1 global.set $capacity)
    ${read("vector.wat")}
    ${read("map.wat")}
    ${helpers.map(name => `(export "${name}" (func $${name}))`).join("\n")}
  )`, binaryen.Features.BulkMemory | binaryen.Features.BulkMemoryOpt);
  module.optimize();
  const bytes = Buffer.from(module.emitBinary());
  module.dispose();
  return bytes;
}

// The compiler appends one type, function and body. Preserve their section
// contents verbatim after the count, and copy memory and globals whole.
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
  function embed(name, data) {
    wat.push(`(data (i32.const ${offset}) "${data.toString("hex").replace(/../g, "\\$&")}")`,
      `(func $copy${name} (param $out i32)
        (call $write (local.get $out) (i32.const ${offset}) (i32.const ${data.length})))`);
    offset += data.length;
  }
  const storage = [];
  while (p < bytes.length) {
    const start = p, id = bytes[p++], size = u32(), end = p + size;
    if (id === 1 || id === 3 || id === 10) {
      const count = u32();
      if (id !== 10) constant(id === 1 ? "nTypes" : "nFuncs", count);
      embed(id === 1 ? "Types" : id === 3 ? "Functions" : "Code", bytes.subarray(p, end));
    } else if (id === 5 || id === 6) {
      storage.push(bytes.subarray(start, end));
    } else if (id === 7) {
      for (let n = u32(); n; n--) {
        const length = u32();
        const name = bytes.toString("utf8", p, p + length);
        p += length;
        const kind = bytes[p++], index = u32();
        if (kind === 0) constant("idx" + name[0].toUpperCase() + name.slice(1), index);
      }
    } else if (id !== 0) throw Error("Unexpected runtime section " + id);
    p = end;
  }
  embed("Storage", Buffer.concat(storage));
  return { wat: wat.join("\n"), end: offset };
}
