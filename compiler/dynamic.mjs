import binaryen from "binaryen";

const f = binaryen.Features;
export const features = f.BulkMemory | f.BulkMemoryOpt | f.Multivalue | f.SignExt | f.NontrappingFPToInt | f.MutableGlobals;

// Work out the link layout once, after Binaryen has reordered the functions.
// The WAT compiler copies the shared bytes from a separately loaded template.
// Only the run body, section lengths and final passive data segment vary.
export function dynamicTemplate(source) {
  const mod = binaryen.parseText(source, features);
  mod.optimize();
  if (!mod.validate()) throw Error("Invalid STORM runtime");
  const bytes = Buffer.from(mod.emitBinary());
  mod.dispose();

  const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes));
  if (imports.some(i => i.kind !== "function")) throw Error("Unexpected runtime import");
  const functions = new Map();
  let p = 8, prefix, code, codeEnd, body, rest, data, segments;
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
    const start = p, id = bytes[p++], size = u32(), end = p + size;
    if (id === 7) {
      for (let n = u32(); n; n--) {
        const length = u32(), name = bytes.toString("utf8", p, p + length);
        p += length;
        const kind = bytes[p++], index = u32();
        if (kind === 0) functions.set(name, index);
      }
    } else if (id === 12) {
      prefix = start;
    } else if (id === 10) {
      prefix ??= start;
      code = p;
      codeEnd = end;
      const count = u32();
      for (let i = 0; i < count; i++) {
        const pos = p, length = u32();
        p += length;
        if (i + imports.length === functions.get("run")) {
          body = pos;
          rest = p;
        }
      }
      if (p !== end) throw Error("Invalid runtime code layout");
    } else if (id === 11) {
      if (!body || end !== bytes.length) throw Error("Unexpected runtime layout");
      segments = u32();
      data = p;
    }
    p = end;
  }
  if (!data || !body) throw Error("Missing runtime section");
  const copy = (start, end) => `local.get $s local.get $seed i32.const ${start} i32.add i32.const ${end - start} call $write`;
  const wat = `
    ${[...functions].filter(([name]) => name.startsWith("dyn"))
      .map(([name, index]) => `(global $${name}Index i32 (i32.const ${index}))`).join("\n")}
    (global $sourceSegment i32 (i32.const ${segments}))
    (global $runtimeSize i32 (i32.const ${bytes.length}))
    (func $dynamicModule (param $seed i32) (param $source i32) (param $size i32) (result i32)
      (local $out i32) (local $s i32)
      local.get $seed i32.const ${prefix} call $str local.set $out
      call $buffer local.tee $s i32.const ${segments + 1} call $uleb
      local.get $out i32.const 12 local.get $s call $section
      call $buffer local.set $s
      ${copy(code, body)}
      local.get $s call $functionBody call $sized
      ${copy(rest, codeEnd)}
      local.get $out i32.const 10 local.get $s call $section
      call $buffer local.tee $s i32.const ${segments + 1} call $uleb
      ${copy(data, bytes.length)}
      local.get $s i32.const 1 call $byte
      ;; Prefix the source with the compiler's copy of STORK when requested.
      local.get $s global.get $bootstrapSize local.get $size i32.add call $uleb
      local.get $s i32.const 8192 global.get $bootstrapSize call $write
      local.get $s local.get $source local.get $size call $write
      local.get $out i32.const 11 local.get $s call $section
      local.get $out)`;
  return { bytes, wat };
}
