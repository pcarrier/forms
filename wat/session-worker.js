import { openProgram } from "./interop.js";
import { transfer } from "./remote.js";

const port = typeof self === "undefined" ? process.getBuiltinModule("node:worker_threads").parentPort : self;
let program, pending;

function host(index, length) {
  const fn = (...args) => new Promise((resolve, reject) => {
    pending = { resolve, reject };
    port.postMessage({ host: index, args: transfer(args) });
  });
  return Object.defineProperty(fn, "length", { value: length });
}

async function receive(message) {
  if (pending) {
    const { resolve, reject } = pending;
    pending = undefined;
    if (message.error) reject(message.error);
    else resolve(transfer(message.result, true));
    return;
  }
  try {
    if (message.config) {
      const { config, names, arities } = message;
      const words = Object.fromEntries(names.map((name, i) => [name, host(i, arities[i])]));
      program = await openProgram(config, words);
      port.postMessage({ result: config.typed ? program.length : undefined });
    } else if (message.action === "cancel") {
      await program.cancel();
      port.postMessage({ result: undefined });
    } else if (message.action === "invoke" || message.action === "resume") {
      const slice = message.action === "invoke"
        ? await program.invoke(message.name, transfer(message.args, true), message.steps)
        : await program.resume(message.steps);
      if (slice.done) slice.value = transfer(slice.value);
      port.postMessage({ slice });
    } else if (typeof program === "function") {
      port.postMessage({ result: program(...message.args) });
    } else {
      const result = await program.call(message.name, ...transfer(message.args, true));
      port.postMessage({ result: transfer(result) });
    }
  } catch (error) {
    port.postMessage({ error, trap: error instanceof WebAssembly.RuntimeError });
  }
}

if (port.on) port.on("message", receive);
else port.onmessage = event => receive(event.data);
