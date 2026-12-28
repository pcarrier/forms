import VM from "../worker.ts?worker";
import type { Sap } from "../sap";
import { Fault, program, readFrame, type Frame } from "./score";

type Reply = { id: number; stack?: Sap; error?: string };

let worker: Worker | undefined;
let serial = 0;
const pending = new Map<number, (reply: Reply) => void>();

function evaluate(program: string) {
  if (!worker) {
    worker = new VM();
    worker.onmessage = ({ data }: MessageEvent<Reply>) => pending.get(data.id)?.(data);
    worker.onerror = restart;
  }
  const id = ++serial;
  return new Promise<Reply>(resolve => {
    const timeout = setTimeout(restart, 5000);
    pending.set(id, reply => {
      clearTimeout(timeout);
      pending.delete(id);
      resolve(reply);
    });
    worker!.postMessage({ id, program });
  });
}

function restart() {
  worker?.terminate();
  worker = undefined;
  for (const [id, resolve] of pending) {
    resolve({ id, error: "The VM stopped. Run again to retry." });
  }
}

export async function render(lines: string[], bar: number, inspecting = false): Promise<Frame> {
  const source = program(lines, bar, inspecting);
  if (lines.length > 64 || new TextEncoder().encode(source).length > 65536) {
    throw new Fault(0, "Use up to 64 blocks and 64 KiB of code.");
  }
  const { stack, error } = await evaluate(source);
  if (error || !stack) {
    // The evaluator leaves one entry per completed block under the score.
    const outputs = stack?.[1];
    const index = Array.isArray(outputs) ? outputs.length + 1 : 0;
    throw new Fault(Math.min(index, lines.length - 1), error || "Missing result.");
  }
  return readFrame(stack, lines.length, inspecting);
}
