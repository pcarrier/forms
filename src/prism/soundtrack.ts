import createVM, { HALT } from "../../wat/runtime.js";
import type { AudioCommand, Master } from "../beats/audio";
import { barStepLimit, createReader } from "../beats/score.ts";
import { blocks, createWorkspace, prelude } from "../beats/workspace.ts";

export type Soundtrack = {
  master: Master;
  buses: AudioCommand[];
  notes: AudioCommand[][];
  steps: [number, number[]][];
  duration: number;
};

// Run the Beats notebook at build time. Repeated notes share synth commands.
export async function soundtrack(wasm: BufferSource, read: (path: string) => string): Promise<Soundtrack> {
  const beats = (name: string) => read("beats/" + name + ".stor");
  const stork = read("stork.stor");
  const setup = prelude(stork, read("plot/sliders.stor"), beats("notebook"), beats("library"),
    beats("sound"), beats("perform"), beats("plots"), beats("lyrics"));
  const lines = [...setup, ...blocks(read("prism/music.stor"))];
  const { call, audio } = createWorkspace(await createVM(wasm), beats("workspace"), setup, {});
  const frame = createReader(await createVM(wasm), stork, beats("score"));
  const vm = await createVM(wasm);
  const ids = new Map<string, number>();
  let track: Soundtrack | undefined;
  for (let bar = 0; bar < 32; bar++) {
    vm.init();
    vm.recv(0, 0, call("compile", { lines, bar, inspecting: false }));
    vm.advance(0, barStepLimit);
    if (vm.status() !== HALT) throw Error(`Prism music, bar ${bar}: ${vm.error() || "instruction limit"}`);
    const { score } = frame(vm.result(0)!, lines.length);
    const { master } = score, { graph } = master;
    track ??= { master, buses: audio("audio-buses", { graph }), notes: [], steps: [], duration: 0 };
    for (const [index, step] of score.steps.entries()) {
      const voices = [];
      for (const patch of step) {
        const key = JSON.stringify(patch);
        if (!ids.has(key)) {
          ids.set(key, track.notes.length);
          // Beats uses the rate to cap filter frequencies. All of these
          // patches fit below the Nyquist limit even at 32 kHz.
          track.notes.push(audio("audio-step", {
            graph, patches: [patch], rate: 32000, "tape-seconds": master.noise.seconds,
          }));
        }
        voices.push(ids.get(key)!);
      }
      if (voices.length) track.steps.push([track.duration, voices]);
      track.duration += score.seconds[index];
    }
  }
  if (!track?.steps.length) throw Error("Prism music is empty");
  return track;
}
