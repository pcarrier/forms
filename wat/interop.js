import { loadVM, readInteger, writeBinary, RUNNING, FAULT, HALT, UNDEF } from "./runtime.js";

// Values cross the moving heap only between instructions. No JS caller
// keeps a pointer into Wasm after a callback or call has returned.
export async function createSession(bytes, { words = {}, steps = 1_000_000 } = {}) {
  if (!Number.isInteger(steps) || steps < 1 || steps > 0x7fffffff) {
    throw RangeError("Expected a positive call budget up to 2147483647 steps");
  }
  const { vm, write, readForm, bindHandlers } = await loadVM(bytes);
  if (!vm.invoke) throw TypeError("Expected a linked Form program with session support");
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
      if (Array.isArray(value) || value instanceof Float64Array || value instanceof Uint32Array) {
        const vector = vm.empty(11);
        const u32 = value instanceof Uint32Array;
        for (const item of value) vm.addItem(vector, u32 ? vm.number(17, BigInt(item)) : store(item));
        return vector;
      }
      const proto = Object.getPrototypeOf(value);
      if (!(value instanceof Map) && proto !== Object.prototype && proto !== null) {
        throw TypeError("Expected a synchronous Form value");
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
      if (result instanceof Promise) {
        // The caller receives the synchronous error even if the promise later rejects.
        result.catch(() => {});
        throw TypeError("Form session callbacks must be synchronous");
      }
      return result === undefined ? 0 : store(result);
    });
    if (!bound) throw Error("Could not bind host words");
  }
  function check() {
    const status = vm.status();
    if (status === FAULT) throw Error(readForm(vm.error()));
    if (status === RUNNING) throw RangeError("Form call exceeded its step budget");
    if (status !== HALT) throw Error("A synchronous Form call cannot yield");
  }

  vm.run();
  check();
  let busy = false;
  return {
    call(name, ...args) {
      if (busy) throw Error("Cannot reenter a Form session");
      if (typeof name !== "string" || !name) throw TypeError("Expected a word name");
      busy = true;
      try {
        const stack = vm.invoke(text(8, name), store(args), steps);
        check();
        const results = read(new DataView(vm.memory.buffer), stack);
        return results.length > 1 ? results : results[0];
      } finally {
        busy = false;
      }
    },
  };
}
