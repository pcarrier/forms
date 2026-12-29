import { attachDebugger } from "./debug";
import type { Frame } from "./beats/score";
import type { Drawing } from "./plot/drawing";
import ProgramWorker from "./worker.ts?worker";

type Reply = { id: number; drawing?: Drawing; frame?: Frame; index?: number; error?: string };

// Each page evaluates edits in its own worker, keeping the VM for inspection.
export function createEvaluator(mode: "beats" | "plot", setup: [string, string]) {
  let worker: Worker | undefined;
  let detach: (() => void) | undefined;
  const pending = new Map<number, (reply: Reply) => void>();

  function restart() {
    detach?.();
    worker?.terminate();
    worker = undefined;
    for (const [id, resolve] of pending) {
      resolve({ id, error: "The VM stopped. Run again to retry." });
    }
  }

  return function evaluate(id: number, program: string, count?: number, inspecting?: boolean) {
    if (!worker) {
      worker = new ProgramWorker();
      worker.onmessage = ({ data }: MessageEvent<Reply>) => pending.get(data.id)?.(data);
      worker.onerror = restart;
      worker.postMessage(mode === "beats" ? { reader: setup } : { plot: setup });
      detach = attachDebugger(worker, mode);
    }
    return new Promise<Reply>(resolve => {
      const timeout = setTimeout(restart, mode === "plot" ? 120_000 : 5000);
      pending.set(id, reply => {
        clearTimeout(timeout);
        pending.delete(id);
        resolve(reply);
      });
      worker!.postMessage({ id, program, mode, count, inspecting });
    });
  };
}
