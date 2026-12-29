import { createController, createEvaluator, unpack } from "../evaluate";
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
      call(word, input);
      return unpack(JSON.parse(vm.takeCommands()!)) as T;
    },
  };
}

export function musicSession(stork: string, reader: string,
    dispatch: (event: string, data: object, frame?: Frame) => void) {
  const evaluate = createEvaluator("beats", [stork, reader]);
  return async (id: number, count: number, inspecting: boolean, program: string) => {
    const { frame, error: message, index = 0 } = await evaluate(id, program, count, inspecting);
    if (!frame) return dispatch("rejected", { id, index, message });
    const { next, clock, master } = frame.score;
    const info = { ...frame.controls, next, clock, master, rows: frame.results.length };
    dispatch("resolved", { id, info }, frame);
  };
}
