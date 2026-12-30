import { formLoader } from "../interop.js";

export { createFrames } from "../frames.js";

async function load(url) {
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

const storm = once(() => load(new URL("../../wasm/storm.wasm", import.meta.url)));
const compiled = once(async () => WebAssembly.compile(await storm()));
export const form = formLoader({
  interpreter: maxMemoryBytes => maxMemoryBytes === undefined ? compiled() : storm(),
  library: once(async () => new TextDecoder().decode(await load(new URL("../../src/stork.stor", import.meta.url)))),
  link() { throw TypeError("Use @formic.id/compiler to compile Form source"); },
});
