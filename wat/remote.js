import { UNDEF } from "./runtime.js";

// Structured clone handles numbers, bigints, maps and typed arrays directly,
// but not symbols. Encode plain Form input objects as maps, leaving plain
// objects on the wire exclusively for #u and registered symbols.
export function transfer(value, decode = false, depth = 0) {
  if (typeof value === "symbol") {
    if (value === UNDEF) return {};
    const key = Symbol.keyFor(value);
    if (key === undefined) throw TypeError("Unsupported Form value");
    return { key };
  }
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value)) return value;
  if (depth > 256) throw TypeError("Cyclic or deeply nested Form value");
  const next = item => transfer(item, decode, depth + 1);
  if (Array.isArray(value)) return value.map(next);
  if (!(value instanceof Map)) {
    if (decode) return value.key === undefined ? UNDEF : Symbol.for(value.key);
    const proto = Object.getPrototypeOf(value);
    if (proto !== null && proto !== Object.prototype) throw TypeError("Unsupported Form value");
    value = Object.entries(value);
  }
  const map = new Map();
  for (const [k, v] of value) map.set(next(k), next(v));
  return map;
}

function spawn() {
  const path = "./session-worker.js";
  const url = new URL(path, import.meta.url);
  if (typeof Worker === "undefined") {
    if (typeof process === "undefined") throw Error("timeoutMs requires a worker");
    const { Worker: NodeWorker } = process.getBuiltinModule("node:worker_threads");
    return new NodeWorker(url, { execArgv: [] });
  }
  if (url.origin === location.origin) {
    return new Worker(new URL("./session-worker.js", import.meta.url), { type: "module" });
  }
  // An embedded form.js can be cross-origin. The worker's entry point
  // must be local, but its module imports can use the site's CORS headers.
  const blob = new Blob(["import " + JSON.stringify(url.href)], { type: "text/javascript" });
  const entry = URL.createObjectURL(blob);
  try {
    return new Worker(entry, { type: "module" });
  } finally {
    URL.revokeObjectURL(entry);
  }
}

// One worker owns one session. A timeout destroys that session, including
// a synchronous Wasm loop that cannot service cancellation messages.
export async function timedProgram(config, words, timeoutMs, methods) {
  const handlers = Object.values(words);
  const arities = handlers.map(fn => {
    if (typeof fn !== "function") throw TypeError("Expected host functions");
    return fn.length;
  });
  const worker = spawn();
  let pending, closed = false;
  const timeout = () => stop(RangeError(`Form exceeded timeoutMs (${timeoutMs} ms)`));

  function finish(error, value) {
    if (!pending) return;
    clearTimeout(pending.timer);
    worker.unref?.();
    if (error) pending.reject(error);
    else pending.resolve(value);
    pending = undefined;
  }
  function stop(error) {
    if (closed) return;
    closed = true;
    finish(error);
    worker.terminate();
  }
  const close = () => stop(Error("Form worker closed"));
  function request(message) {
    if (closed) return Promise.reject(Error("Form worker closed"));
    if (pending) return Promise.reject(Error("Cannot reenter a Form session"));
    return new Promise((resolve, reject) => {
      worker.ref?.();
      const deadline = performance.now() + timeoutMs;
      pending = { resolve, reject, deadline, timer: setTimeout(timeout, timeoutMs) };
      try {
        worker.postMessage(message);
      } catch (error) {
        finish(error);
      }
    });
  }

  async function receive(message) {
    if (!pending) return;
    // The host event loop can delay the timer. Don't run another callback
    // or accept a late result while its timeout is waiting in the queue.
    if (performance.now() >= pending.deadline) return timeout();
    if ("host" in message) {
      // Only a single callback can be outstanding, even during startup.
      try {
        const callback = handlers[message.host];
        const value = await callback(...transfer(message.args, true));
        if (closed) return;
        if (performance.now() >= pending.deadline) return timeout();
        worker.postMessage({ result: transfer(value) });
      } catch (error) {
        if (!closed) worker.postMessage({ error: Error(String(error?.message ?? error)) });
      }
    } else if (message.trap) {
      stop(new WebAssembly.RuntimeError(message.error.message));
    } else if (message.slice) {
      const slice = message.slice;
      if (slice.done) slice.value = transfer(slice.value, true);
      finish(undefined, slice);
    } else {
      finish(message.error, config.typed ? message.result : transfer(message.result, true));
    }
  }
  if (worker.on) {
    worker.on("message", receive);
    worker.on("error", stop);
    worker.on("messageerror", stop);
    worker.on("exit", () => stop(Error("Form worker exited")));
  } else {
    worker.onmessage = event => receive(event.data);
    worker.onerror = event => stop(Error(event.message || "Form worker failed"));
    worker.onmessageerror = () => stop(Error("Could not read Form worker message"));
  }
  try {
    const arity = await request({ config, names: Object.keys(words), arities });
    if (config.typed) {
      const fn = (...args) => request({ args });
      Object.defineProperty(fn, "length", { value: arity });
      return Object.assign(fn, { close });
    }
    if (config.manual) {
      return {
        invoke: async (name, args, steps) => request({ action: "invoke", name, args: transfer(args), steps }),
        resume: steps => request({ action: "resume", steps }),
        cancel: () => request({ action: "cancel" }),
        close,
      };
    }
    return methods(async (name, ...args) => request({ name, args: transfer(args) }), close);
  } catch (error) {
    close();
    throw error;
  }
}
