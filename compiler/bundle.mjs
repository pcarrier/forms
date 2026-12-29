import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import binaryen from "binaryen";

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

// Link typed Form functions into a general program at build time. Their
// addresses now refer to the same memory as STORM's heap. The application
// supplies the argument and result layouts in its WAT bindings.
export function bundle(program, bindings, { kernels, words, features, exports, suspend = false }) {
  const dir = mkdtempSync(join(tmpdir(), "form-"));
  const args = [];
  function add(name, bytes) {
    const file = join(dir, args.length + ".wasm");
    writeFileSync(file, bytes);
    args.push(file, name);
  }
  try {
    add("form", program);
    const bridge = binaryen.parseText(bindings, features);
    if (!bridge.validate()) throw Error("Invalid application bindings");
    add("bindings", bridge.emitBinary());
    bridge.dispose();
    for (const [name, bytes] of Object.entries(kernels)) {
      const mod = binaryen.readBinary(bytes);
      const memory = binaryen.getExportInfo(mod.getExport("memory")).value;
      mod.removeExport("memory");
      mod.addMemoryImport(memory, "form", "memory");
      add(name, mod.emitBinary());
      mod.dispose();
    }
    const merge = fileURLToPath(import.meta.resolve("binaryen/bin/wasm-merge"));
    const out = join(dir, "bundle.wasm");
    // Each generated module exports run. Renaming collisions keeps the
    // kernel imports resolvable until the merger has wired up their calls.
    execFileSync(process.execPath, [
      merge, ...args, "--enable-bulk-memory", "--enable-bulk-memory-opt",
      "--enable-multivalue", "--enable-sign-ext", "--enable-nontrapping-float-to-int",
      "--enable-mutable-globals", "--rename-export-conflicts", "-o", out,
    ]);
    const linked = binaryen.readBinary(readFileSync(out));
    linked.setFeatures(features);
    bindNative(linked, words);
    if (suspend) {
      // A frame-driven host resumes the pending stream with advance().
      // Do not drain it or serialize the stack on the first frame.
      const finish = binaryen.getExportInfo(linked.getExport("dynFinish")).value;
      binaryen.Function.setBody(linked.getFunction(finish), linked.i32.const(0));
    }
    // Drop compiler stubs, kernel entry points and unused runtime APIs.
    for (let i = linked.getNumExports(); i--;) {
      const { name } = binaryen.getExportInfo(linked.getExportByIndex(i));
      if (!exports.includes(name)) linked.removeExport(name);
    }
    if (!linked.validate()) throw Error("Invalid native bindings");
    linked.optimize();
    if (!linked.validate()) throw Error("Invalid linked program");
    const bytes = linked.emitBinary();
    linked.dispose();
    const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes));
    for (const item of imports) {
      if (["form", "bindings", ...Object.keys(kernels)].includes(item.module)) {
        throw Error("Unresolved import " + item.module + "." + item.name);
      }
    }
    return bytes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
