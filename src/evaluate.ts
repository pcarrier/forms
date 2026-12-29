import type { VM } from "../wat/runtime.js";
import { attachDebugger } from "./debug";
import { Type, type Sap } from "./sap";
import ProgramWorker from "./worker.ts?worker";

// Browser commands contain only vectors and primitive values.
export function unpack([kind, ...items]: Sap): unknown {
  if (kind === Type.Vec) return (items as Sap[]).map(unpack);
  if (kind === Type.Str || kind === Type.Bool) return items[0];
  if (kind === Type.Undef) return undefined;
  if (kind === Type.Null) return null;
  if (kind >= Type.U64) return Number(items[0]);
  throw Error("Expected a vector or a primitive value.");
}

// Only shipped code runs on the main thread. Quote the entire JSON payload,
// including any code received in a URL or typed in the editor.
export function createController(vm: VM, stork: string, workspace: string) {
  vm.recv(0, 0, stork);
  vm.recv(0, 0, workspace);
  return function run<T>(word: string, data: object = {}): T {
    // A textarea selection can split a surrogate pair. Replace just the
    // unpaired halves before sending a UTF-8 string to the JSON reader.
    const json = JSON.stringify(data, (_, v) => typeof v === "string" ? v.replace(/[\uD800-\uDFFF]/gu, "�") : v);
    vm.recv(0, 0, "clear-data " + JSON.stringify(json) + " " + word);
    vm.advance(0, 500000);
    const [, status, , , error, , stack] = JSON.parse(vm.displayVM(0)!);
    if (status[1] !== "HALT") throw Error(error[1] || "Workspace instruction limit.");
    return (stack[1] && unpack(stack[1])) as T;
  };
}

type Reply = { id: number; stack?: Sap; error?: string };

// Each page evaluates edits in its own worker, keeping the VM for inspection.
export function createEvaluator(mode: "beats" | "plot") {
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

  return function evaluate(id: number, program: string) {
    if (!worker) {
      worker = new ProgramWorker();
      worker.onmessage = ({ data }: MessageEvent<Reply>) => pending.get(data.id)?.(data);
      worker.onerror = restart;
      detach = attachDebugger(worker, mode);
    }
    return new Promise<Reply>(resolve => {
      const timeout = setTimeout(restart, 5000);
      pending.set(id, reply => {
        clearTimeout(timeout);
        pending.delete(id);
        resolve(reply);
      });
      worker!.postMessage({ id, program, mode });
    });
  };
}
