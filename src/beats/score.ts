import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap";
import type { Master, Patch } from "../synth";

export type Plot = {
  meter?: string;
  voice: string; viewBox: string; title: string; lines: string[];
  patch: Patch; duration: number;
  scan: { frames: number; width: number; start: number; stride: number };
  spectrum: { low: number; high: number; rate: number; size: number; bins: number[];
    bands: { k: number; mix: number; label: string }[]; palette: [number, string][] };
};
export type Pattern = {
  voice: string; notes: string; live: boolean; title: string; label: string; cells: [string, string][];
};
export type Score = {
  bpm: number;
  seconds: number[];
  clock: { offsets: number[]; start: number; ahead: number; repeat: number };
  steps: Patch[][];
  next: number;
  master: Master;
};
export type Result = { text: string; patterns: Pattern[]; plot?: Plot };
export type Frame = {
  score: Score; results: Result[]; words: string[];
  controls?: { prev: number; bar: string; tempo: string };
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
      vm.recv(0, 0, stork);
      vm.recv(0, 0, reader);
    } else vm.recv(0, 0, "clear-data");
    ready = false;
    // The producer's result is [status, error, stack]. Pass that JSON directly
    // to the isolated reader and attach only the stack to the metadata.
    vm.recvJSON(0, JSON.stringify({ count, inspecting }));
    vm.recvJSON(0, result);
    vm.recv(0, 0, "#u8 2 get 'stack swap set read-frame");
    vm.advance(0, 4000000);
    const [status, error, data] = JSON.parse(vm.result(0)!);
    if (status[1] !== "HALT") throw new Fault(Number(data[1]?.[1]) || 1, error[1] || "Score too complex.");
    const { spectrum, ...frame } = unpack(data[1], true) as Frame & { spectrum: Plot["spectrum"] };
    for (const result of frame.results) if (result.plot) result.plot.spectrum = spectrum;
    ready = true;
    return frame;
  };
}
