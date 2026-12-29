import createVM, { bindWords, RUNNING, FAULT } from "./wat/runtime.js";
export { RUNNING, FAULT, HALT, YIELDED, YIELD, UNDEF } from "./wat/runtime.js";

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
  return (await getCompiler()).callable(source, signature, options);
}

async function link(program, stork) {
  const [source, compile, runtime] = await Promise.all([
    program, getCompiler(),
    load(new URL("./wasm/runtime.wasm", import.meta.url)).then(r => r.arrayBuffer()),
  ]);
  // Even a fully typed script can call a word redefined by its host. Keep
  // STORM linked and allow native regions with checked word bindings.
  return compile.dynamic(source, runtime, { mixed: true, stork });
}

// A session can also start from a prelinked program without downloading
// the compiler or loading the page's script elements.
export async function createSession(program, options = {}) {
  const { createSession: openSession } = await import("./wat/interop.js");
  const bytes = typeof program === "string" ? await link(program, options.stork ?? true) : program;
  return openSession(bytes, options);
}

async function interpret(program, stork) {
  const [vm, library, source] = await Promise.all([
    createVM(),
    stork ? load(new URL("./stork.stor", import.meta.url)).then(r => r.text()) : null,
    program,
  ]);
  // Give page bindings precedence over STORK, just like the linked runtime.
  if (library !== null) {
    vm.recv(0, 0, library);
    vm.advance(0, -1);
    if (vm.status() === FAULT) throw Error("STORK: " + vm.error());
  }
  vm.recv(0, 0, source);
  return vm;
}

// Script URLs resolve against the embedding page. The library and Wasm
// resolve against this module, even when it comes from another origin.
export async function run(words = {}, { compiled = false, stork = true } = {}) {
  const scripts = document.querySelectorAll('script[type="application/x-stor"]');
  const source = Promise.all(Array.from(scripts, async script => {
    if (!script.hasAttribute("src")) return script.textContent;
    if (!script.getAttribute("src").trim()) throw Error("Empty STOR script URL");
    return (await load(script.src)).text();
  })).then(programs => programs.join("\n"));

  const vm = compiled ? await createVM(await link(source, stork)) : await interpret(source, stork);
  return start(vm, words, compiled);
}

// A prelinked module already contains the program and its chosen vocabulary.
export async function runWasm(url, words = {}) {
  const response = await load(url);
  return start(await createVM(await response.arrayBuffer()), words, true);
}

function start(vm, words, compiled) {
  if (Object.keys(words).length) bindWords(vm, words);
  if (!compiled) return resume(vm);
  vm.runCompiled();
  if (vm.status() === FAULT) throw Error(vm.error());
  return vm;
}

// Both entry points leave the remaining instructions in STORM on yield.
export async function resume(vm) {
  do {
    vm.advance(0, 100_000);
    if (vm.status() === RUNNING) await new Promise(resolve => setTimeout(resolve, 0));
  } while (vm.status() === RUNNING);
  if (vm.status() === FAULT) throw Error(vm.error());
  return vm;
}
