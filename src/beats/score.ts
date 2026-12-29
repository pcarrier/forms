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

export type Plot = {
  voice: string; viewBox: string; title: string; lines: string[];
  patch: Patch; duration: number;
  spectrum: { low: number; high: number; bins: number[] };
};
export type Pattern = {
  voice: string; notes: string; live: boolean; title: string; label: string; cells: [string, string][];
};
export type Score = {
  bpm: number;
  seconds: number[];
  steps: Patch[][];
  next: number;
  master: Master;
};
export type Result = { text: string; patterns: Pattern[]; plot?: Plot };
export type Frame = { score: Score; results: Result[]; words: string[] };

export class Fault extends Error {
  constructor(public index: number, message: string) { super(message); }
}

export function vector(data: Sap, limit = Infinity) {
  if (data?.[0] !== Type.Vec || data.length > limit + 1) throw Error("Invalid vector.");
  const [, ...items] = data;
  return items;
}

export function string(data: Sap) {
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

function readRoute(data: Sap, filter: string) {
  const route: Patch[number]["route"] = [];
  for (const item of vector(data, 5)) {
    const stage = choice(item, ["filter", "gain", "room", "pan", "out"]);
    if (route.includes(stage)) throw Error("Use each stage at most once.");
    if (stage === "filter" && filter === "none") throw Error("Choose a filter for this route.");
    if ((stage === "room" || stage === "out") && !route.includes("gain")) {
      throw Error("Route through gain before sending to room or out.");
    }
    route.push(stage);
  }
  const last = route[route.length - 1];
  if (route.length && last !== "room" && last !== "out") throw Error("End the route with room or out.");
  return route;
}

function readPatch(data: Sap): Patch {
  return vector(data, 6).map(layer => {
    const [source, mode, pan, room, delay, q, gain, pitch, cutoff, length, path] = vector(layer, 11);
    const filter = choice(mode, ["none", "lowpass", "highpass", "bandpass"]);
    const duration = scalar(length, 0, 4);
    if (!duration) throw Error("Source duration must be positive.");
    return {
      wave: choice(source, ["sine", "triangle", "square", "sawtooth", "noise"]),
      filter, duration, route: readRoute(path, filter),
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

function readPattern(data: Sap, length: number): Pattern {
  const [name, pattern, active, title, label, ticks] = vector(data);
  const notes = string(pattern), live = active?.[0] === Type.Bool && active[1];
  const cells = vector(ticks, 64).map((tick): [string, string] => {
    const [glyph, style] = vector(tick);
    return [string(glyph), choice(style, ["", "on", "on soft", "beat", "beat on", "beat on soft"])];
  });
  if (!cells.length || cells.length !== [...notes].length || (live && cells.length !== length)) {
    throw Error("The pattern and playhead lengths disagree.");
  }
  return { voice: string(name), notes, live, title: string(title), label: string(label), cells };
}

function readPlot(data: Sap): Plot | undefined {
  const [name, box, title, lines, sound, span, settings] = vector(data);
  if (!name) return;
  const [floor, ceiling, edges] = vector(settings);
  const low = scalar(floor, -160, 0), high = scalar(ceiling, -160, 0);
  const bins = vector(edges, 257).map(edge => scalar(edge, 0, 1024));
  if (low >= high || bins.length < 2 || bins.some((v, i) => i > 0 && v <= bins[i - 1])) {
    throw Error("Use increasing decibel limits and frequency bins.");
  }
  return {
    voice: string(name), viewBox: string(box), title: string(title), lines: vector(lines, 6).map(string),
    patch: readPatch(sound), duration: scalar(span, 0, 7), spectrum: { low, high, bins },
  };
}

// Only bounded, inert drawing and audio data can cross the browser boundary.
export function readFrame(stack: Sap, count: number, inspecting = false): Frame {
  let index = 1;
  try {
    const [outputs, plan, vocabulary] = vector(stack);
    const [tempo, duration, events, cursor, effects] = vector(plan);
    const seconds = inspecting ? [] : vector(duration, 64).map(step => scalar(step, 0.03, 1));
    const results: Result[] = [{ text: "", patterns: [] }, { text: "", patterns: [] }];
    for (const output of vector(outputs, count - 2)) {
      index = results.length;
      const [caption, strips, plot] = vector(output);
      const patterns = vector(strips, 16).map(strip => readPattern(strip, seconds.length));
      results.push({ text: string(caption), patterns, plot: readPlot(plot) });
    }
    if (results.length !== count) throw Error("Incomplete notebook result.");
    const words = vector(vocabulary).map(string);
    if (inspecting) {
      const master = { transfer: [], seconds: 0, reflections: [] };
      return { results, words, score: { bpm: 0, seconds, steps: [], next: 0, master } };
    }
    const [transfer, length, reflections] = vector(effects);
    const master = { transfer: samples(transfer), seconds: scalar(length, 0.01, 4), reflections: samples(reflections) };
    const bpm = scalar(tempo, 1, 500), next = scalar(cursor, 0, 0xffffffff);
    const steps = vector(events, 64).map(step => vector(step, 16).map(readPatch));
    if (cursor[0] !== Type.U32 || !steps.length || seconds.length !== steps.length) {
      throw Error("Expected a complete bar.");
    }
    return { results, words, score: { bpm, seconds, steps, next, master } };
  } catch (error) {
    throw new Fault(Math.min(index, count - 1), (error as Error).message);
  }
}
