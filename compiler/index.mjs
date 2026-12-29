import { parseFloatText } from "../wat/runtime.js";
export { instantiate } from "./io.mjs";

const kinds = new Map([
  ["bool", 3], ["u64", 16], ["u32", 17], ["u16", 18], ["u8", 19],
  ["i64", 32], ["i32", 33], ["i16", 34], ["i8", 35],
  ["f64", 48], ["f32", 49], ["f64[]", 60], ["str[]", 61],
]);
const encode = new TextEncoder();
const decode = new TextDecoder();

// Each compiler instance is reusable. The returned binaries own their data.
export function createCompiler(bytes) {
  function read(p, n) {
    return decode.decode(new Uint8Array(wasm.memory.buffer, p, n));
  }
  const { exports: wasm } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    host: { parseFloat: (p, n, k) => parseFloatText(read(p, n), k) },
  });
  function input(text) {
    const data = encode.encode(text);
    const ptr = wasm.alloc(data.length);
    new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
    return [ptr, data.length];
  }

  function compile(source, signature = {}) {
    if (typeof source !== "string" || !source.isWellFormed()) throw new TypeError("Expected STOR source");
    const declarations = Object.entries(signature).map(([name, kind]) => {
      if (!name || !name.isWellFormed() || /[\s\p{Cc}\p{Cs}%#"'\\()[\]{}]/u.test(name)) {
        throw new TypeError("Invalid input name " + name);
      }
      if (!kinds.has(kind)) throw new TypeError("Unsupported input type " + kind);
      return name + " #u8 " + kinds.get(kind);
    });
    wasm.reset();
    const result = wasm.compile(...input(source), ...input("{ " + declarations.join(" ") + " }"));
    return { bytes: output(result), resultKind: wasm.resultKind.value };
  }
  function output(result) {
    const header = new DataView(wasm.memory.buffer, result || wasm.error(), 12);
    const p = header.getUint32(8, true), n = header.getUint32(4, true);
    if (!result) throw new Error(read(p, n));
    return new Uint8Array(wasm.memory.buffer, p, n).slice();
  }
  compile.shader = source => {
    if (typeof source !== "string" || !source.isWellFormed()) throw new TypeError("Expected STOR source");
    wasm.reset();
    return output(wasm.shader(...input(source)));
  };
  return compile;
}
