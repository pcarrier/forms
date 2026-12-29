import { readFileSync, writeFileSync } from "node:fs";
import { createCompiler } from "./index.mjs";

const [file, out, ...args] = process.argv.slice(2);
if (!file || !out) throw Error("Usage: node compiler/compile.mjs in.stor out.wasm [name=type ...]");
const signature = Object.fromEntries(args.map(arg => {
  const pos = arg.lastIndexOf("=");
  if (pos < 1) throw Error("Expected name=type, got " + arg);
  return [arg.slice(0, pos), arg.slice(pos + 1)];
}));
if (Object.keys(signature).length !== args.length) throw Error("Duplicate input name");
const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const source = readFileSync(file, "utf8");
const { bytes, resultKind, nativeRegions } = args.length ? compile(source, signature)
  : await compile.program(source, () => readFileSync(new URL("../wasm/runtime.wasm", import.meta.url)));
if (!WebAssembly.validate(bytes)) throw Error("Compiler emitted invalid Wasm");
writeFileSync(out, bytes);
console.log(out, bytes.length, "bytes,", resultKind === 0
  ? `includes STORM, ${nativeRegions} native region${nativeRegions === 1 ? "" : "s"}`
  : "result kind " + JSON.stringify(resultKind));
