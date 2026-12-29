import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap.ts";
import type { Master, Patch } from "../synth";

export const barStepLimit = 1_000_000;

export type Plot = {
  voice: string; viewBox: string; title: string; lines: string[];
  patch: Patch; duration: number; reference?: boolean;
  scan: { frames: number; width: number; start: number; stride: number; offset: number; duration: number };
  spectrum: { low: number; high: number; rate: number; size: number; bins: number[];
    bands: { k: number; mix: number; label: string }[]; palette: [number, string][] };
};
export type Decision = [string, number | [sizes: number[], picks: number[]]];
export type Marker = [start: number, glyph: string, end?: number];
export type Pattern = {
  writer?: number;
  markers?: Marker[];
  held?: Marker[];
  decisions?: Decision[];
  voice: string; notes: string; live: boolean; title: string; label: string; cells: [string, string][];
};
export type Score = {
  bpm: number;
  seconds: number[];
  clock: { offsets: number[]; start: number; ahead: number; repeat: number };
  steps: Patch[][];
  cues: [voice: string, offset: number][][];
  next: number;
  master: Master;
};
export type Result = { text: string; patterns: Pattern[]; plot?: Plot; soundLink?: { voice: string; writer: number } };
export type Frame = {
  score: Score; results: Result[]; words: string[];
  controls?: { prev: number; bar: string; tempo: string; sliders?: [number, unknown[]][] };
};

export class Fault extends Error {
  constructor(public index: number, message: string) { super(message); }
}

// This VM has no browser bindings and never executes a word supplied by a score.
// On failure discard pending work, including any partially checked values.
export function createReader(vm: VM, stork: string, reader: string) {
  let ready = false;
  return (result: string, count: number, inspecting = false): Frame => {
    if (!ready) {
      vm.init();
      vm.recv(0, 0, stork + "\n" + reader);
    }
    ready = false;
    // The result is already JSON. Pass it to the reader without a JS round trip.
    const input = `[${count},${inspecting},${result}]`;
    const [status, error, data] = JSON.parse(vm.runJSON("read-frame", input, 4000000)!);
    if (status[1] !== "HALT") throw new Fault(Number(data[1]?.[1]) || 1, error[1] || "Score too complex.");
    const { spectrum, ...frame } = unpack(data[1], true) as Frame & { spectrum: Plot["spectrum"] };
    const attacks = new Set(frame.score.cues.flat().map(([voice]) => voice));
    for (const { plot } of frame.results) if (plot) {
      plot.spectrum = spectrum;
      if (!attacks.has(plot.voice)) plot.reference = true;
    }
    ready = true;
    return frame;
  };
}
