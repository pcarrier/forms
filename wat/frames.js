import createVM, { bindWords, RUNNING, YIELDED } from "./runtime.js";

// A frame has one output followed by a yield. A worker can transfer the
// result immediately, even when the program reuses its scratch space.
export async function createFrames(bytes, { output, words = {}, batchSize = 500_000 }) {
  const [module, name, extra] = output.split(".");
  if (!module || !name || module === "host" || extra !== undefined) throw TypeError("Expected module.name for frame output");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 0x7fffffff) throw RangeError("Invalid frame batch size");

  let packet, started = false, busy = false;
  function present(ptr, length, ...header) {
    if (packet) throw Error("Multiple outputs before frame yield");
    const data = new Uint32Array(vm.memory.buffer, ptr, length);
    packet = new Uint32Array(header.length + data.length);
    packet.set(header);
    packet.set(data, header.length);
  }
  const vm = await createVM(bytes, { [module]: { [name]: present } });
  if (!bindWords(vm, words)) throw Error(vm.error() || "Could not bind frame words");
  const encoder = new TextEncoder();

  // The program consumes the input once and clears the length. The
  // reserved area ends at the literal pool, even after memory grows.
  function send(event) {
    const text = JSON.stringify(event);
    if (text === undefined) throw TypeError("Expected a JSON event");
    const input = new Uint8Array(vm.memory.buffer, 516, 508);
    const { read, written } = encoder.encodeInto(text, input);
    if (read !== text.length) throw RangeError("Frame event exceeds 508 UTF-8 bytes");
    new DataView(input.buffer, 512, 4).setUint32(0, written, true);
  }

  async function advance() {
    let status = RUNNING;
    if (!started) {
      vm.runCompiled();
      started = true;
      status = vm.status();
    }
    while (status === RUNNING) {
      vm.advance(0, batchSize);
      status = vm.status();
      if (status === RUNNING) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (status !== YIELDED || !packet) throw Error(vm.error() || "Frame stopped without output");
    return packet;
  }

  return async function next(event) {
    if (busy) throw Error("Frame already in progress");
    busy = true;
    try {
      if (event != null) send(event);
      return await advance();
    } finally {
      busy = false;
      packet = undefined;
    }
  };
}
