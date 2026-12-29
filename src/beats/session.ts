import { attachDebugger } from "../debug";
import MusicWorker from "../worker.ts?worker";
import type { VM } from "../../wat/runtime.js";
import { Type, type Sap } from "../sap";
import { Fault, readFrame, type Frame } from "./score";

// Workspace commands contain only vectors and primitive values.
function unpack([kind, ...items]: Sap): unknown {
  if (kind === Type.Vec) return (items as Sap[]).map(unpack);
  if (kind === Type.Str || kind === Type.Bool) return items[0];
  if (kind === Type.Undef) return undefined;
  if (kind === Type.Null) return null;
  if (kind >= Type.U64) return Number(items[0]);
  throw Error("Invalid workspace command.");
}

export function createWorkspace(vm: VM, workspace: string, setup: string[], pieces: Record<string, string[]>) {
  // Only the shipped Stork and workspace run here. Quote the entire JSON
  // payload, including any code received in a URL or typed in a block.
  function run(word: string, data: object) {
    // A textarea selection can split a surrogate pair. Replace just the
    // unpaired halves before sending a UTF-8 string to the JSON reader.
    const json = JSON.stringify(data, (_, v) => typeof v === "string" ? v.replace(/[\uD800-\uDFFF]/gu, "�") : v);
    vm.recv(0, 0, "clear-data " + JSON.stringify(json) + " " + word);
    vm.advance(0, 500000);
    const [, status, , , error, , stack] = JSON.parse(vm.displayVM(0)!);
    if (status[1] !== "HALT") throw Error(error[1] || "Workspace instruction limit.");
    return stack[1] && unpack(stack[1]);
  }

  vm.recv(0, 0, setup[0]);
  vm.recv(0, 0, workspace);
  run("init-editor", { setup, pieces });
  return {
    event<T>(event: string, input: object = {}): T {
      return run("handle", { event, ...input });
    },
    call<T>(word: "compile" | "spectrogram-cursor" | "schedule" | "player-settings" | "shortcut", input: object = {}): T {
      return run("editor-input " + word + " leave", input);
    },
  };
}

// Untrusted score edits run in a worker. Its VM stays available to the debugger.
type Reply = { id: number; stack?: Sap; error?: string };

let worker: Worker | undefined;
let detach: (() => void) | undefined;
const pending = new Map<number, (reply: Reply) => void>();

function evaluate(id: number, program: string) {
  if (!worker) {
    worker = new MusicWorker();
    worker.onmessage = ({ data }: MessageEvent<Reply>) => pending.get(data.id)?.(data);
    worker.onerror = restart;
    detach = attachDebugger(worker, "beats");
  }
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
  detach?.();
  worker?.terminate();
  worker = undefined;
  for (const [id, resolve] of pending) {
    resolve({ id, error: "The VM stopped. Run again to retry." });
  }
}

export async function render(id: number, source: string, count: number, inspecting: boolean): Promise<Frame> {
  const { stack, error } = await evaluate(id, source);
  if (error || !stack) {
    // The evaluator leaves one entry per completed block under the score.
    const outputs = stack?.[1];
    const index = Array.isArray(outputs) ? outputs.length + 1 : 0;
    throw new Fault(Math.min(index, count - 1), error || "Missing result.");
  }
  return readFrame(stack, count, inspecting);
}
