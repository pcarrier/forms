import { createController, createEvaluator } from "../evaluate";
import type { VM } from "../../wat/runtime.js";
import type { Frame } from "./score";

const audioWords = ["audio-node", "audio-connect", "audio-ramp", "audio-start", "audio-stop"];

export function createWorkspace(vm: VM, workspace: string, setup: string[], pieces: Record<string, string[]>) {
  vm.bindCommands(audioWords);
  const run = createController(vm, setup[0], workspace);
  run("init-editor", { setup, pieces });
  const call = <T>(word: string, input: object = {}): T => run("editor-input " + word + " leave", input);
  return {
    call,
    event<T>(event: string, input: object = {}): T {
      return run("handle", { event, ...input });
    },
    audio<T>(word: string, input: object): T {
      return run("editor-input " + word + " leave", input, true);
    },
  };
}

// Replies use execution order. Resolve every reference with the slots of
// the original request, even if a block was inserted while it was running.
export function assignSlots(frame: Frame, slots: number[]) {
  const results = frame.results;
  frame.results = [];
  slots.forEach((slot, i) => {
    const result = results[i];
    for (const p of result.patterns) if (p.writer !== undefined) p.writer = slots[p.writer];
    if (result.soundLink) result.soundLink.writer = slots[result.soundLink.writer];
    frame.results[slot] = result;
  });
  for (const group of frame.controls?.sliders ?? []) group[0] = slots[group[0]];
}

export function musicSession(stork: string, reader: string,
    dispatch: (event: string, data: object, frame?: Frame) => void) {
  const evaluate = createEvaluator("beats", [stork, reader]);
  return async (id: number, count: number, inspecting: boolean, program: string, slots: number[]) => {
    const { frame, error: message, index = 0 } = await evaluate(id, program, count, inspecting);
    if (!frame) return dispatch("rejected", { id, index: slots[index] ?? 0, message });
    assignSlots(frame, slots);
    const { next, clock, master } = frame.score;
    const info = { ...frame.controls, next, clock, master, rows: frame.results.length };
    dispatch("resolved", { id, info }, frame);
  };
}
