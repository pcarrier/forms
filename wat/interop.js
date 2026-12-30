import { loadVM, trapError, readInteger, writeBinary, RUNNING, FAULT, HALT, YIELDED, UNDEF } from "./runtime.js";
import { limitMemory, validateMemory, validateSteps } from "./limits.js";

// Store the original integer or floating-point bits, including narrow signed
// values. Uint8Array is the binary type and is handled separately.
const vectors = new Map([
  [BigUint64Array, [16, BigUint64Array]], [Uint32Array, [17, Uint32Array]], [Uint16Array, [18, Uint16Array]],
  [BigInt64Array, [32, BigUint64Array]], [Int32Array, [33, Uint32Array]], [Int16Array, [34, Uint16Array]],
  [Int8Array, [35, Uint8Array]], [Float32Array, [49, Uint32Array]],
]);

function checked(response, url = response.url || "Form program") {
  if (!response.ok) throw Error(`${url} (HTTP ${response.status})`);
  return response;
}

// Script URLs resolve against the document, including its base URL.
async function scriptSource() {
  if (typeof document === "undefined") throw TypeError("Pass Form source or a Wasm program outside a document");
  const scripts = document.querySelectorAll('script[type="application/x-stor"]');
  const sources = await Promise.all(Array.from(scripts, async script => {
    if (!script.hasAttribute("src")) return script.textContent;
    if (!script.getAttribute("src").trim()) throw Error("Empty STOR script URL");
    return checked(await fetch(script.src), script.src).text();
  }));
  return sources.join("\n");
}

// The browser and the package differ only in how they locate their assets.
export function formLoader({ interpreter, library, link }) {
  async function form(program = {}, words = {}, options = {}) {
    const proto = program != null ? Object.getPrototypeOf(program) : undefined;
    if (proto === Object.prototype || proto === null) {
      options = words;
      words = program;
      program = undefined;
    }
    const { compiled = false, stork = true, steps, startupSteps, manual = false, maxMemoryBytes, timeoutMs } = options;
    if (typeof manual !== "boolean") throw TypeError("Expected a boolean manual option");
    validateSteps(steps, "steps");
    validateSteps(startupSteps, "startupSteps");
    validateMemory(maxMemoryBytes);
    if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 0x7fffffff)) {
      throw RangeError("Expected timeoutMs between 1 and 2147483647 whole milliseconds");
    }
    program = await (program === undefined ? scriptSource() : program);
    let interpreted;
    if (typeof program === "string") {
      if (compiled) program = await link(program, stork);
      else {
        const [bytes, dictionary] = await Promise.all([interpreter(maxMemoryBytes), stork ? library() : null]);
        interpreted = { source: program, dictionary };
        program = bytes;
      }
    }
    if (typeof Response !== "undefined" && program instanceof Response) program = await checked(program).arrayBuffer();
    const bytes = limitMemory(program, maxMemoryBytes);
    const module = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes);
    const typed = !interpreted && !WebAssembly.Module.exports(module).some(e => e.name === "invoke");
    if (typed) {
      if (Object.keys(words).length) throw TypeError("Typed functions do not accept host words");
      if (steps !== undefined || startupSteps !== undefined || manual) {
        throw TypeError("Typed functions do not count STORM steps. Use timeoutMs instead");
      }
    }
    const config = { module, typed, steps, startupSteps, manual, interpreted };
    if (timeoutMs !== undefined) {
      const { timedProgram } = await import("./remote.js");
      return timedProgram(config, words, timeoutMs, methods);
    }
    return openProgram(config, words);
  }
  return Object.defineProperty(form, "undef", { value: UNDEF });
}

// Cache the wrappers, never a binding. Form can redefine a word between calls.
function methods(call, close) {
  const target = Object.assign(Object.create(null), { call });
  if (close) target.close = close;
  return new Proxy(target, {
    get(target, name) {
      // Promise resolution and JSON serialization probe these names implicitly.
      if (typeof name !== "string" || name === "then" || name === "toJSON") return undefined;
      return target[name] ??= (...args) => call(name, ...args);
    },
  });
}

// Values cross the moving heap only between instructions. No JS caller
// keeps a pointer into Wasm after a callback or call has returned.
export async function openProgram(config, words) {
  const { module, typed } = config;
  if (typed) {
    const { loadFunction } = await import("../compiler/index.mjs");
    return loadFunction(module);
  }
  const instance = await loadVM(module);
  try {
    return await openSession(instance, words, config);
  } catch (error) {
    throw trapError(instance.vm, error);
  }
}

async function openSession({ vm, write, readForm, bindHandlers }, words, options) {
  const { steps, startupSteps, manual, interpreted } = options;
  const metered = startupSteps !== undefined || manual;
  if (!vm.invoke || (!interpreted && !vm.run)) throw TypeError("Expected a linked Form program with session support");
  if (metered && (!vm.steps || (!interpreted && !vm.deferStart))) {
    throw TypeError("Recompile this program to use startupSteps or manual execution");
  }
  if (manual && (vm.invoke.length < 4 || !vm.resumeProgram || !vm.cancelCall || !vm.commitCall)) {
    throw TypeError("Recompile this program to use manual execution");
  }
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const active = new Set();

  function text(kind, value) {
    if (!value.isWellFormed()) throw TypeError("Expected a well-formed string");
    return vm.bytes(kind, ...write(value));
  }

  function store(value) {
    if (value === UNDEF) return vm.empty(1);
    if (value === null) return vm.empty(2);
    if (typeof value === "boolean") return vm.boolean(value);
    if (typeof value === "number") return vm.double(value);
    if (typeof value === "bigint") {
      if (value < -(1n << 63n) || value >= 1n << 64n) throw RangeError("Integer exceeds 64 bits");
      return vm.number(value < 0n ? 32 : 16, value);
    }
    if (typeof value === "string") return text(9, value);
    if (typeof value === "symbol" && Symbol.keyFor(value) !== undefined) return text(8, Symbol.keyFor(value));
    if (value instanceof Uint8Array) return writeBinary(vm, value);
    if (typeof value !== "object") throw TypeError("Unsupported Form value");
    if (active.has(value) || active.size >= 256) throw TypeError("Cyclic or deeply nested Form value");
    active.add(value);
    try {
      if (Array.isArray(value) || value instanceof Float64Array) {
        const vector = vm.empty(11);
        for (const item of value) vm.addItem(vector, store(item));
        return vector;
      }
      if (ArrayBuffer.isView(value) && vectors.has(value.constructor)) {
        const [kind, Bits] = vectors.get(value.constructor);
        const vector = vm.empty(11);
        const bits = new Bits(value.buffer, value.byteOffset, value.length);
        for (const item of bits) vm.addItem(vector, vm.number(kind, BigInt(item)));
        return vector;
      }
      const proto = Object.getPrototypeOf(value);
      if (!(value instanceof Map) && proto !== Object.prototype && proto !== null) {
        throw TypeError("Unsupported Form value");
      }
      const map = vm.empty(12);
      let size = 0;
      for (const [k, v] of value instanceof Map ? value : Object.entries(value)) {
        vm.setItem(map, store(k), store(v));
        size++;
      }
      if (new DataView(vm.memory.buffer).getUint32(map + 4, true) !== size) {
        throw TypeError("Distinct JavaScript keys map to the same Form key");
      }
      return map;
    } finally {
      active.delete(value);
    }
  }

  // Reading is allocation-free in Wasm. Refresh the view after each
  // advance or callback, since memory can grow between reads.
  function read(view, p, depth = 0) {
    if (depth > 256) throw RangeError("Form result exceeds the nesting limit");
    const kind = view.getUint32(p, true);
    const n = view.getUint32(p + 4, true), data = view.getUint32(p + 8, true);
    switch (kind) {
      case 1: return UNDEF;
      case 2: return null;
      case 3: return Boolean(data);
      case 8: case 9: {
        const s = decoder.decode(new Uint8Array(view.buffer, data, n));
        return kind === 8 ? Symbol.for(s) : s;
      }
      case 10: return new Uint8Array(view.buffer, data, n).slice();
      case 11: {
        const items = [];
        for (let i = 0; i < n; i++) items.push(read(view, vm.item(p, i), depth + 1));
        return items;
      }
      case 12: {
        const map = new Map();
        for (let i = 0; i < n; i++) {
          const key = read(view, view.getUint32(data + i * 8, true), depth + 1);
          if (map.has(key)) throw TypeError("Distinct Form keys map to the same JavaScript key");
          map.set(key, read(view, view.getUint32(data + i * 8 + 4, true), depth + 1));
        }
        return map;
      }
      case 16: case 17: case 18: case 19:
      case 32: case 33: case 34: case 35: return readInteger(view, p, kind);
      case 48: case 49: case 50: return vm.real(p);
      default: throw TypeError("Unsupported Form result kind " + kind);
    }
  }

  // Interpret STORK before adding the host vocabulary so page words take
  // precedence, matching the order in a linked program.
  if (interpreted && interpreted.dictionary !== null) {
    vm.recv(0, 0, ...write(interpreted.dictionary));
    vm.advance(0, -1);
    check();
  }
  const canResume = vm.resumeCall && vm.resumeProgram && vm.cancelCall;
  let pending;
  const handlers = Object.values(words);
  if (handlers.length) {
    const arities = handlers.map(fn => {
      if (typeof fn !== "function" || !Number.isInteger(fn.length) || fn.length < 0 || fn.length > 255) {
        throw TypeError("Expected host functions taking 0 to 255 arguments");
      }
      return fn.length;
    });
    const bound = bindHandlers(Object.keys(words), arities, (i, base) => {
      const view = new DataView(vm.memory.buffer);
      const args = Array.from({ length: arities[i] }, (_, j) => read(view, view.getUint32(base + j * 4, true)));
      const callback = handlers[i];
      const result = callback(...args);
      if (typeof result?.then === "function") {
        if (!canResume) {
          // A previously linked runtime may only support synchronous words.
          Promise.resolve(result).catch(() => {});
          throw TypeError("Recompile this program to use asynchronous host words");
        }
        pending = Promise.resolve(result);
        return -1;
      }
      return resultForm(result);
    });
    if (!bound) throw Error("Could not bind host words");
  }
  function check() {
    const status = vm.status();
    if (status === FAULT) throw Error(readForm(vm.error()));
    if (status === RUNNING) throw RangeError("Form call exceeded its step budget");
    if (status !== HALT) throw Error("Form yielded without a pending host call");
  }

  // The promise owns ordinary JS values. Do not retain stack addresses or
  // views across a suspension, as the VM can move its heap on every resume.
  function takePromise() {
    const promise = pending;
    pending = undefined;
    return promise;
  }

  function resultForm(value) {
    return value === undefined ? 0 : store(value);
  }

  if (interpreted) {
    vm.recv(0, 0, ...write(interpreted.source));
    vm.advance(0, 0); // Clear the previous HALT without spending a step.
  } else {
    // Defer even the first native loop when the host meters startup.
    if (metered) vm.deferStart();
    vm.run();
  }

  // A grant spans any number of host waits. Applying a final result with
  // zero remaining steps can complete a call without running another word.
  async function advance(count) {
    const start = vm.steps();
    let stack = vm.resumeProgram(0, count);
    while (vm.status() === YIELDED && pending) {
      const value = resultForm(await takePromise());
      const left = count - Number(vm.steps() - start);
      stack = vm.resumeProgram(value, Math.max(0, left));
    }
    return { stack, used: Number(vm.steps() - start) };
  }

  if (manual) {
    if (vm.status() === FAULT) check();
    let phase = "startup", remaining = startupSteps ?? Infinity, busy = false;

    function available() {
      if (phase === "closed") throw Error("Form session closed");
      if (busy) throw Error("Cannot reenter a Form session");
    }

    async function run(count, call) {
      available();
      validateSteps(count ?? null, "steps");
      if (call) {
        if (phase) throw Error("Resume or cancel the pending Form operation first");
        if (typeof call.name !== "string" || !call.name) throw TypeError("Expected a word name");
        if (!Array.isArray(call.args)) throw TypeError("Expected an array of Form arguments");
        phase = "call";
        remaining = steps ?? Infinity;
      } else if (!phase) throw Error("No Form operation to resume");

      busy = true;
      try {
        if (call) vm.invoke(text(8, call.name), store(call.args), 0, true);
        const { stack, used } = await advance(Math.min(remaining, count));
        remaining -= used;
        if (remaining < 0 || (remaining === 0 && vm.status() === RUNNING)) {
          throw RangeError(`Form ${phase} exceeded its step budget`);
        }
        if (vm.status() === RUNNING) return { done: false, steps: used };
        const value = phase === "call" ? unpack(stack) : check();
        phase = undefined;
        return { done: true, steps: used, value };
      } catch (error) {
        if (phase === "startup" || error instanceof WebAssembly.RuntimeError) phase = "closed";
        else {
          vm.cancelCall();
          phase = undefined;
        }
        throw trapError(vm, error);
      } finally {
        busy = false;
      }
    }

    return {
      invoke: (name, args, count) => run(count, { name, args }),
      resume: count => run(count),
      async cancel() {
        available();
        if (phase !== "call") throw Error("No paused Form call to cancel");
        vm.cancelCall();
        phase = undefined;
      },
    };
  }

  // Older linked modules can still run automatically without a step counter.
  let remaining = startupSteps;
  while (vm.status() === RUNNING || (vm.status() === YIELDED && pending)) {
    if (remaining !== undefined) {
      const { used } = await advance(Math.min(remaining, 100_000));
      remaining -= used;
      if (remaining < 0 || (remaining === 0 && vm.status() === RUNNING)) {
        throw RangeError("Form startup exceeded its step budget");
      }
    } else if (pending) vm.resumeProgram(resultForm(await takePromise()), 100_000);
    else vm.advance(0, 100_000);
    if (vm.status() === RUNNING) await new Promise(resolve => setTimeout(resolve, 0));
  }
  check();

  function unpack(stack) {
    check();
    try {
      const results = read(new DataView(vm.memory.buffer), stack);
      // Older linked runtimes already committed at HALT.
      vm.commitCall?.();
      return results.length > 1 ? results : results[0];
    } catch (error) {
      vm.cancelCall?.();
      throw error;
    }
  }

  let busy = false, trapped = false;
  async function resume() {
    try {
      let stack;
      do {
        stack = vm.resumeCall(resultForm(await takePromise()));
      } while (vm.status() === YIELDED && pending);
      return unpack(stack);
    } catch (error) {
      if (vm.status() === YIELDED) vm.cancelCall();
      else if (error instanceof WebAssembly.RuntimeError) trapped = true;
      throw trapError(vm, error);
    } finally {
      busy = false;
    }
  }

  return methods((name, ...args) => {
    if (trapped) throw Error("Form session closed after a Wasm trap");
    if (busy) throw Error("Cannot reenter a Form session");
    if (typeof name !== "string" || !name) throw TypeError("Expected a word name");
    busy = true;
    let suspended = false;
    try {
      const stack = vm.invoke(text(8, name), store(args), steps ?? 1_000_000);
      suspended = vm.status() === YIELDED && !!pending;
      return suspended ? resume() : unpack(stack);
    } catch (error) {
      // A trap during collection can leave a partially relocated heap.
      if (error instanceof WebAssembly.RuntimeError) trapped = true;
      throw trapError(vm, error);
    } finally {
      if (!suspended) busy = false;
    }
  });
}
