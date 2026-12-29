import { createCompiler, type Compiler, type ProgramOptions } from "../compiler/index.mjs";
export { instantiate, type Compiler, type Signature } from "../compiler/index.mjs";

async function load() {
  const response = await fetch(new URL("../wasm/compiler.wasm", import.meta.url));
  if (!response.ok) throw Error("Could not load the Form compiler.");
  return createCompiler(await response.arrayBuffer());
}

// Share one compiler per worker. Allow a retry after a failed download.
let pending: Promise<Compiler> | undefined;
export function getCompiler(): Promise<Compiler> {
  return pending ??= load().catch(error => {
    pending = undefined;
    throw error;
  });
}

export async function compileProgram(source: string, options?: ProgramOptions) {
  const compile = await getCompiler();
  return compile.program(source, async () => {
    const response = await fetch(new URL("../wasm/runtime.wasm", import.meta.url));
    if (!response.ok) throw Error("Could not load the STORM runtime.");
    return response.arrayBuffer();
  }, options);
}
