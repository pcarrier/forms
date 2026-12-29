import { Type, type Sap } from "../sap";
import type { Curve, Master, Patch } from "../synth";

// The worker receives a complete STORM program, including the editable
// bootstrap and notebook evaluator. Blocks are data until the evaluator
// reads them, so even syntax errors have a block number.
export function program([stork, notebook, ...blocks]: string[], bar: number, inspecting = false) {
  const sources = blocks.map(code => JSON.stringify("[ " + code + " ]")).join("\n");
  return stork + "\n{ bar #u32 " + bar + " inspecting " + (inspecting ? "#t" : "#f") +
    " blocks [ " + sources + " ] } %8\n" + notebook;
}

export type Plot = { label: string; lines: string[] };
export type Score = {
  bpm: number;
  seconds: number[];
  steps: Patch[][];
  shapes: Map<string, Plot>;
  marks: Map<string, [string, string]>;
  next: number;
  master: Master;
};
export type Result = { text: string; patterns: [string, string, boolean][]; patch?: string };
export type Frame = { score: Score; results: Result[]; words: string[] };

export class Fault extends Error {
  constructor(public index: number, message: string) { super(message); }
}

function vector(data: Sap, limit = Infinity) {
  if (data?.[0] !== Type.Vec || data.length > limit + 1) throw Error("Invalid vector.");
  const [, ...items] = data;
  return items;
}

function string(data: Sap) {
  if (data?.[0] !== Type.Str) throw Error("Expected a string.");
  return data[1];
}

function scalar(data: Sap, min: number, max: number) {
  const value = data?.[0] >= Type.U64 ? Number(data[1]) : NaN;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw Error("Expected a number from " + min + " to " + max + ".");
  }
  return value;
}

function choice<T extends string>(data: Sap, options: T[]): T {
  const name = string(data);
  const match = options.find(option => option === name);
  if (match === undefined) throw Error("Expected one of " + options.join(", ") + ".");
  return match;
}

// Validate even when a shared program replaces the entire sound compiler.
function automation(data: Sap, parameter: "gain" | "pitch" | "cutoff"): Curve {
  const gain = parameter === "gain";
  const points: Curve = [];
  for (const point of vector(data, 9)) {
    const [shape, time, level] = vector(point, 3);
    const mode = choice(shape, ["set", "linear", "exponential"]);
    const seconds = scalar(time, 0, parameter === "pitch" ? 2 : 4);
    const value = scalar(level, 0, gain ? 0.5 : Infinity);
    if (!gain && !value) throw Error("Use positive frequencies.");
    const last = points[points.length - 1];
    if (!last && (mode !== "set" || seconds !== 0 || (gain && value !== 0))) {
      throw Error("Set the initial value at time zero. Gain must start at zero.");
    }
    if (last && seconds <= last.seconds) throw Error("Use increasing ramp times.");
    if (mode === "exponential" && (!last.value || !value)) throw Error("Exponential ramps need positive values.");
    points.push({ mode, seconds, value });
  }
  if (points.length < (gain ? 2 : 1)) throw Error("Incomplete automation.");
  return points;
}

function readPatch(data: Sap): Patch {
  return vector(data, 6).map(layer => {
    const [source, mode, pan, room, delay, q, gain, pitch, cutoff] = vector(layer, 9);
    return {
      wave: choice(source, ["sine", "triangle", "square", "sawtooth", "noise"]),
      filter: choice(mode, ["none", "lowpass", "highpass", "bandpass"]),
      pan: scalar(pan, -1, 1), room: scalar(room, 0, 1),
      delay: scalar(delay, 0, 3), resonance: scalar(q, 0, 20),
      gain: automation(gain, "gain"), pitch: automation(pitch, "pitch"), cutoff: automation(cutoff, "cutoff"),
    };
  });
}

function samples(data: Sap) {
  const values = vector(data, 2048).map(item => scalar(item, -1, 1));
  if (values.length < 2) throw Error("Expected at least two samples.");
  return values;
}

// Only bounded, inert drawing and audio data can cross the browser boundary.
export function readFrame(stack: Sap, count: number, inspecting = false): Frame {
  let index = 1;
  try {
    const [outputs, plan, legend, vocabulary] = vector(stack);
    const results: Result[] = [{ text: "", patterns: [] }, { text: "", patterns: [] }];
    for (const output of vector(outputs, count - 2)) {
      index = results.length;
      const [caption, strips, patch] = vector(output);
      const patterns: [string, string, boolean][] = [];
      for (const strip of vector(strips, 16)) {
        const [voice, pattern, live] = vector(strip);
        const notes = string(pattern);
        if ([...notes].length !== 16) throw Error("Expected 16 steps.");
        patterns.push([string(voice), notes, live?.[0] === Type.Bool && live[1]]);
      }
      results.push({ text: string(caption), patterns, patch: string(patch) });
    }
    if (results.length !== count) throw Error("Incomplete notebook result.");
    const words = vector(vocabulary).map(string);
    const marks: Score["marks"] = new Map();
    for (const mark of vector(legend, 256)) {
      const [symbol, glyph, style] = vector(mark);
      marks.set(string(symbol), [string(glyph), choice(style, ["", "on", "on soft"])]);
    }
    const shapes = new Map<string, Plot>();
    if (inspecting) {
      const master = { transfer: [], seconds: 0, reflections: [] };
      return { results, words, score: { bpm: 0, seconds: [], steps: [], shapes, marks, next: 0, master } };
    }
    const [tempo, duration, events, previews, cursor, effects] = vector(plan);
    const [transfer, length, reflections] = vector(effects);
    const master = { transfer: samples(transfer), seconds: scalar(length, 0.01, 4), reflections: samples(reflections) };
    const bpm = scalar(tempo, 1, 500), next = scalar(cursor, 0, 0xffffffff);
    const seconds = vector(duration, 16).map(step => scalar(step, 0.03, 1));
    for (const preview of vector(previews, 16)) {
      const [name, label, lines] = vector(preview);
      shapes.set(string(name), { label: string(label), lines: vector(lines, 6).map(string) });
    }
    const steps = vector(events, 16).map(step => vector(step, 16).map(readPatch));
    if (cursor[0] !== Type.U32 || seconds.length !== 16 || steps.length !== 16) {
      throw Error("Expected a complete bar.");
    }
    return { results, words, score: { bpm, seconds, steps, shapes, marks, next, master } };
  } catch (error) {
    throw new Fault(Math.min(index, count - 1), (error as Error).message);
  }
}
