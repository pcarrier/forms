import { parseFloatText } from "../wat/runtime.js";
import { instantiate } from "./io.mjs";
export { instantiate };

const kinds = new Map([
  ["bool", 3], ["u64", 16], ["u32", 17], ["u16", 18], ["u8", 19],
  ["i64", 32], ["i32", 33], ["i16", 34], ["i8", 35],
  ["f64", 48], ["f32", 49], ["f16", 50], ["f64[]", 60], ["str[]", 61], ["u32[]", 64],
]);
const encode = new TextEncoder();
const decode = new TextDecoder();
class CompilerDiagnostic extends Error {}

// Each compiler instance is reusable. The returned binaries own their data.
export function createCompiler(bytes) {
  function read(p, n) {
    return decode.decode(new Uint8Array(wasm.memory.buffer, p, n));
  }
  const { exports: wasm } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    host: { parseFloat: (p, n, k) => parseFloatText(read(p, n), k) },
  });
  function input(text) {
    if (typeof text !== "string" || !text.isWellFormed()) throw new TypeError("Expected STOR source");
    return store(encode.encode(text));
  }
  function store(data) {
    const ptr = wasm.alloc(data.length);
    new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
    return [ptr, data.length];
  }

  function compile(source, signature = {}, { stork = true } = {}) {
    const declarations = Object.entries(signature).map(([name, kind]) => {
      if (!name || !name.isWellFormed() || /[\s\p{Cc}\p{Cs}%#"'\\()[\]{}]/u.test(name)) {
        throw new TypeError("Invalid input name " + name);
      }
      if (!kinds.has(kind)) throw new TypeError("Unsupported input type " + kind);
      return name + " #u8 " + kinds.get(kind);
    });
    wasm.reset(!stork);
    const result = wasm.compile(...input(source), ...input("{ " + declarations.join(" ") + " }"));
    const bytes = output(result);
    const resultKind = wasm.resultKind.value || Array.from(contents(wasm.resultKinds.value));
    return { bytes, resultKind };
  }
  function contents(ptr) {
    const header = new DataView(wasm.memory.buffer, ptr, 12);
    const p = header.getUint32(8, true), n = header.getUint32(4, true);
    return new Uint8Array(wasm.memory.buffer, p, n);
  }
  function output(result) {
    if (!result) throw new CompilerDiagnostic(decode.decode(contents(wasm.error())));
    return contents(result).slice();
  }
  compile.callable = (source, signature = {}, options) => {
    const { bytes, resultKind } = compile(source, signature, options);
    return instantiate(bytes, signature, resultKind).call;
  };
  compile.shader = (source, { stork = true } = {}) => {
    wasm.reset(!stork);
    return output(wasm.shader(...input(source)));
  };
  compile.dynamic = (source, runtime, { mixed = false, suspend = false, stork = true } = {}) => {
    wasm.reset(!stork);
    const template = runtime instanceof Uint8Array ? runtime : new Uint8Array(runtime);
    return output(wasm.dynamic(...input(source), ...store(template), mixed, suspend));
  };
  compile.program = async (source, loadRuntime, { stork = true, link = false } = {}) => {
    if (!link) {
      try {
        return compile(source, {}, { stork });
      } catch (error) {
        // Only a compiler diagnostic can mean that the stack is dynamic.
        if (!(error instanceof CompilerDiagnostic)) throw error;
      }
    }
    const bytes = compile.dynamic(source, await loadRuntime(), { mixed: true, stork });
    return { bytes, resultKind: 0, nativeRegions: wasm.mixedCount.value };
  };
  return compile;
}
