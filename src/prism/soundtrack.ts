import createVM, { HALT } from "../../wat/runtime.js";
import type { AudioCommand, Master } from "../beats/audio";
import { barStepLimit, createReader } from "../beats/score.ts";
import { blocks, createWorkspace, prelude } from "../beats/workspace.ts";
import type { Patch } from "../synth";

export type Soundtrack = {
  master: Master;
  buses: AudioCommand[];
  notes: AudioCommand[][];
  steps: number[][];
  offsets: number[];
  duration: number;
  effects: number[][];
};

// Only round timestamps when exporting them. Each bar starts on the Beats clock.
const timestamp = (seconds: number) => Math.round(seconds * 1e6) / 1e6;

export async function soundtrack(wasm: BufferSource, read: (path: string) => string): Promise<Soundtrack> {
  const beats = (name: string) => read("beats/" + name + ".stor");
  const stork = read("stork.stor");
  const setup = prelude(stork, read("plot/sliders.stor"), beats("notebook"), beats("library"),
    beats("sound"), beats("perform"), beats("plots"), beats("lyrics"));
  const notebook = (name: string) => [...setup, ...blocks(read("prism/" + name + ".stor"))];
  const music = notebook("music");
  const { call, audio } = createWorkspace(await createVM(wasm), beats("workspace"), setup, {});
  const frame = createReader(await createVM(wasm), stork, beats("score"));
  const vm = await createVM(wasm);

  function compileBar(lines: string[], bar: number) {
    vm.init();
    vm.recv(0, 0, call("compile", { lines, bar, inspecting: false }));
    vm.advance(0, barStepLimit);
    if (vm.status() !== HALT) throw Error(`Prism music, bar ${bar}: ${vm.error() || "instruction limit"}`);
    return frame(vm.result(0)!, lines.length).score;
  }

  // Chords and variations of the lead can share individual synth layers.
  const ids = new Map<string, number>();
  const notes: AudioCommand[][] = [];
  function noteId(layer: Patch[number], { graph, noise }: Master) {
    const key = JSON.stringify(layer);
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const id = notes.length;
    // At a 32 kHz sample rate all the patch filters still fit below Nyquist.
    notes.push(audio("audio-step", { graph, patches: [[layer]], rate: 32000, "tape-seconds": noise.seconds }));
    ids.set(key, id);
    return id;
  }

  const voices = (step: Patch[], master: Master) => step.flat().map(layer => noteId(layer, master));
  let score = compileBar(music, 0);
  const { master } = score;
  const buses = audio<AudioCommand[]>("audio-buses", { graph: master.graph });
  const steps: number[][] = [], offsets: number[] = [];
  let elapsed = 0, ticks = 0;
  for (;;) {
    // Room for 2,047 timestamps and the vector header in the 16 KiB
    // reserved for the transport. Bound silent loops at build time too.
    ticks += score.steps.length;
    if (ticks > 2047) throw Error("Prism music must loop within 2,047 steps");
    for (const [index, step] of score.steps.entries()) {
      const chord = voices(step, score.master);
      if (!chord.length) continue;
      offsets.push(timestamp(elapsed + score.clock.offsets[index]));
      steps.push(chord);
    }
    elapsed += score.clock.offsets[score.steps.length];
    if (!score.next) break;
    score = compileBar(music, score.next);
  }
  if (!steps.length) throw Error("Prism music is empty");
  const cues = compileBar(notebook("effects"), 0);
  const effects = cues.steps.map(step => voices(step, cues.master));
  return { master, buses, notes, steps, offsets, duration: timestamp(elapsed), effects };
}

// Compile each distinct Web Audio graph once. In the template, null slots
// take successive numbers from the note. All opcodes and strings stay literal.
export type Room = (...args: number[]) => number;
export function pack({ notes, offsets, master, ...score }: Soundtrack, room: Room) {
  const ids = new Map<string, number>();
  const templates: unknown[][][] = [];
  const voices = notes.map(commands => {
    const values: number[] = [];
    const template = commands.map(command => command.map((value, i) => {
      if (!i || typeof value !== "number") return value;
      values.push(value);
      return null;
    }));
    const key = JSON.stringify(template);
    if (!ids.has(key)) {
      ids.set(key, templates.length);
      templates.push(template);
    }
    return [ids.get(key)!, ...values];
  });
  const samples = master.reflections.length;
  if (master.reflections.some((value, i) => room(0, 0, i, samples - 1) !== value)) {
    throw Error("Prism room.stor differs from the Beats reverb envelope");
  }
  // Delta coding keeps repeated rhythms identical down to the microsecond.
  const gaps = offsets.map((t, i) => Math.round((t - (offsets[i - 1] ?? 0)) * 1e6));
  const { transfer, seconds, noise } = master;
  return { ...score, master: { transfer, seconds, noise }, samples, templates, voices, gaps };
}
