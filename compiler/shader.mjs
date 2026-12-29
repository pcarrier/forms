import { readFileSync } from "node:fs";
import binaryen from "binaryen";

// Freeze the math imports, coordinate calculation, pixel loop and output
// encoding at build time. Leave the final shade function for the compiler.
export function shaderTemplate(offset) {
  const module = binaryen.parseText("(module\n" + readFileSync(new URL("raster.wat", import.meta.url), "utf8") + "\n)",
    binaryen.Features.NontrappingFPToInt);
  if (!module.validate()) throw Error("Invalid raster template");
  const names = ["sin", "cos", "atan2", "log", "color", "spectrum"];
  const functions = Array.from({ length: module.getNumFunctions() }, (_, i) =>
    binaryen.getFunctionInfo(module.getFunctionByIndex(i)).name);
  if (functions.at(-1) !== "shade") throw Error("Expected shade at end of module");
  const wat = names.map(name => {
    const index = functions.indexOf(name);
    if (index < 0) throw Error("Missing shader helper " + name);
    return `(global $shader_${name} i32 (i32.const ${index}))`;
  });
  const bytes = Buffer.from(module.emitBinary());
  module.dispose();
  let p = 8;
  function u32() {
    let n = 0, shift = 0, byte;
    do {
      byte = bytes[p++];
      n |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    return n;
  }
  while (p < bytes.length) {
    const start = p, id = bytes[p++], size = u32();
    if (id !== 10) { p += size; continue; }
    const bodies = p;
    for (let n = u32(); n > 1; n--) {
      const length = u32();
      p += length;
    }
    const data = Buffer.concat([bytes.subarray(0, start), bytes.subarray(bodies, p)]);
    wat.push(`(data (i32.const ${offset}) "${data.toString("hex").replace(/../g, "\\$&")}")
      (func $shaderModule (result i32)
        (local $out i32) (local $s i32)
        i32.const ${offset} i32.const ${start} call $str local.set $out
        i32.const ${offset + start} i32.const ${p - bodies} call $str local.set $s
        local.get $s call $functionBody call $sized
        local.get $out i32.const 10 local.get $s call $section
        local.get $out)`);
    return { wat: wat.join("\n"), end: offset + data.length };
  }
  throw Error("Missing raster code section");
}
