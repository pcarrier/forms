import { createCompiler } from "../index.mjs";
import { formLoader } from "../../wat/interop.js";

export { createCompiler };
export { createFrames } from "../../wat/frames.js";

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

export const form = formLoader({
  interpreter: once(() => load(new URL("../../wasm/storm.wasm", import.meta.url))),
  library: once(async () => new TextDecoder().decode(await load(new URL("../../src/stork.stor", import.meta.url)))),
  link: async (source, stork) => (await compileProgram(source, { link: true, stork })).bytes,
});

export async function compileProgram(source, options) {
  return (await getCompiler()).program(source, getRuntime, options);
}

export async function compileFunction(source, signature, options) {
  const compile = await getCompiler();
  return form(compile(source, signature, options).bytes, {}, options);
}
