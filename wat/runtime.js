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
  if (bits === 32) x = shortestFloat32(x);
  const scientific = x.toExponential();
  const [mantissa, exponent] = scientific.split("e");
  const e = Number(exponent);
  if (e < (bits === 64 ? -7 : -5) || e > (bits === 64 ? 16 : 8)) return scientific;
  if (e === -7) return (x < 0 ? "-" : "") + "0.000000" + mantissa.replace(/[-.]/g, "");
  return String(x) + (Number.isInteger(x) ? ".0" : "");
}

function parseFloatText(text) {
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
  const host = {
    pow: Math.pow,
    sin: Math.sin,
    cos: Math.cos,
    atan2: Math.atan2,
    postScript: (p, n) => post(read(p, n)),
    parseFloat: (p, n) => parseFloatText(read(p, n)),
    formatFloat(value, ptr, bits) {
      return encoder.encodeInto(floatText(value, bits), new Uint8Array(vm.memory.buffer, ptr, 64)).written;
    },
  };
  bytes ??= await (await fetch(new URL("../wasm/storm.wasm", import.meta.url))).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, { host });
  const vm = instance.exports;
  vm.init();

  function write(text) {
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

  return {
    init: vm.init,
    collect: vm.collect,
    deFault: vm.deFault,
    enableJavaScript: vm.enableJavaScript,
    enableFetch: vm.enableFetch,
    enableCanvas: vm.enableCanvas,
    enableFields(count) {
      if (!Number.isInteger(count) || count < 1 || count > 2 ** 25) throw RangeError("Invalid field size");
      vm.enableFields(count);
    },
    fields: () => new Float64Array(vm.memory.buffer, 65536, vm.fieldCount()),
    status: vm.status,
    recv: (slot, mode, text) => vm.recv(slot, mode, ...write(text)),
    recvJSON: (slot, text) => vm.recvJSON(slot, ...write(text)),
    advance: (slot, steps) => readForm(vm.advance(slot, steps)),
    displayVM: slot => readForm(vm.displayVM(slot)),
    result: slot => readForm(vm.result(slot)),
    bindCommands(names) {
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
      vm.bindCommands(...write(JSON.stringify([...words])));
    },
    takeCommands: () => readForm(vm.takeCommands()),
    canvasInput: text => vm.canvasInput(...write(text)),
    stepFrame: count => readForm(vm.stepFrame(count)),
    nextFrame: () => readForm(vm.nextFrame()),
  };
}
