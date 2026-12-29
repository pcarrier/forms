import { createCompiler } from "../index.mjs";
import initVM from "../../wat/runtime.js";
import { createSession as openSession } from "../../wat/interop.js";

export { createCompiler, instantiate } from "../index.mjs";
export { createFrames } from "../../wat/frames.js";
export { bindWords, RUNNING, FAULT, HALT, YIELDED, YIELD, UNDEF } from "../../wat/runtime.js";

async function load(url) {
  // Keep the Wasm URLs visible to bundlers and Node builtins out of browser builds.
  if (url.protocol === "file:") return process.getBuiltinModule("node:fs/promises").readFile(url);
  const response = await fetch(url);
  if (!response.ok) throw Error(`${url} (HTTP ${response.status})`);
  return response.arrayBuffer();
}

function once(start) {
  let pending;
  return () => pending ??= start().catch(error => {
    pending = undefined;
    throw error;
  });
}

export const getCompiler = once(async () =>
  createCompiler(await load(new URL("../../wasm/compiler.wasm", import.meta.url))));
const getRuntime = once(() => load(new URL("../../wasm/runtime.wasm", import.meta.url)));

export async function compileProgram(source, options) {
  return (await getCompiler()).program(source, getRuntime, options);
}

export async function compileFunction(source, signature, options) {
  return (await getCompiler()).callable(source, signature, options);
}

export async function createVM(bytes, imports) {
  return initVM(bytes ?? await load(new URL("../../wasm/storm.wasm", import.meta.url)), imports);
}

export async function createSession(program, options = {}) {
  const bytes = typeof program === "string"
    ? (await compileProgram(program, { link: true, stork: options.stork })).bytes
    : program;
  return openSession(bytes, options);
}
