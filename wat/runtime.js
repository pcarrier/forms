// JavaScript's shortest decimal represents a binary64. For binary32,
// choose the shortest decimal that rounds back to the original value.
// Check both neighbors because spacing changes at powers of two.
function shortestFloat32(x) {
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
    if (Math.fround(near) === x) return near;
    const far = sign * Number((up ? lo : lo + 1) + scale);
    if (Math.fround(far) === x) return far;
  }
  return x;
}

function floatText(x, bits) {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x < 0 ? "-inf" : "inf";
  if (Object.is(x, -0)) return "-0.0";
  // Below 2^24, distinct integers remain distinct in binary32.
  if (bits === 32 && (!Number.isInteger(x) || Math.abs(x) >= 2 ** 24)) x = shortestFloat32(x);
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

function parseFloatText(text) {
  // JS and STOR agree on plain decimal literals except for some forms of -0.
  if (text && !/[^0-9eE+.-]/.test(text)) {
    const value = Number(text);
    if (!Number.isNaN(value) && !Object.is(value, -0)) return value;
  }
  if (/^[+-]?inf$/i.test(text)) return text[0] === "-" ? -Infinity : Infinity;
  // STOR allows underscores after digits, including in the exponent.
  if (/(?:^|[^0-9_])_/.test(text)) return NaN;
  const s = text.replaceAll("_", "");
  const parts = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!parts) return NaN;
  const [, sign, whole, fraction, exponent = "0"] = parts;
  if (!whole && fraction === undefined) return NaN;
  // A bare point denotes zero. Preserve its sign for exponents from −22 to 37.
  if (!whole && !fraction) return sign === "-" && +exponent >= -22 && +exponent <= 37 ? -0 : 0;
  // The parser also short-circuits zero with an extreme exponent to +0.
  const places = fraction?.length ?? 0;
  if (sign === "-" && Math.abs(Number(exponent) - places) > 999 &&
      (!whole || whole.length + places <= 19) && !/[1-9]/.test(whole + (fraction ?? ""))) return 0;
  return Number(s);
}

export default async function createVM(bytes, post = js => self.postMessage({ js })) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const read = (p, n) => decoder.decode(new Uint8Array(vm.memory.buffer, p, n));
  // Scratch space shared with $host. Memory growth detaches the old views.
  let functions, values, output;
  const host = {
    pow: Math.pow,
    invoke(index) {
      if (!values?.length) values = new Float64Array(vm.memory.buffer, 4096, 255);
      const { fn, args } = functions[index];
      try {
        let value;
        if (args.length === 1) value = fn(values[0]);
        else if (args.length === 2) value = fn(values[0], values[1]);
        else {
          for (let i = 0; i < args.length; i++) args[i] = values[i];
          value = fn(...args);
        }
        if (typeof value === "number") {
          values[0] = value;
          return 3;
        }
        if (typeof value === "boolean") return value ? 2 : 1;
        if (value !== undefined) throw TypeError("Invalid host result");
      } catch (error) {
        vm.fail(...write(String(error?.message ?? error)));
      }
      return 0;
    },
    postScript: (p, n) => post(read(p, n)),
    parseFloat: (p, n) => parseFloatText(read(p, n)),
    formatFloat(value, ptr, bits) {
      // Numeric spellings are ASCII. Avoid a new view and encoder call per value.
      const text = floatText(value, bits);
      if (!output?.length) output = new Uint8Array(vm.memory.buffer);
      for (let i = 0; i < text.length; i++) output[ptr + i] = text.charCodeAt(i);
      return text.length;
    },
  };
  bytes ??= await (await fetch(new URL("../wasm/storm.wasm", import.meta.url))).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, { host });
  const vm = instance.exports;
  vm.init();

  // Receivers consume their input synchronously. Above the F64 arguments,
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

  return {
    init() {
      functions = undefined;
      vm.init();
    },
    collect: vm.collect,
    deFault: vm.deFault,
    enableJavaScript: vm.enableJavaScript,
    enableFetch() { bind(1, ["fetch"]); },
    enableCanvas() {
      bind(2, ["canvas-size", "canvas-clear", "canvas-rect", "canvas-label", "canvas-event", "frame"]);
    },
    status: vm.status,
    recv: (slot, mode, text) => vm.recv(slot, mode, ...write(text)),
    recvJSON: (slot, text) => vm.recvJSON(slot, ...write(text)),
    runJSON(program, json, steps, drain = false) {
      const [input, size] = write(json);
      const [code, length] = write(program, 6144, 8192);
      return readForm(vm.runJSON(input, size, code, length, steps, drain));
    },
    advance: (slot, steps) => readForm(vm.advance(slot, steps)),
    displayVM: slot => readForm(vm.displayVM(slot)),
    result: slot => readForm(vm.result(slot)),
    bindCommands(names) { bind(3, names); },
    bindFunctions(words) {
      const entries = Object.entries(words);
      const fns = entries.map(([, fn]) => {
        if (typeof fn !== "function") throw TypeError("Expected host functions");
        const n = fn.length;
        if (!Number.isInteger(n) || n < 0 || n > 255) throw RangeError("Expected 0 to 255 arguments");
        return { fn, args: new Array(n) };
      });
      if (!bind(4, entries.map(([name]) => name))) return false;
      new Uint8Array(vm.memory.buffer, 256, 128).set(fns.map(({ args }) => args.length));
      functions = fns;
      return true;
    },
    takeCommands: () => readForm(vm.takeCommands()),
    canvasInput: text => vm.canvasInput(...write(text)),
    stepFrame: count => readForm(vm.stepFrame(count)),
    nextFrame: () => readForm(vm.stepFrame(500000)),
  };
}
