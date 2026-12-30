import createVM, { bindWords, trapError, RUNNING, YIELDED } from "./runtime.js";
import { limitMemory, validateSteps } from "./limits.js";

// A frame has one output followed by a yield. A worker can transfer the
// result immediately, even when the program reuses its scratch space.
export async function createFrames(bytes, { output, words = {}, batchSize = 500_000, steps, maxMemoryBytes }) {
  const [module, name, extra] = output.split(".");
  if (!module || !name || module === "host" || extra !== undefined) throw TypeError("Expected module.name for frame output");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 0x7fffffff) throw RangeError("Invalid frame batch size");
  validateSteps(steps, "steps");

  let packet, stopped, started = false, busy = false, partial = false;
  let remaining = steps ?? Infinity;
  function present(ptr, length, ...header) {
    if (packet) throw Error("Multiple outputs before frame yield");
    const data = new Uint32Array(vm.memory.buffer, ptr, length);
    packet = new Uint32Array(header.length + data.length);
    packet.set(header);
    packet.set(data, header.length);
  }
  const vm = await createVM(limitMemory(bytes, maxMemoryBytes), { [module]: { [name]: present } });
  function requireStepping() {
    if (!vm.deferStart || !vm.steps) throw TypeError("Recompile this program to limit frame steps");
  }
  if (steps !== undefined) requireStepping();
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

  async function advance(slice) {
    const manual = slice !== undefined;
    const metered = manual || steps !== undefined;
    let status = RUNNING, used = 0;
    if (!started) {
      // Queue all user code so the first frame pays for startup, excluding STORK.
      if (metered) vm.deferStart();
      vm.runCompiled();
      started = true;
      status = vm.status();
    }
    while (status === RUNNING) {
      const start = metered ? vm.steps() : 0n;
      vm.advance(0, Math.min(slice ?? batchSize, remaining));
      status = vm.status();
      if (metered) used = Number(vm.steps() - start);
      if (steps !== undefined) {
        remaining -= used;
        if (remaining < 0 || (remaining === 0 && status === RUNNING)) {
          stopped = new RangeError("Form frame exceeded its step budget");
          throw stopped;
        }
      }
      if (manual && status === RUNNING) {
        partial = true;
        return { done: false, steps: used };
      }
      if (status === RUNNING) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (status !== YIELDED || !packet) throw Error(vm.error() || "Frame stopped without output");
    return manual ? { done: true, steps: used, value: packet } : packet;
  }

  async function request(event, slice) {
    if (stopped) throw stopped;
    if (busy) throw Error("Frame already in progress");
    if (partial && event != null) throw Error("Cannot send an event during a partial frame");
    if (slice !== undefined) {
      validateSteps(slice, "steps");
      requireStepping();
    }
    busy = true;
    partial = false;
    try {
      if (event != null) send(event);
      return await advance(slice);
    } catch (error) {
      // A trap may leave the heap or a partial frame inconsistent.
      if (error instanceof WebAssembly.RuntimeError) stopped = trapError(vm, error);
      throw stopped ?? error;
    } finally {
      busy = false;
      // The application can present its output several steps before yielding.
      if (!partial) {
        packet = undefined;
        remaining = steps ?? Infinity;
      }
    }
  }
  const next = event => request(event);
  next.step = (count = 0, event) => request(event, count);
  return next;
}
