import { createController } from "../evaluate";
import { createEvaluator } from "../worker-client";
import type { VM } from "../../wat/runtime.js";
import type { Frame, Marker, Pattern } from "./score";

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

// Replies use execution order. Resolve every reference with the slots of
// the original request, even if a block was inserted while it was running.
export function assignSlots(frame: Frame, slots: number[]) {
  const results = frame.results;
  frame.results = [];
  slots.forEach((slot, i) => {
    const result = results[i];
    for (const p of result.patterns) if (p.writer !== undefined) p.writer = slots[p.writer];
    if (result.soundLink) result.soundLink.writer = slots[result.soundLink.writer];
    frame.results[slot] = result;
  });
  for (const group of frame.controls?.sliders ?? []) group[0] = slots[group[0]];
}

// Each score contains only attacks in its own window. Carry the visible
// parts of longer notes into the next window without adding audio cues.
type Strips = { results: { patterns: Pattern[] }[] };

export function continueNotes(previous: Strips | undefined, next: Frame, advance = true) {
  if (!previous) return;
  next.results.forEach(({ patterns }, slot) => {
    for (const pattern of patterns) {
      const prior = previous.results[slot]?.patterns.find(p => p.voice === pattern.voice && p.live === pattern.live);
      if (!prior) continue;
      if (!advance) {
        if (prior.held) pattern.held = prior.held;
        continue;
      }
      const held: Marker[] = [];
      for (const group of [prior.held, prior.markers]) {
        if (!group) continue;
        for (const [start, glyph, end] of group) {
          if (end !== undefined && end > 1) held.push([start - 1, glyph, end - 1]);
        }
      }
      if (held.length) pattern.held = held;
    }
  });
}

// Manual stepping can revisit a bar whose attack was several bars earlier.
// Only remember rows with ties, never audio buffers or playback history.
export function noteTrail() {
  let current: Frame | undefined;
  const visited = new Map<string, Strips>();
  return {
    reset() {
      visited.clear();
      current = undefined;
    },
    preview(next: Frame) { continueNotes(current, next); },
    advance(next: Frame, manual: boolean) {
      if (manual && current?.controls) {
        const results: Strips["results"] = [];
        current.results.forEach((row, i) => {
          const patterns = row.patterns.filter(p => p.held);
          if (patterns.length) results[i] = { patterns };
        });
        if (results.length) visited.set(current.controls.bar, { results });
        else visited.delete(current.controls.bar);
      }
      current = next;
    },
    present(next: Frame) {
      const bar = next.controls?.bar;
      if (bar) continueNotes(current?.controls?.bar === bar ? current : visited.get(bar), next, false);
      current = next;
    },
  };
}

export function musicSession(stork: string, reader: string,
    dispatch: (event: string, data: object, frame?: Frame) => void) {
  const evaluate = createEvaluator("beats", [stork, reader]);
  return async (id: number, count: number, inspecting: boolean, program: string, slots: number[]) => {
    const { frame, error: message, index = 0 } = await evaluate(id, program, count, inspecting);
    if (!frame) return dispatch("rejected", { id, index: slots[index] ?? 0, message });
    assignSlots(frame, slots);
    const { next, clock, master, steps } = frame.score;
    const info = { ...frame.controls, next, clock, master, rows: frame.results.length, notes: steps.some(step => step.length) };
    dispatch("resolved", { id, info }, frame);
  };
}
