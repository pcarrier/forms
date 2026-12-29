import { formTokens } from "../syntax";
import type { Pattern } from "./score";

type Part = { start: number; text: string; items?: Part[] };
const counts = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen".split(" ");

// Keep the offsets from BEST, including quotes and comments before a pattern.
// A voice inside an unevaluated quotation isn't a reliable playback target.
function parts(source: string) {
  const root: Part[] = [], stack = [root];
  for (const { start, end, kind } of formTokens(source)) {
    if (kind === "comment") continue;
    if (kind === "close") {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const part: Part = { start, text: source.slice(start, end) };
    stack[stack.length - 1].push(part);
    if (kind === "open") {
      if (stack.length > 256) return [];
      stack.push(part.items = []);
    }
  }
  return root;
}

function literal({ start, text }: Part) {
  const notes = /^(?:"([.xX1-8]+)"|'([.xX1-8]+))$/.exec(text);
  if (notes) return { start: start + 1, text: notes[1] || notes[2] };
}

// Map the written subdivisions to steps, then check against the actual VM
// result. If a transform changed it, pulse the voice word on each hit.
function positions(part: Part | undefined, op: string, size: number, bar: number, factor: number) {
  const offsets = Array<number>(size).fill(-1);
  if (!part || factor < 1) return offsets;
  if (!op) {
    const phrase = literal(part);
    if (phrase) return offsets.map((_, step) => phrase.start + (bar * size + step) % phrase.text.length);
  } else {
    const bars = op === "slow" ? factor : 1;
    const length = size * bars, first = (bar % bars) * size;
    function visit(node: Part, numerator: number, denominator: number) {
      if (node.items) {
        const n = node.items.length;
        node.items.forEach((item, i) => visit(item, numerator * n + i, denominator * n));
      } else {
        const leaf = literal(node) ?? node;
        if (!/^[.xX1-8]+$/.test(leaf.text)) return;
        const n = leaf.text.length;
        for (let i = 0; i < n; i++) {
          const step = Math.min(length - 1, Math.round((numerator * n + i) * length / (denominator * n))) - first;
          if (step >= 0 && step < size && leaf.text[i] !== ".") offsets[step] = leaf.start + i;
        }
      }
    }
    const items = part.items ?? [];
    if (op === "fast") for (let i = 0; i < factor; i++) visit(part, i, factor);
    else if (op === "stack") items.forEach(item => visit(item, 0, 1));
    else if (op === "alt" && items.length) visit(items[bar % items.length], 0, 1);
    else visit(part, 0, 1);
  }
  return offsets;
}

export function sourceSteps(source: string, patterns: Pattern[], bar: number) {
  const tokens = parts(source);
  const steps: [number, number][][] = [];
  for (const { voice, notes, live } of patterns) {
    if (!live) continue;
    let i = tokens.length - 1;
    while (i >= 0 && tokens[i].text !== voice) i--;
    if (i < 0) continue;
    const target = tokens[i--];
    while (i >= 0 && ["twice", "four-times", "harmony", "continuous"].includes(tokens[i].text)) i--;
    let reverse = false, factor = 1;
    const body = tokens[i - 1]?.items;
    if (tokens[i]?.text === "when" && body?.length === 1 && body[0].text === "rev" && tokens[i - 2]?.text === "every") {
      const period = counts.indexOf(tokens[i - 3]?.text);
      reverse = period > 0 && (bar + 1) % period === 0;
      i -= 4;
    }
    const op = ["seq", "alt", "stack", "fast", "slow"].includes(tokens[i]?.text) ? tokens[i--].text : "";
    if (op === "slow" || op === "fast") factor = counts.indexOf(tokens[i--]?.text);
    const offsets = positions(tokens[i], op, notes.length, bar, factor);
    if (reverse) offsets.reverse();
    const aligned = offsets.every((at, j) => (source[at] ?? ".") === notes[j]);
    offsets.forEach((at, j) => {
      if (aligned && at >= 0) (steps[j] ??= []).push([at, 1]);
      else if (notes[j] !== ".") (steps[j] ??= []).push([target.start, voice.length]);
    });
  }
  return steps;
}

// Wrap each target once per bar. Subsequent ticks only move the CSS class.
// The textarea, its selection and the overlay's text content stay untouched.
function markers(layer: Element, steps: [number, number][][]) {
  for (const old of layer.querySelectorAll("[data-note]")) old.replaceWith(old.firstChild!);
  layer.normalize();
  const spans = new Map<number, HTMLElement>();
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let base = 0, node = walk.nextNode() as Text | null;
  for (const [at, length] of steps.flat().sort(([a], [b]) => a - b)) {
    if (spans.has(at)) continue;
    while (node && at >= base + node.length) {
      base += node.length;
      node = walk.nextNode() as Text | null;
    }
    if (!node || at < base || at + length > base + node.length) continue;
    const target = node.splitText(at - base);
    node = target.splitText(length);
    walk.currentNode = node;
    base = at + length;
    const span = document.createElement("span");
    span.dataset.note = "";
    target.replaceWith(span);
    span.append(target);
    spans.set(at, span);
  }
  return steps.map(group => group.flatMap(([at]) => spans.get(at) ?? []));
}

type Cache = { first: ChildNode | null; patterns: Pattern[]; bar: number; frames: HTMLElement[][]; active?: HTMLElement[] };
const cache = new WeakMap<Element, Cache>();

export function pulse(input: HTMLTextAreaElement, patterns: Pattern[], bar: number, step: number) {
  const layer = input.previousElementSibling;
  if (!layer) return;
  let state = cache.get(layer);
  state?.active?.forEach(span => span.classList.remove("pulse"));
  if (step < 0 || !patterns.length) return;
  if (!state || state.first !== layer.firstChild || state.patterns !== patterns || state.bar !== bar) {
    const frames = markers(layer, sourceSteps(input.value, patterns, bar));
    state = { first: layer.firstChild, patterns, bar, frames };
    cache.set(layer, state);
  }
  state.active = state.frames[step];
  state.active?.forEach(span => span.classList.add("pulse"));
}
