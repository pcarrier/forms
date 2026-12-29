const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const align = n => Math.ceil(n / 8) * 8;
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
// F16 values are exactly representable in Float32Array on every supported host.
const vectorsByKind = {
  16: BigUint64Array, 17: Uint32Array, 18: Uint16Array, 19: Uint8Array,
  32: BigInt64Array, 33: Int32Array, 34: Int16Array, 35: Int8Array,
  48: Float64Array, 49: Float32Array, 50: Float32Array,
};

function scalar(name, type, value) {
  if (type === "bool" && typeof value === "boolean") return Number(value);
  if ((type === "f64" || type === "f32" || type === "f16") && typeof value === "number") return value;
  if (type === "u64" || type === "i64") {
    if (Number.isSafeInteger(value)) value = BigInt(value);
    const narrow = type === "u64" ? BigInt.asUintN : BigInt.asIntN;
    if (typeof value === "bigint" && narrow(64, value) === value) return value;
  } else if (/^[iu](8|16|32)$/.test(type)) {
    const range = 2 ** Number(type.slice(1));
    const min = type[0] === "i" ? -range / 2 : 0;
    if (Number.isInteger(value) && value >= min && value < min + range) return value;
  }
  throw new TypeError(`Expected ${type} for ${name}`);
}

// Inputs and outputs share one memory. Prepare once, run repeatedly, and
// read the result before the next run. A new preparation replaces the inputs.
export function instantiate(bytes, signature, resultKind) {
  const params = Object.entries(signature);
  const many = Array.isArray(resultKind);
  const kinds = many ? resultKind : [resultKind];
  for (const kind of kinds) {
    if (![3, 11, 12, 16, 17, 18, 19, 32, 33, 34, 35, 48, 49, 50].includes(kind)) {
      throw new TypeError("Unsupported result kind " + kind);
    }
  }
  const module = bytes instanceof WebAssembly.Module ? bytes : new WebAssembly.Module(bytes);
  const [layout] = WebAssembly.Module.customSections(module, "form.scratch");
  const scratch = layout ? new Uint8Array(layout) : kinds.filter(k => k === 11 || k === 12);
  const maps = scratch.includes(12);
  const { exports } = new WebAssembly.Instance(module);
  const { memory } = exports;
  if (exports.run?.length !== params.length + 2 || !memory) throw TypeError("Invalid typed Form module or signature");
  let minimum = 16;

  function prepare(inputs, options = {}, native = false) {
    const positional = native && Array.isArray(inputs);
    if (positional && inputs.length !== params.length) throw TypeError(`Expected ${params.length} arguments`);
    let size = 0, longest = 0;
    const vectors = [];
    const args = params.map(([name, type], index) => {
      if (!positional && !Object.hasOwn(inputs, name)) throw new TypeError(`Missing input ${name}`);
      let value = inputs[positional ? index : name];
      if (type !== "f64[]" && type !== "str[]" && type !== "u32[]") return scalar(name, type, value);
      const floats = type === "f64[]", integers = type === "u32[]";
      if (!Array.isArray(value) && !(floats && value instanceof Float64Array) && !(integers && value instanceof Uint32Array)) {
        throw new TypeError(`Expected ${type} for ${name}`);
      }
      const start = align(size);
      longest = Math.max(longest, value.length);
      size = start + 8 + value.length * (floats ? 8 : 4);
      if (!floats && !integers) {
        const data = [];
        for (const item of value) {
          if (typeof item !== "string" || !item.isWellFormed()) throw new TypeError(`Expected str[] for ${name}`);
          const bytes = encoder.encode(item);
          data.push(bytes);
          size += 4 + bytes.length;
        }
        value = data;
      } else if (Array.isArray(value)) {
        for (const item of value) scalar(name, floats ? "f64" : "u32", item);
      } else if (value.buffer === memory.buffer) {
        // Growing or repopulating this instance would invalidate the input.
        value = value.slice();
      }
      vectors.push({ start, floats, integers, value });
      return start;
    });
    if (!positional && Object.keys(inputs).length !== params.length) throw new TypeError("Unexpected input");

    const out = align(size);
    let capacity = options.capacity ?? Math.max(native ? minimum : 16, maps ? 2 * longest + 1 : longest);
    if (!Number.isSafeInteger(capacity) || capacity < 0) throw new RangeError("Invalid output capacity");
    if (maps) capacity = 2 ** Math.ceil(Math.log2(Math.max(1, capacity)));
    const headers = native && options.capacity === undefined && scratch.length ? [] : null;
    function reserve() {
      // Automatic capacity is at least 16, so every header is eight-byte aligned.
      let end = out;
      if (headers) headers.length = 0;
      for (const kind of scratch) {
        headers?.push(end);
        end += 8 + (kind === 12 ? 12 : 8) * capacity;
      }
      if (end > 2 ** 32) throw new RangeError("Data exceeds Wasm32 memory");
      const extra = end - memory.buffer.byteLength;
      if (extra > 0) memory.grow(Math.ceil(extra / 65536));
      const view = new DataView(memory.buffer);
      if (headers) for (const p of headers) view.setUint32(p, 0, true);
      return view;
    }
    let view = reserve();
    for (const { start, floats, integers, value } of vectors) {
      view.setUint32(start, value.length, true);
      if (littleEndian && (floats || integers)) {
        const Type = floats ? Float64Array : Uint32Array;
        new Type(view.buffer, start + 8, value.length).set(value);
        continue;
      }
      const width = floats ? 8 : 4;
      let next = start + 8 + width * value.length;
      for (let i = 0; i < value.length; i++) {
        const p = start + 8 + width * i;
        if (floats) view.setFloat64(p, value[i], true);
        else if (integers) view.setUint32(p, value[i], true);
        else {
          view.setUint32(p, next, true);
          view.setUint32(next, value[i].length, true);
          new Uint8Array(view.buffer, next + 4, value[i].length).set(value[i]);
          next += 4 + value[i].length;
        }
      }
    }

    const u32 = p => view.getUint32(p, true);
    function decodeResult(resultKind, raw) {
      if (resultKind === 3) return Boolean(raw);
      if (resultKind === 16) return BigInt.asUintN(64, raw);
      if (resultKind === 17) return raw >>> 0;
      if (resultKind !== 11 && resultKind !== 12) return raw;
      const p = raw >>> 0;
      if (resultKind === 11) {
        const length = u32(p), element = u32(p + 4) || 48;
        const Type = native && element !== 3 ? vectorsByKind[element] : Array;
        // Only 64-bit elements occupy a full Wasm slot. Copy the populated
        // prefix so the next call can safely reuse or grow the same memory.
        if (littleEndian && Type.BYTES_PER_ELEMENT === 8) {
          return new Type(view.buffer, p + 8, length).slice();
        }
        return Type.from({ length }, (_, i) => {
          const slot = p + 8 + i * 8;
          if (element >= 48) return view.getFloat64(slot, true);
          if (element === 16 || element === 32) return decodeResult(element, view.getBigInt64(slot, true));
          return decodeResult(element, view.getInt32(slot, true));
        });
      }
      const header = u32(p), numeric = header >>> 31, count = header & 0x7fffffff;
      const map = new Map();
      for (let i = 0; i < count; i++) {
        const key = u32(p + 4 + i * 8);
        map.set(numeric ? key : decoder.decode(new Uint8Array(view.buffer, key + 4, u32(key))), u32(p + 8 + i * 8));
      }
      return native ? map : Object.fromEntries(map);
    }
    const read = raw => many
      ? kinds.map((kind, i) => decodeResult(kind, raw[i]))
      : decodeResult(resultKind, raw);
    function run() {
      for (;;) {
        try {
          return exports.run(out, capacity, ...args);
        } catch (error) {
          // Only a full builder writes this impossible length. Pure typed
          // programs can safely retry without repeating any host callbacks.
          if (!headers || !(error instanceof WebAssembly.RuntimeError) || !headers.some(p => u32(p) === 0xffffffff)) throw error;
          capacity *= 2;
          view = reserve();
          minimum = capacity;
        }
      }
    }
    return { run, read };
  }
  function call(...values) {
    const first = values[0];
    // Typed parameters are scalars or vectors. A plain object therefore
    // unambiguously selects the named-input convention, including options.
    const named = first === undefined || (first !== null && typeof first === "object"
      && !Array.isArray(first) && !ArrayBuffer.isView(first));
    const { run, read } = named ? prepare(first ?? {}, values[1], true) : prepare(values, {}, true);
    return read(run());
  }
  Object.defineProperty(call, "length", { value: params.length });
  return { exports, prepare, call };
}
