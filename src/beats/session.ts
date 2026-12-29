import { createController, createEvaluator } from "../evaluate";
import type { VM } from "../../wat/runtime.js";
import { Fault, readFrame, type Frame } from "./score";

export function createWorkspace(vm: VM, workspace: string, setup: string[], pieces: Record<string, string[]>) {
  const run = createController(vm, setup[0], workspace);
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

const evaluate = createEvaluator("beats");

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
