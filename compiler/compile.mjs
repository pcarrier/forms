#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { applicationHeader, readApplication } from "./application.mjs";
import { createCompiler } from "./index.mjs";

const argv = process.argv.slice(2);
const options = { stork: !argv.includes("--no-stork"), link: argv.includes("--link") };
const [file, out, ...args] = argv.filter(arg => arg !== "--no-stork" && arg !== "--link");
const help = file === "--help" || file === "-h";
if (help || !file || !out) {
  const command = process.env.npm_lifecycle_event === "compile" ? "pnpm compile" : "formc";
  const usage = `Usage: ${command} [--link] [--no-stork] in.stor out.wasm [name=type ...]
  --link      Include STORM and keep definitions for later calls.
  --no-stork  Compile without the STORK standard library.
  Worker applications declare their inputs in a leading form-application comment.`;
  if (help) console.log(usage);
  else console.error(usage);
  process.exit(help ? 0 : 1);
}
if (options.link && args.length) throw Error("--link cannot be used with typed inputs");
const signature = Object.fromEntries(args.map(arg => {
  const pos = arg.lastIndexOf("=");
  if (pos < 1) throw Error("Expected name=type, got " + arg);
  return [arg.slice(0, pos), arg.slice(pos + 1)];
}));
if (Object.keys(signature).length !== args.length) throw Error("Duplicate input name");
const compiler = readFileSync(new URL("../wasm/compiler.wasm", import.meta.url));
const source = readFileSync(file, "utf8");
const loadRuntime = () => readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));
const header = applicationHeader(source);
let bytes, description;
if (header) {
  if (args.length) throw Error("Worker applications cannot take typed CLI inputs");
  const runtime = loadRuntime();
  const app = await readApplication(header, runtime, path => readFileSync(resolve(dirname(file), path), "utf8"));
  // Ordinary typed and linked programs do not depend on Binaryen.
  const { compileApplication } = await import("./bundle.mjs");
  bytes = compileApplication(compiler, runtime, { ...app, stork: options.stork });
  description = "worker application";
} else {
  const compile = createCompiler(compiler);
  const result = args.length ? compile(source, signature, options)
    : await compile.program(source, loadRuntime, options);
  bytes = result.bytes;
  description = result.resultKind === 0
    ? `includes STORM, ${result.nativeRegions} native region${result.nativeRegions === 1 ? "" : "s"}`
    : "result kind " + JSON.stringify(result.resultKind);
}
if (!WebAssembly.validate(bytes)) throw Error("Compiler emitted invalid Wasm");
writeFileSync(out, bytes);
console.log(out, bytes.length, "bytes,", description);
