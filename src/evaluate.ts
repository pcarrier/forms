import type { VM } from "../wat/runtime.js";
import { attachDebugger } from "./debug";
import type { Frame } from "./beats/score";
import type { Drawing } from "./plot/drawing";
import { unpack } from "./sap";
import ProgramWorker from "./worker.ts?worker";

export { unpack };

// Only shipped code runs on the main thread. Send drafts and URL inputs
// to the VM as inert JSON, separate from the word that handles them.
export function createController(vm: VM, stork: string, workspace: string) {
  vm.recv(0, 0, stork + "\n" + workspace);
  return function run<T>(word: string, data: object = {}, drain = false): T {
    // A textarea selection can split a surrogate pair. Replace just the
    // unpaired halves before sending a UTF-8 string to the JSON reader.
    let json = JSON.stringify(data);
    if (/\\ud[89a-f]/i.test(json)) {
      json = JSON.stringify(data, (_, v) => typeof v === "string" ? v.replace(/[\uD800-\uDFFF]/gu, "�") : v);
    }
    const [status, error, stack] = JSON.parse(vm.runJSON(word, json, 500000, drain)!);
    if (status[1] !== "HALT") throw Error(error[1] || "Workspace instruction limit.");
    return (drain ? unpack(stack) : stack[1] && unpack(stack[1])) as T;
  };
}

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
