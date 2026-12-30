import { formLoader } from "./wat/interop.js";

async function load(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`${url} (HTTP ${response.status})`);
  return response;
}

let compiler;
function getCompiler() {
  return compiler ??= Promise.all([
    import("./compiler/index.mjs"),
    load(new URL("./wasm/compiler.wasm", import.meta.url)).then(r => r.arrayBuffer()),
  ]).then(([{ createCompiler }, bytes]) => createCompiler(bytes)).catch(error => {
    compiler = undefined;
    throw error;
  });
}

export async function compileFunction(source, signature, options) {
  const compile = await getCompiler();
  return form(compile(source, signature, options).bytes, {}, options);
}

export const form = formLoader({
  interpreter: () => load(new URL("./wasm/storm.wasm", import.meta.url)).then(r => r.arrayBuffer()),
  library: () => load(new URL("./stork.stor", import.meta.url)).then(r => r.text()),
  async link(source, stork) {
    const [compile, runtime] = await Promise.all([
      getCompiler(),
      load(new URL("./wasm/runtime.wasm", import.meta.url)).then(r => r.arrayBuffer()),
    ]);
    return compile.dynamic(source, runtime, { mixed: true, stork });
  },
});
