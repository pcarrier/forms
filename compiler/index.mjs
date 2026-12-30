import { limitMemory } from "../wat/limits.js";
import { parseFloatText } from "../wat/runtime.js";
import { instantiate } from "./io.mjs";
export { instantiate };

const kinds = new Map([
  ["bool", 3], ["u64", 16], ["u32", 17], ["u16", 18], ["u8", 19],
  ["i64", 32], ["i32", 33], ["i16", 34], ["i8", 35],
  ["f64", 48], ["f32", 49], ["f16", 50], ["f64[]", 60], ["str[]", 61], ["u32[]", 64],
]);
const types = new Map([...kinds].map(([type, kind]) => [kind, type]));
const encode = new TextEncoder();
const decode = new TextDecoder();
class CompilerDiagnostic extends Error {}

const asModule = bytes => bytes instanceof WebAssembly.Module ? bytes : new WebAssembly.Module(bytes);

export function isTypedProgram(bytes) {
  return WebAssembly.Module.customSections(asModule(bytes), "form.signature").length > 0;
}

// See $signatureSection in emit.wat. Unlike the native Wasm types, these
// distinguish signedness, collections, booleans and all the narrow kinds.
export function loadFunction(bytes) {
  const module = asModule(bytes);
  const sections = WebAssembly.Module.customSections(module, "form.signature");
  if (!sections.length) throw TypeError("Missing form.signature. Recompile the typed program and keep its custom sections.");
  if (sections.length !== 1) throw TypeError("Duplicate form.signature section");
  const data = new Uint8Array(sections[0]);
  if (data[0] !== 1) throw TypeError("Unsupported form.signature version");
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const signature = Object.create(null);
  let i = 1;
  while (data[i] !== 0) {
    const type = types.get(data[i++]);
    const end = data.indexOf(0, i);
    if (!type || end <= i) throw TypeError("Invalid input in form.signature");
    const name = utf8.decode(data.subarray(i, end));
    if (Object.hasOwn(signature, name)) throw TypeError("Duplicate input in form.signature");
    signature[name] = type;
    i = end + 1;
  }
  const results = [...data.subarray(i + 1)];
  return instantiate(module, signature, results.length === 1 ? results[0] : results).call;
}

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
    if (options?.timeoutMs !== undefined) throw TypeError("Use compileFunction for timeoutMs");
    if (options?.steps !== undefined || options?.startupSteps !== undefined || options?.manual) {
      throw TypeError("Typed functions do not count STORM steps");
    }
    const { bytes, resultKind } = compile(source, signature, options);
    return instantiate(limitMemory(bytes, options?.maxMemoryBytes), signature, resultKind).call;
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
