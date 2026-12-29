import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import binaryen from "binaryen";
import { assemble } from "../wat/assemble.mjs";
import { loopCharges } from "./charges.mjs";
import { bundle } from "./bundle.mjs";
import { createCompiler } from "./index.mjs";
import { formTokens } from "../src/syntax.ts";
import { runtimeTemplate } from "./link.mjs";
import { dynamicTemplate } from "./dynamic.mjs";
import { shaderTemplate } from "./shader.mjs";

const read = file => readFileSync(new URL(file, import.meta.url));
// The compiler owns its first page. Keep the shared reader's scratch space
// and literal pool intact, then store the library and preassembled helpers.
const stork = read("../src/stork.stor").toString();
const library = Buffer.from([...formTokens(stork)]
  .filter(token => token.kind !== "comment")
  .map(({ start, end }) => stork.slice(start, end)).join(" "));
const runtime = runtimeTemplate(8192 + library.length);
const shader = shaderTemplate(runtime.end);
if (shader.end > 65536) throw Error("Compiler data overlaps the heap");
const f = binaryen.Features;
const features = f.BulkMemory | f.BulkMemoryOpt | f.Multivalue | f.SignExt | f.NontrappingFPToInt | f.MutableGlobals;
const libraryData = `"${library.toString("hex").replace(/../g, "\\$&")}"`;
const librarySize = `(global $librarySize i32 (i32.const ${library.length}))`;
const dynamic = dynamicTemplate(assemble(`
  (data $library ${libraryData})
  ${librarySize}
  ${read("dynamic-runtime.wat")}`), features);
const source = assemble(`
  (data (i32.const 8192) ${libraryData})
  ${librarySize}
  ${dynamic.wat}
  ${read("dynamic.wat")}
  ${await loopCharges(dynamic.bytes, library.toString())}
  ${read("mixed.wat")}
  ${runtime.wat}
  ${shader.wat}
  ${read("emit.wat")}
  ${read("integer.wat")}
  ${read("half.wat")}
  ${read("cast.wat")}
  ${read("access.wat")}
  ${read("words.wat")}
  ${read("quotations.wat")}
  ${read("recursion.wat")}
  ${read("compile.wat")}
  ${read("shader.wat")}`);
const mod = binaryen.parseText(source, features);
// Keep just the reader and Form operations the compiler uses.
const keep = new Set(["memory", "alloc", "reset", "compile", "dynamic", "mixedCount", "shader", "error", "resultKind", "resultKinds"]);
for (let i = mod.getNumExports(); i--;) {
  const { name } = binaryen.getExportInfo(mod.getExportByIndex(i));
  if (!keep.has(name)) mod.removeExport(name);
}
mod.optimize();
if (!mod.validate()) throw Error("Invalid compiler");
const bytes = mod.emitBinary();
mod.dispose();
const dir = new URL("../wasm/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("compiler.wasm", dir), bytes);
writeFileSync(new URL("runtime.wasm", dir), dynamic.bytes);
console.log("Form compiler assembled (" + bytes.length + " bytes)");

// Ship the interactive program, STORK and its two typed functions as one
// module. Only the native code needs to contain the simulation rules.
const compile = createCompiler(bytes);
const rules = read("../src/life-step.stor").toString();
const program = compile.dynamic(read("../public/life.stor").toString(), dynamic.bytes);
const life = bundle(program, read("../src/life.wat").toString(), {
  features, suspend: true,
  kernels: {
    tally: compile(rules + "\ntally leave",
      { cells: "u32[]", cols: "u32", rows: "u32" }).bytes,
    transition: compile(rules + "\nscore transition leave", { score: "u32" }).bytes,
  },
  words: { "life-step": 7, "yield-frame": 0, "canvas-event": 0, "life-resize": 4, "life-edit": 3 },
  exports: ["memory", "init", "run", "advance", "status", "error", "fail",
    "alloc", "empty", "bind", "parseJSON"],
});
writeFileSync(new URL("life.wasm", dir), life);
console.log("Life linked (" + life.length + " bytes)");
