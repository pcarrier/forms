import { createController } from "../evaluate.ts";
import type { VM } from "../../wat/runtime.js";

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

export const blocks = (text: string) => text.trim().split(/\n\n+/);

export function prelude(stork: string, controls: string, notebook: string, library: string, sound: string,
    perform: string, plots: string, lyrics: string) {
  return [
    stork.trim(),
    controls.trim() + "\n" + notebook.trim(), ...blocks(library), ...blocks(sound),
    perform.trim(), ...blocks(plots), ...blocks(lyrics),
  ];
}
