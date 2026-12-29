import { formLoader } from "../interop.js";

export { createFrames } from "../frames.js";

async function load(url) {
  if (url.protocol === "file:") return process.getBuiltinModule("node:fs/promises").readFile(url);
  const response = await fetch(url);
  if (!response.ok) throw Error(`${url} (HTTP ${response.status})`);
  return response.arrayBuffer();
}

function asset(url, decode) {
  let pending;
  return () => pending ??= load(url).then(decode).catch(error => {
    pending = undefined;
    throw error;
  });
}

export const form = formLoader({
  interpreter: asset(new URL("../../wasm/storm.wasm", import.meta.url), bytes => WebAssembly.compile(bytes)),
  library: asset(new URL("../../src/stork.stor", import.meta.url), bytes => new TextDecoder().decode(bytes)),
  link() { throw TypeError("Use @formic.id/compiler to compile Form source"); },
});
