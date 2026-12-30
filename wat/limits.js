const page = 65536;

export function validateSteps(steps, name) {
  if (steps !== undefined && (!Number.isInteger(steps) || steps < 1 || steps > 0x7fffffff)) {
    throw RangeError(`Expected a positive ${name} budget up to 2147483647`);
  }
}

export function validateMemory(maxMemoryBytes) {
  if (maxMemoryBytes !== undefined && (!Number.isInteger(maxMemoryBytes)
    || maxMemoryBytes < page || maxMemoryBytes > 2 ** 32)) {
    throw RangeError("Expected maxMemoryBytes between 65536 and 4294967296 whole bytes");
  }
}

function appendPages(out, pages) {
  do {
    out.push((pages & 127) | (pages > 127 ? 128 : 0));
    pages >>>= 7;
  } while (pages);
}

// Form modules define their own memory. Set the engine's maximum before
// instantiation so it covers both memory.grow in Wasm and growth from JS.
export function limitMemory(bytes, maxMemoryBytes) {
  if (maxMemoryBytes === undefined) return bytes;
  validateMemory(maxMemoryBytes);
  if (bytes instanceof WebAssembly.Module) {
    throw TypeError("Pass Wasm bytes instead of a WebAssembly.Module to set maxMemoryBytes");
  }
  const pages = Math.floor(maxMemoryBytes / page);
  let data = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
  // Don't let a shared buffer change between parsing and copying sections.
  if (!(data.buffer instanceof ArrayBuffer)) data = data.slice();
  let p = 8; // magic and version
  function u32() {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = data[p++];
      if (byte === undefined || (shift === 28 && byte > 15)) throw TypeError("Invalid Wasm length");
      value |= (byte & 127) << shift;
      if (!(byte & 128)) return value >>> 0;
    }
  }
  while (p < data.length) {
    const start = p, id = data[p++], size = u32(), end = p + size;
    if (end > data.length) throw TypeError("Truncated Wasm section");
    if (id !== 5) {
      p = end;
      continue;
    }
    if (u32() !== 1 || data[p] > 1) throw TypeError("Expected one unshared Wasm32 memory");
    const flags = data[p++], initial = u32(), maximum = flags ? u32() : 65536;
    if (p !== end || initial > maximum || maximum > 65536) throw TypeError("Invalid Wasm memory limits");
    if (pages < initial) throw RangeError("maxMemoryBytes is below the initial Wasm memory size");

    // One memory with a maximum. The section length always fits one byte.
    const section = [5, 0, 1, 1];
    appendPages(section, initial);
    appendPages(section, Math.min(maximum, pages));
    section[1] = section.length - 2;
    const result = new Uint8Array(start + section.length + data.length - end);
    result.set(data.subarray(0, start));
    result.set(section, start);
    result.set(data.subarray(end), start + section.length);
    return result;
  }
  throw TypeError("maxMemoryBytes requires a module with its own Wasm memory");
}
