// JavaScript's shortest decimal represents a binary64. For narrower
// formats choose the shortest decimal that rounds back to the original.
// Check both neighbors because spacing changes at powers of two.
function shortestFloat(x, round) {
  const sign = x < 0 ? -1 : 1;
  // Nine significant digits suffice for a round trip. Keep extra digits
  // here so a rounded decimal prefix cannot turn a near tie into a tie.
  const [mantissa, exponent] = Math.abs(x).toExponential(24).split("e");
  const digits = mantissa.replace(".", "").replace(/0+$/, "");
  for (let n = 1; n <= 9 && n < digits.length; n++) {
    const lo = Number(digits.slice(0, n));
    const tail = digits.slice(n);
    // Break decimal ties toward the even last digit.
    const up = tail > "5" || (tail === "5" && lo % 2 === 1);
    const scale = "e" + (Number(exponent) - n + 1);
    const near = sign * Number((up ? lo + 1 : lo) + scale);
    if (round(near) === x) return near;
    const far = sign * Number((up ? lo : lo + 1) + scale);
    if (round(far) === x) return far;
  }
  return x;
}

// Subnormals have the same spacing as the smallest normal values.
function floatStep(x, half) {
  const exponent = Math.floor(Math.log2(Math.abs(x)));
  return 2 ** (half ? Math.max(-24, exponent - 10) : Math.max(-149, exponent - 23));
}

// On older browsers, shift the binary64 unit in the last place to match
// binary16, then let addition round to even.
export const roundHalf = Math.f16round ?? (x => {
  if (Math.abs(x) >= 65520) return Math.sign(x) * Infinity;
  const bias = floatStep(x, true) * 2 ** 52;
  return Math.sign(x) * ((Math.abs(x) + bias) - bias);
});

export function floatText(x, bits) {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x < 0 ? "-inf" : "inf";
  if (Object.is(x, -0)) return "-0.0";
  // Below 2^24, distinct integers remain distinct in binary32.
  if (bits === 32 && (!Number.isInteger(x) || Math.abs(x) >= 2 ** 24)) x = shortestFloat(x, Math.fround);
  if (bits === 16 && !Number.isInteger(x)) x = shortestFloat(x, roundHalf);
  const magnitude = Math.abs(x);
  if (magnitude >= (bits === 64 ? 1e17 : 1e9) || (magnitude && magnitude < (bits === 64 ? 1e-7 : 1e-5))) {
    return x.toExponential();
  }
  if (magnitude && magnitude < 1e-6) {
    // At exponent -7 JavaScript uses scientific notation, while STOR still uses decimal.
    return (x < 0 ? "-" : "") + "0.000000" + magnitude.toExponential().split("e")[0].replace(".", "");
  }
  return String(x) + (Number.isInteger(x) ? ".0" : "");
}

export function parseFloatText(text, kind) {
  if (!text) return NaN;
  if (/[^0-9eE+.-]/.test(text)) {
    if (/^[+-]?inf$/i.test(text)) return text[0] === "-" ? -Infinity : Infinity;
    // STOR allows underscores after digits, including in the exponent.
    if (/(?:^|[^0-9_])_|[^0-9eE+._-]/.test(text)) return NaN;
    text = text.replaceAll("_", "");
  }
  const x = Number(text);
  // STOR also accepts a bare decimal point for zero.
  if (Number.isNaN(x) && /^[+-]?\.(?:[eE][+-]?\d+)?$/.test(text)) return text[0] === "-" ? -0 : 0;
  if (kind < 49 || !x) return x;

  // Double rounding is possible only when the parsed binary64 lands on
  // a midpoint in the destination format. Compare the original decimal
  // against that midpoint exactly, then let Wasm round to the right side.
  const half = kind === 50;
  if (Math.abs(x) > (half ? 65520 : 2 ** 128) || Math.abs(x / floatStep(x, half) % 1) !== 0.5) return x;
  // Every midpoint is an integer multiple of 2^-25 or 2^-150. Multiplying
  // by 10^places gives an exact integer without parsing unbounded BigInts.
  const places = half ? 25 : 150;
  const exact = String(BigInt(Math.abs(x) * 2 ** places) * 5n ** BigInt(places));
  const [mantissa, exponent = "0"] = text.replace(/^[+-]/, "").split(/[eE]/);
  const [whole, fraction = ""] = mantissa.split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  const shift = places + Number(exponent) - fraction.length;
  const input = digits.padEnd(digits.length + shift, "0");
  const midpoint = exact.padEnd(exact.length - shift, "0");
  if (input === midpoint) return x;
  const below = input.length === midpoint.length ? input < midpoint : input.length < midpoint.length;
  return x * (below ? 1 - Number.EPSILON : 1 + Number.EPSILON);
}

// vm.status() reports a numeric state. YIELD is a host callback result.
export const RUNNING = 0, FAULT = 1, HALT = 2, YIELDED = 3, OUT_OF_MEMORY = 4;

// Allocation may fail during collection, when creating a Form fault would
// itself need memory. The allocator marks the trap before unwinding.
export function trapError(vm, error) {
  if (error instanceof WebAssembly.RuntimeError && vm.status() === OUT_OF_MEMORY) {
    return new WebAssembly.RuntimeError("Form exceeded its Wasm memory limit", { cause: error });
  }
  return error;
}

export const YIELD = Symbol("yield");
export const UNDEF = Symbol("undefined form");

// Keep the Form layout private and let bundlers omit the argument reader
// from workers that only bind numbers or batched commands.
const bindHost = Symbol("host words");

export function writeBinary(vm, value) {
  const p = value.length <= 57344 ? 8192 : vm.alloc(value.length);
  new Uint8Array(vm.memory.buffer, p, value.length).set(value);
  return vm.bytes(10, p, value.length);
}

export function readInteger(view, p, kind = view.getUint32(p, true)) {
  switch (kind) {
    case 16: return view.getBigUint64(p + 8, true);
    case 17: case 18: case 19: return view.getUint32(p + 8, true);
    case 32: return view.getBigInt64(p + 8, true);
    case 33: return view.getInt32(p + 8, true);
    case 34: return view.getInt16(p + 8, true);
    case 35: return view.getInt8(p + 8);
    default: throw TypeError("expected integer");
  }
}

export function bindWords(vm, handlers) {
  const entries = Object.values(handlers);
  for (const [arity, fn] of entries) {
    if (!Number.isInteger(arity) || arity < 0 || arity > 255 || typeof fn !== "function") {
      throw TypeError("Expected [arity, callback] for each host word");
    }
  }

  // Borrow the stack only until the callback returns. Memory growth detaches
  // views, and collection can move any Form between calls.
  let start, count, view, wasm;
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  function operand(i) {
    if (!(i >= 0 && i < count && Number.isInteger(i))) throw RangeError("invalid argument index");
    return view.getUint32(start + 4 * i, true);
  }
  function stringOperand(i) {
    const p = operand(i);
    if (view.getUint32(p, true) !== 9) throw TypeError("expected string");
    return p;
  }
  function bytes(p) {
    // Serialization can grow memory, including during a callback.
    if (view.buffer !== wasm.memory.buffer) view = new DataView(wasm.memory.buffer);
    return new Uint8Array(view.buffer, view.getUint32(p + 8, true), view.getUint32(p + 4, true));
  }
  const args = {
    kind(i) { return view.getUint32(operand(i), true); },
    keep(i) { return { keep: i }; },
    sap(i) { return decoder.decode(bytes(wasm.sap(operand(i)))); },
    u32Keys(i) {
      const p = operand(i);
      if (view.getUint32(p, true) !== 12) throw TypeError("expected map");
      const keys = new Uint32Array(view.getUint32(p + 4, true));
      // Map entries are adjacent key/value pointers in insertion order.
      const entries = view.getUint32(p + 8, true);
      for (let j = 0; j < keys.length; j++) {
        const key = view.getUint32(entries + j * 8, true);
        if (view.getUint32(key, true) !== 17) throw TypeError("expected U32 map key");
        keys[j] = view.getUint32(key + 8, true);
      }
      return keys;
    },
    value(i) {
      const p = operand(i);
      switch (view.getUint32(p, true)) {
        case 1: return UNDEF;
        case 2: return null;
        case 3: return !!view.getUint32(p + 8, true);
        case 9: return args.string(i);
        case 10: return bytes(p).slice();
        case 48: case 49: case 50: return wasm.real(p);
        // Keep symbols, tags and collections distinct from JS strings and objects.
        case 0: case 8: case 11: case 12: return { stor: decoder.decode(bytes(wasm.print(p))) };
        default: return args.integer(i);
      }
    },
    integer(i) { return readInteger(view, operand(i)); },
    string(i) {
      const p = stringOperand(i);
      const data = view.getUint32(p + 8, true), size = view.getUint32(p + 4, true);
      // Avoid creating a view and calling TextDecoder for short ASCII text.
      if (size <= 16) {
        let s = "";
        for (let j = 0; j < size; j++) {
          const c = view.getUint8(data + j);
          if (c >= 128) break;
          s += String.fromCharCode(c);
        }
        if (s.length === size) return s;
      }
      return decoder.decode(new Uint8Array(view.buffer, data, size));
    },
  };
  return vm[bindHost](Object.keys(handlers), entries.map(([n]) => n), (index, base, instance, write) => {
    wasm = instance;
    if (view?.buffer !== wasm.memory.buffer) view = new DataView(wasm.memory.buffer);
    start = base;
    count = entries[index][0];
    const result = entries[index][1](args);
    if (result === undefined || typeof result === "number" || typeof result === "boolean") return scalar(result, view);
    if (result === YIELD) return -1;
    if (result === UNDEF) return wasm.empty(1);
    if (result === null) return wasm.empty(2);
    if (typeof result === "bigint") return wasm.parseOne(...write((result < 0n ? "#i64 " : "#u64 ") + result));
    if (typeof result === "string") return wasm.bytes(9, ...write(result));
    if (result instanceof Uint8Array) return writeBinary(wasm, result);
    if (typeof result.stor === "string") return wasm.parseOne(...write(result.stor));
    if (typeof result.json === "string") return wasm.parseJSON(...write(result.json));
    if (result.json?.keep !== undefined) {
      // Parse the original bytes without replacing malformed UTF-8 in JS.
      const p = stringOperand(result.json.keep);
      return wasm.parseJSON(view.getUint32(p + 8, true), view.getUint32(p + 4, true));
    }
    if (result.keep !== undefined) return operand(result.keep);
    throw TypeError("invalid host result");
  });
}

// Small result codes avoid a second Wasm call for the most common returns.
function scalar(result, view) {
  if (typeof result === "number") {
    view.setFloat64(384, result, true);
    return 3;
  }
  if (typeof result === "boolean") return result ? 2 : 1;
  if (result !== undefined) throw TypeError("Invalid host result");
  return 0;
}

// Shared by the low-level VM and the JavaScript session adapter.
export async function loadVM(bytes, imports = {}) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const read = (p, n) => decoder.decode(new Uint8Array(vm.memory.buffer, p, n));
  let output, words;
  const host = {
    pow: Math.pow,
    word(index, base) {
      try {
        return words(index, base, vm, write);
      } catch (error) {
        if (vm.status() === OUT_OF_MEMORY) throw error;
        vm.fail(...write(String(error?.message ?? error)));
        return 0;
      }
    },
    parseFloat: (p, n, kind) => parseFloatText(read(p, n), kind),
    formatFloat(value, ptr, bits) {
      // Numeric spellings are ASCII. Avoid a new view and encoder call per value.
      const text = floatText(value, bits);
      if (!output?.length) output = new Uint8Array(vm.memory.buffer);
      for (let i = 0; i < text.length; i++) output[ptr + i] = text.charCodeAt(i);
      return text.length;
    },
  };
  bytes ??= await (await fetch(new URL("../wasm/storm.wasm", import.meta.url))).arrayBuffer();
  const module = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes);
  const instance = await WebAssembly.instantiate(module, { ...imports, host });
  const vm = instance.exports;
  if (!vm.init) throw TypeError("Expected STORM or a linked Form program");
  vm.init();

  // Receivers consume their input synchronously. Above the literal pool,
  // reserve 2 KiB for the program and the rest of page zero for input.
  function write(text, start = 8192, end = 65536) {
    if (text.length <= end - start) {
      const room = new Uint8Array(vm.memory.buffer, start, end - start);
      const { read, written } = encoder.encodeInto(text, room);
      if (read === text.length) return [start, written];
    }
    // ASCII occupies exactly one byte per code unit. Encode straight into Wasm.
    if (!/[^\x00-\x7f]/.test(text)) {
      const ptr = vm.alloc(text.length);
      encoder.encodeInto(text, new Uint8Array(vm.memory.buffer, ptr, text.length));
      return [ptr, text.length];
    }
    const encoded = encoder.encode(text);
    const ptr = vm.alloc(encoded.length);
    new Uint8Array(vm.memory.buffer, ptr, encoded.length).set(encoded);
    return [ptr, encoded.length];
  }

  function readForm(ptr) {
    if (!ptr) return null;
    const header = new DataView(vm.memory.buffer, ptr, 12);
    return read(header.getUint32(8, true), header.getUint32(4, true));
  }

  function bind(kind, names) {
    if (!Array.isArray(names) || !names.length || names.length > 128) {
      throw RangeError("Expected 1 to 128 command names");
    }
    const words = new Set();
    for (const name of names) {
      if (typeof name !== "string" || !name || /[\s\p{Cc}\p{Cs}%#"'\\()[\]{}]/u.test(name) || words.has(name)) {
        throw TypeError("Expected distinct command names without STOR delimiters");
      }
      words.add(name);
    }
    // Names are single symbols without STOR delimiters. All host bindings
    // use the same map format, with the first word at %128.
    const entries = [...words].map((name, i) => name + " %" + (128 + i));
    return !!vm.bind(kind, ...write("{ " + entries.join(" ") + " }"));
  }

  function bindHandlers(names, arities, invoke) {
    // The linker dispatches this prefix in Wasm and renumbers host calls.
    const [section] = WebAssembly.Module.customSections(module, "form.words");
    if (section) {
      const entries = JSON.parse(decoder.decode(section));
      names = entries.map(([name]) => name).concat(names);
      arities = entries.map(([, arity]) => arity).concat(arities);
    }
    if (!bind(0, names)) return false;
    new Uint8Array(vm.memory.buffer, 256, names.length).set(arities);
    words = invoke;
    return true;
  }

  return { vm, write, readForm, bind, bindHandlers, clearWords() { words = undefined; } };
}

export default async function createVM(bytes, imports) {
  const { vm, write, readForm, bind, bindHandlers, clearWords } = await loadVM(bytes, imports);
  return {
    init() {
      clearWords();
      vm.init();
    },
    memory: vm.memory,
    collect: vm.collect,
    // alloc(0) reads the current frontier. The first page is reserved for I/O.
    memoryUsage: () => ({ linear: vm.memory.buffer.byteLength, heap: vm.alloc(0) - 65536 }),
    deFault: vm.deFault,
    status: vm.status,
    steps: vm.steps,
    deferStart: vm.deferStart,
    error: () => vm.status() === FAULT ? readForm(vm.error()) : "",
    recv: (slot, mode, text) => vm.recv(slot, mode, ...write(text)),
    recvJSON: (slot, text) => vm.recvJSON(slot, ...write(text)),
    runJSON(program, json, steps, drain = false) {
      const [input, size] = write(json);
      const [code, length] = write(program, 6144, 8192);
      return readForm(vm.runJSON(input, size, code, length, steps, drain));
    },
    runCompiled: () => readForm(vm.run()),
    compiledStack() {
      const text = readForm(vm.compiledStack());
      if (text === null) throw RangeError("STOR depth limit");
      return text;
    },
    advance: vm.advance,
    displayVM: slot => readForm(vm.displayVM(slot)),
    result: slot => readForm(vm.result(slot)),
    bindCommands(names) { bind(1, names); },
    [bindHost]: bindHandlers,
    bindFunctions(handlers) {
      const entries = Object.values(handlers).map(fn => {
        if (typeof fn !== "function") throw TypeError("Expected host functions");
        const n = fn.length;
        if (!Number.isInteger(n) || n < 0 || n > 255) throw RangeError("Expected 0 to 255 arguments");
        return { fn, args: new Array(n) };
      });
      // Borrow the same stack slots as bindWords. Check each F64 before
      // calling JS, with direct calls for the common argument counts.
      let view;
      function f64(slot) {
        const p = view.getUint32(slot, true);
        if (view.getUint32(p, true) !== 48) throw TypeError("kind mismatch");
        return view.getFloat64(p + 8, true);
      }
      return bindHandlers(Object.keys(handlers), entries.map(e => e.args.length), (index, base) => {
        if (!view?.buffer.byteLength) view = new DataView(vm.memory.buffer);
        const { fn, args } = entries[index];
        let value;
        if (!args.length) value = fn();
        else if (args.length === 1) value = fn(f64(base));
        else if (args.length === 2) value = fn(f64(base), f64(base + 4));
        else if (args.length === 3) value = fn(f64(base), f64(base + 4), f64(base + 8));
        else {
          for (let i = 0; i < args.length; i++) args[i] = f64(base + 4 * i);
          value = fn(...args);
        }
        return scalar(value, view);
      });
    },
    takeCommands: () => readForm(vm.takeCommands()),
  };
}
