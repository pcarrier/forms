import { Type, type Sap } from "../sap";
import { readPatch, type Patch } from "../synth";

// The worker receives a complete STORM program, including the editable
// bootstrap and notebook evaluator. Blocks are data until the evaluator
// reads them, so even syntax errors have a block number.
export function program([stork, notebook, ...blocks]: string[], bar: number, inspecting = false) {
  const sources = blocks.map(code => JSON.stringify("[ " + code + " ]")).join("\n");
  return stork + "\n{ bar #u32 " + bar + " inspecting " + (inspecting ? "#t" : "#f") +
    " blocks [ " + sources + " ] } %8\n" + notebook;
}

export type Score = { bpm: number; seconds: number; steps: Patch[][]; shapes: Map<string, Patch> };
export type Result = { text: string; patterns: [string, string][]; patch?: string };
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

// Only bounded, inert drawing and audio data can cross the browser boundary.
export function readFrame(stack: Sap, count: number, inspecting = false): Frame {
  let index = 1;
  try {
    const [outputs, plan] = vector(stack);
    const results: Result[] = [{ text: "", patterns: [] }, { text: "", patterns: [] }];
    for (const output of vector(outputs)) {
      index = results.length;
      const [caption, strips, patch] = vector(output);
      const patterns: [string, string][] = [];
      for (const [voice, pattern] of pairs(strips)) {
        const notes = string(pattern);
        if ([...notes].length !== 16) throw Error("Expected 16 steps.");
        patterns.push([voice, notes]);
      }
      results.push({ text: string(caption), patterns, patch: string(patch) });
    }
    if (results.length !== count) throw Error("Incomplete notebook result.");
    const steps: Patch[][] = Array.from({ length: 16 }, () => []);
    const shapes = new Map<string, Patch>();
    if (inspecting) return { results, score: { bpm: 0, seconds: 0, steps, shapes } };
    const [tempo, duration, events, previews] = vector(plan);
    const bpm = Number(tempo[1]), seconds = Number(duration[1]);
    if (!(Number.isFinite(bpm) && bpm > 0 && seconds >= 0.06 && seconds <= 1)) throw Error("Invalid step duration.");
    for (const [name, shape] of pairs(previews)) shapes.set(name, readPatch(shape));
    for (const event of vector(events)) {
      const [position, , layers] = vector(event);
      const step = steps[Number(position[1])];
      if (!step || step.length >= 16) throw Error("Invalid step or too many sounds.");
      step.push(readPatch(layers));
    }
    return { results, score: { bpm, seconds, steps, shapes } };
  } catch (error) {
    throw new Fault(Math.min(index, count - 1), (error as Error).message);
  }
}
