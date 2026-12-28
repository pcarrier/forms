import { Type, type Sap } from "../sap";
import { readPatch, type Master, type Patch } from "../synth";

// The worker receives a complete STORM program, including the editable
// bootstrap and notebook evaluator. Blocks are data until the evaluator
// reads them, so even syntax errors have a block number.
export function program([stork, notebook, ...blocks]: string[], bar: number, inspecting = false) {
  const sources = blocks.map(code => JSON.stringify("[ " + code + " ]")).join("\n");
  return stork + "\n{ bar #u32 " + bar + " inspecting " + (inspecting ? "#t" : "#f") +
    " blocks [ " + sources + " ] } %8\n" + notebook;
}

export type Plot = { label: string; lines: string[] };
export type Score = { bpm: number; seconds: number[]; steps: Patch[][]; shapes: Map<string, Plot>; next: number; master: Master };
export type Result = { text: string; patterns: [string, string, boolean][]; patch?: string };
export type Frame = { score: Score; results: Result[] };

export class Fault extends Error {
  constructor(public index: number, message: string) { super(message); }
}

function vector(data: Sap) {
  if (data?.[0] !== Type.Vec) throw Error("Expected a vector.");
  const [, ...items] = data;
  return items;
}

function pairs(data: Sap) {
  if (data?.[0] !== Type.Map) throw Error("Expected a map.");
  const [, ...items] = data;
  const entries = new Map<string, Sap>();
  for (let i = 0; i < items.length; i += 2) entries.set(string(items[i]), items[i + 1]);
  return entries;
}

function string(data: Sap) {
  if (data?.[0] !== Type.Str) throw Error("Expected a string.");
  return data[1];
}

function curve(data: Sap) {
  const values = vector(data).map(item => Number(item[1]));
  if (values.length < 2 || values.length > 2048 || !values.every(v => Math.abs(v) <= 1)) {
    throw Error("Use a curve with samples between −1 and 1.");
  }
  return values;
}

// Only bounded, inert drawing and audio data can cross the browser boundary.
export function readFrame(stack: Sap, count: number, inspecting = false): Frame {
  let index = 1;
  try {
    const [outputs, plan] = vector(stack);
    const results: Result[] = [{ text: "", patterns: [] }, { text: "", patterns: [] }];
    for (const output of vector(outputs)) {
      index = results.length;
      const [caption, strips, patch] = vector(output);
      const patterns: [string, string, boolean][] = [];
      for (const [voice, strip] of pairs(strips)) {
        const [pattern, live] = vector(strip);
        const notes = string(pattern);
        if ([...notes].length !== 16) throw Error("Expected 16 steps.");
        patterns.push([voice, notes, live?.[1] === true]);
      }
      results.push({ text: string(caption), patterns, patch: string(patch) });
    }
    if (results.length !== count) throw Error("Incomplete notebook result.");
    const shapes = new Map<string, Plot>();
    if (inspecting) {
      const master = { transfer: [], seconds: 0, reflections: [] };
      return { results, score: { bpm: 0, seconds: [], steps: [], shapes, next: 0, master } };
    }
    const [tempo, duration, events, previews, cursor, effects] = vector(plan);
    const [transfer, length, reflections] = vector(effects);
    const master = { transfer: curve(transfer), seconds: Number(length[1]), reflections: curve(reflections) };
    if (!(master.seconds >= 0.01 && master.seconds <= 4)) throw Error("Use a room length of 0.01 to 4 seconds.");
    const bpm = Number(tempo[1]), next = Number(cursor[1]);
    const seconds = vector(duration).map(step => Number(step[1]));
    if (cursor[0] !== Type.U32 || !Number.isFinite(bpm) ||
        seconds.length !== 16 || !seconds.every(s => s >= 0.03 && s <= 1)) {
      throw Error("Invalid playback timing.");
    }
    for (const [name, shape] of pairs(previews)) {
      const [label, lines] = vector(shape);
      shapes.set(name, { label: string(label), lines: vector(lines).map(string) });
    }
    const steps = vector(events).map(step => {
      const patches = vector(step);
      if (patches.length > 16) throw Error("Too many sounds.");
      return patches.map(readPatch);
    });
    if (steps.length !== 16) throw Error("Expected a complete bar.");
    return { results, score: { bpm, seconds, steps, shapes, next, master } };
  } catch (error) {
    throw new Fault(Math.min(index, count - 1), (error as Error).message);
  }
}
