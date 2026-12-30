import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import binaryen from "binaryen";
import { features } from "./dynamic.mjs";
import { createCompiler } from "./index.mjs";

// Reserve the first word slots for this application's native bindings.
// Each receives the address of the first argument and returns a Form.
// Only the remaining (browser) words go through host.word.
function bindNative(mod, words) {
  const entries = Object.entries(words);
  if (!entries.length) return;
  const { i32 } = binaryen.Type;
  const slot = () => mod.local.get(0, i32);
  const base = () => mod.local.get(1, i32);
  for (let i = 0; i < mod.getNumFunctions(); i++) {
    const fn = binaryen.getFunctionInfo(mod.getFunctionByIndex(i));
    if (fn.module !== "host" || fn.base !== "word") continue;
    mod.removeFunction(fn.name);
    mod.addFunctionImport("browser", "host", "word", fn.params, i32);
    const index = mod.i32.sub(slot(), mod.i32.const(entries.length));
    let dispatch = mod.call("browser", [index, base()], i32);
    for (const [i, [name, arity]] of entries.entries()) {
      if (!Number.isInteger(arity) || arity < 0 || arity > 255 || !mod.getExport(name)) {
        throw Error("Invalid native word " + name);
      }
      const target = binaryen.getExportInfo(mod.getExport(name)).value;
      const match = mod.i32.eq(slot(), mod.i32.const(i));
      dispatch = mod.if(match, mod.call(target, [base()], i32), dispatch);
    }
    mod.addFunction(fn.name, fn.params, i32, [], dispatch);
    mod.addCustomSection("form.words", Buffer.from(JSON.stringify(entries)));
    return;
  }
  throw Error("Missing host.word import");
}

// Typed functions normally own their memory. In a bundle, their arguments
// and results are addresses in the main module's memory.
function shareMemory(bytes, name = "run") {
  const mod = binaryen.readBinary(bytes);
  try {
    const memory = binaryen.getExportInfo(mod.getExport("memory")).value;
    mod.removeExport("memory");
    mod.addMemoryImport(memory, "form", "memory");
    if (name !== "run") {
      const run = binaryen.getExportInfo(mod.getExport("run")).value;
      mod.removeExport("run");
      mod.addFunctionExport(run, name);
    }
    return mod.emitBinary();
  } finally {
    mod.dispose();
  }
}

function merge(modules) {
  const dir = mkdtempSync(join(tmpdir(), "form-"));
  try {
    const args = [];
    for (const [name, bytes] of modules) {
      const file = join(dir, args.length + ".wasm");
      writeFileSync(file, bytes);
      args.push(file, name);
    }
    // Each kernel exports run. Let wasm-merge resolve imports by module
    // name before removing duplicate exports from the final application.
    const tool = fileURLToPath(import.meta.resolve("binaryen/bin/wasm-merge"));
    return execFileSync(process.execPath, [
      tool, ...args, "--enable-bulk-memory", "--enable-bulk-memory-opt",
      "--enable-multivalue", "--enable-sign-ext", "--enable-nontrapping-float-to-int",
      "--enable-mutable-globals", "--rename-export-conflicts", "-o", "-",
    ], { maxBuffer: Infinity });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function compileBindings(bindings) {
  const bridge = binaryen.parseText(bindings, features);
  try {
    if (!bridge.validate()) throw Error("Invalid application bindings");
    return bridge.emitBinary();
  } finally {
    bridge.dispose();
  }
}

// Keep the entry point's typed signature and add named Form functions
// without linking the interpreter. Only the main module owns memory.
export function bundleFunctions(main, functions, sections, { bindings, data = [] } = {}) {
  const modules = new Map([["form", main]]);
  if (bindings) modules.set("bindings", compileBindings(bindings));
  for (const [name, bytes] of Object.entries(functions)) {
    if (modules.has(name) || name === "memory" || name === "run") throw Error("Reserved export " + name);
    modules.set(name, shareMemory(bytes, name));
  }
  const linked = binaryen.readBinary(merge(modules));
  // These are process-wide settings. Other pages use the same Binaryen instance.
  const shrink = binaryen.getShrinkLevel();
  const generateStack = binaryen.getGenerateStackIR();
  const optimizeStack = binaryen.getOptimizeStackIR();
  try {
    linked.setFeatures(features);
    if (data.length && linked.getNumDataSegments()) throw Error("The entry point has static data");
    // Inline first, then shrink the linked code and its stack operations.
    linked.optimize();
    if (bindings) {
      binaryen.setShrinkLevel(2);
      linked.optimize();
      linked.optimize();
      binaryen.setGenerateStackIR(true);
      binaryen.setOptimizeStackIR(true);
    }
    // Attach the tables after Binaryen's memory packing pass. Splitting
    // zero-filled runs into many segments adds offsets that compress poorly.
    if (data.length) {
      const { initial, max } = linked.getMemoryInfo();
      const name = binaryen.getExportInfo(linked.getExport("memory")).value;
      linked.setMemory(initial, max ?? -1, null, data.map(({ offset, bytes }) =>
        ({ offset: linked.i32.const(offset), data: bytes })), false, false, name);
    }
    for (const [name, data] of Object.entries(sections)) linked.addCustomSection(name, data);
    if (!linked.validate()) throw Error("Invalid linked functions");
    return linked.emitBinary();
  } finally {
    binaryen.setShrinkLevel(shrink);
    binaryen.setGenerateStackIR(generateStack);
    binaryen.setOptimizeStackIR(optimizeStack);
    linked.dispose();
  }
}

// A frame-driven application only needs the VM entry points used by
// the worker. Removing the rest lets Binaryen discard the debugger.
const workerExports = new Set(["memory", "init", "run", "deferStart", "advance", "steps", "status", "error", "fail",
  "alloc", "empty", "bind", "parseJSON"]);

export function compileApplication(compiler, runtime, { source, bindings, kernels, words, stork = true }) {
  const compile = createCompiler(compiler);
  const modules = new Map([["form", compile.dynamic(source, runtime, { suspend: true, stork })]]);
  modules.set("bindings", compileBindings(bindings));
  for (const [name, kernel] of Object.entries(kernels)) {
    if (modules.has(name)) throw Error("Reserved module name " + name);
    modules.set(name, shareMemory(compile(kernel.source, kernel.signature, { stork }).bytes));
  }

  const linked = binaryen.readBinary(merge(modules));
  try {
    linked.setFeatures(features);
    bindNative(linked, words);
    for (let i = linked.getNumExports(); i--;) {
      const { name } = binaryen.getExportInfo(linked.getExportByIndex(i));
      if (!workerExports.has(name)) linked.removeExport(name);
    }
    if (!linked.validate()) throw Error("Invalid native bindings");
    linked.optimize();
    if (!linked.validate()) throw Error("Invalid linked program");
    const bytes = linked.emitBinary();
    for (const item of WebAssembly.Module.imports(new WebAssembly.Module(bytes))) {
      if (modules.has(item.module)) throw Error("Unresolved import " + item.module + "." + item.name);
    }
    return bytes;
  } finally {
    linked.dispose();
  }
}
