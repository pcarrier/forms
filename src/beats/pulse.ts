import { formTokens } from "../syntax";
import type { Decision, Pattern } from "./score";

// A written character, or the word that generated a rest.
type Origin = number | Mark;
type Part = { start: number; end: number; text: string; items?: Part[]; offsets?: Origin[]; via?: Part[]; fitted?: boolean };
const counts = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen".split(" ");

// Keep the offsets from BEST, including quotes and comments before a pattern.
// A voice inside an unevaluated quotation isn't a reliable playback target.
function parts(source: string) {
  const root: Part[] = [], stack = [root];
  for (const { start, end, kind } of formTokens(source)) {
    if (kind === "comment") continue;
    if (kind === "close") {
      if (stack.length > 1) {
        stack.pop();
        const parent = stack[stack.length - 1];
        parent[parent.length - 1].end = end;
      }
      continue;
    }
    const part: Part = { start, end, text: source.slice(start, end) };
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

type Mark = [at: number, length: number];
type Frames = Mark[][];

// Follow the choices the score actually made. Keep the written positions,
// including identical alternatives, without running any user code here.
function selected(input: Part[], decisions: Decision[], route: Mark[]) {
  const out: Part[] = [];
  let cursor = 0;
  function mark(part: Part) {
    route.push([part.start, part.text.length]);
    if (part.items) route.push([part.end - 1, 1]);
  }
  function last(predicate: (part: Part) => boolean) {
    let n = out.length - 1;
    while (n >= 0 && !predicate(out[n])) n--;
    return n;
  }
  // Defer marking selectors until fill and drop have removed unused phrases.
  function append(right: Part, via: Part[] = []) {
    const left = out.pop()!;
    out.push({ ...left, offsets: offsets(left)!.concat(offsets(right)!),
      via: [...left.via ?? [], ...right.via ?? [], ...via] });
  }
  // Form's gather uses indices in the concatenated inputs. Resolve them
  // through earlier operations, wrapping repeated literals at their period.
  function gather(token: Part, sizes: number[], picks: number[]) {
    const inputs: Origin[][] = [], via = [token];
    let begin = out.length;
    while (begin && inputs.length < sizes.length) {
      const part = out[--begin], phrase = offsets(part);
      if (phrase) {
        inputs.unshift(phrase);
        via.push(...part.via ?? []);
      } else via.push(part);
    }
    if (inputs.length !== sizes.length) return false;
    const result = picks.map((index): Origin => {
      if (index >= 0) for (let n = 0; n < sizes.length; n++) {
        if (index < sizes[n]) return inputs[n][index % inputs[n].length];
        index -= sizes[n];
      }
      return [token.start, token.text.length];
    });
    // euclid-in applies seq, fitting all gathered steps into one bar.
    out.splice(begin, out.length - begin, { ...out[begin], offsets: result, via, fitted: token.text === "euclid-in" });
    return true;
  }
  function follow(items: Part[]) {
    for (const token of items) {
      const op = token.text;
      const decision = decisions[cursor];
      // Form reports the actual index used by a helper ending in get +.
      // Keep offsets from both literals, even if they contain the same notes.
      if (decision?.[0] === "append:" + op && typeof decision[1] === "number") {
        cursor++;
        const choice = out[out.length - 1]?.items?.[decision[1]];
        if (choice && offsets(choice) && out.length >= 2 && offsets(out[out.length - 2])) {
          append(choice, [out.pop()!, token]);
          continue;
        }
      } else if (decision && (decision[0] === op || decision[0] === "select:" + op ||
          (op === "vary" && decision[0] === "shift") ||
          (op === "harmony" && decision[0] === "continuous"))) {
        const index = decision[1];
        cursor++;
        if (Array.isArray(index)) {
          if (!gather(token, ...index) || op === "harmony") out.push(token);
          continue;
        }
        if (op === "cond" || op === "if" || op === "when") {
          const group = out.pop();
          let branch = group;
          if (op === "cond" && group?.items) {
            branch = group.items[index];
            mark(group);
            const test = group.items[index - 1];
            if (index % 2 && test?.items) { mark(test); test.items.forEach(mark); }
          } else {
            if (op === "if") {
              const yes = out.pop();
              if (!index) branch = yes;
            }
            // The predicate consumed its operands, leaving any earlier
            // phrase available to the selected arm or a later concatenation.
            const base = last(item => !!offsets(item) || item.text === "rest");
            if (base >= 0) out.splice(base + 1);
            else if (out[out.length - 1]?.text === "every") out.splice(-2);
            if (op === "when" && !index) continue;
          }
          if (branch) {
            mark(token);
            if (branch.items) { mark(branch); follow(branch.items); }
            else out.push(branch);
            continue;
          }
        }
        if (decision[0] === "select:" + op || ["choose", "get", "held", "at", "cycle"].includes(op)) {
          const n = last(item => !!item.items);
          const choice = out[n]?.items?.[index];
          if (choice) {
            out.push({ ...choice, via: [...out.splice(n), token] });
            continue;
          }
        }
        if (op === "fill") {
          const n = last(item => !!offsets(item) || item.text === "rest");
          if (n >= 1) {
            out.splice(n + 1).forEach(mark);
            mark(token);
            out.splice(index ? 0 : n, index ? n : 1);
            continue;
          }
        }
      }
      if (op === "eval" && out[out.length - 1]?.items) {
        const branch = out.pop()!;
        branch.via?.forEach(mark);
        mark(branch);
        mark(token);
        follow(branch.items!);
      } else if ((op === "+" || op === "swap") && out.length >= 2 &&
          offsets(out[out.length - 1]) && offsets(out[out.length - 2])) {
        const right = out.pop()!;
        if (op === "+") append(right);
        else out.splice(-1, 0, right);
      } else if (op === "drop") out.pop();
      else out.push(token);
    }
  }
  follow(input);
  for (const part of out) part.via?.forEach(mark);
  return out;
}

function offsets(part: Part): Origin[] | undefined {
  if (part.offsets) return part.offsets;
  const phrase = literal(part);
  if (phrase) return Array.from(phrase.text, (_, i) => phrase.start + i);
}

// Compare source positions with the actual onsets from Form. Rounding
// here absorbs floating-point error in the UI only, never in the score.
export const tickKey = (step: number) => Math.round(step * 1e6) / 1e6;
function positions(part: Part | undefined, op: string, size: number, bar: number, factor: number, reverse: boolean) {
  const events: [number, Origin][] = [];
  if (!part || factor < 1) return events;
  if (!op && !part.fitted) {
    const phrase = offsets(part);
    if (phrase) for (let i = 0; i < size; i++) {
      events.push([i, phrase[(bar * size + i) % phrase.length]]);
    }
    return events;
  }
  const bars = op === "slow" ? factor : 1;
  const length = size * bars, first = (bar % bars) * size;
  function visit(node: Part, numerator: number, denominator: number) {
    if (node.items) {
      const n = node.items.length;
      node.items.forEach((item, i) => visit(item, numerator * n + i, denominator * n));
    } else {
      const leaf = offsets(node);
      if (!leaf && !/^[.xX1-8]+$/.test(node.text)) return;
      const n = leaf?.length ?? node.text.length;
      for (let i = 0; i < n; i++) {
        const duration = length / (denominator * n);
        const step = (numerator * n + i) * duration - first;
        if (step < 0 || step >= size) continue;
        events.push([tickKey(reverse ? Math.max(0, size - step - duration) : step), leaf?.[i] ?? node.start + i]);
      }
    }
  }
  const items = part.items ?? [];
  if (op === "fast") for (let i = 0; i < factor; i++) visit(part, i, factor);
  else if (op === "stack") items.forEach(item => visit(item, 0, 1));
  else if (op === "alt" && items.length) visit(items[bar % items.length], 0, 1);
  else visit(part, 0, 1);
  return events.sort(([a], [b]) => a - b);
}

export function sourceSteps(source: string, patterns: Pattern[], bar: number, route: Mark[] = []) {
  const block = parts(source);
  const steps: Frames = [];
  for (const { voice, notes, live, markers, decisions } of patterns) {
    if (!live) continue;
    let path = block;
    let end = path.map(p => p.text).lastIndexOf(voice);
    if (end < 0 && decisions?.length) {
      path = selected(block, decisions, route);
      end = path.map(p => p.text).lastIndexOf(voice);
    }
    if (end < 0) continue;
    const target = path[end];
    let begin = end;
    while (begin && !patterns.some(p => p.voice === path[begin - 1].text)) begin--;
    const phrase = path.slice(begin, end);
    const tokens = path === block && decisions?.length ? selected(phrase, decisions, route) : phrase;
    let i = tokens.length - 1;
    let reverse = false, harmony = false, factor = 1;
    while (i >= 0 && ["twice", "four-times", "harmony", "continuous", "rev"].includes(tokens[i].text)) {
      const token = tokens[i--];
      if (token.text === "harmony") harmony = true;
      if (token.text === "rev") reverse = !reverse;
      route.push([token.start, token.text.length]);
    }
    const body = tokens[i - 1]?.items;
    if (tokens[i]?.text === "when" && body?.length === 1 && body[0].text === "rev" && tokens[i - 2]?.text === "every") {
      const period = counts.indexOf(tokens[i - 3]?.text);
      reverse = period > 0 && (bar + 1) % period === 0;
      i -= 4;
    }
    const operation = tokens[i];
    const op = ["seq", "alt", "stack", "fast", "slow"].includes(tokens[i]?.text) ? tokens[i--].text : "";
    if (op === "slow" || op === "fast") {
      const rate = tokens[i--]?.text;
      factor = counts.indexOf(rate);
      if (tokens[i]?.text === "#u32" && /^\d+$/.test(rate)) {
        factor = Number(rate);
        i--;
      }
      // Never iterate an arbitrary literal from an editor. Each copy of
      // a sequence with hits needs at least one place on the audio grid.
      if (op === "fast" && factor > notes.length * 16) factor = 0;
    }
    const written = positions(tokens[i], op, notes.length, bar, factor, reverse);
    // Rests have no audio cues, but keep their own positions in the source.
    const grid = op && !markers;
    const played: [number, string][] = markers?.length
      ? markers.map(([fraction, glyph]) => [tickKey(fraction * notes.length), glyph])
      : Array.from(notes, (glyph, step) => [step, glyph] as [number, string]).filter(([, glyph]) => glyph !== ".");
    const rounded = (step: number) => grid ? Math.min(notes.length - 1, Math.round(step)) : step;
    let hits = written.filter((event): event is [number, number] =>
      typeof event[1] === "number" && source[event[1]] !== ".");
    if (grid) hits = [...new Map(hits.map(([pos, at]) => [rounded(pos), at])).entries()];
    const aligned = written.length && hits.length === played.length && hits.every(([pos, at], j) => {
      const [step, glyph] = played[j];
      return pos === step && (source[at] === glyph || (harmony && /[1-8]/.test(source[at]) && /[1-8]/.test(glyph)));
    });
    if (aligned) {
      if (op) route.push([operation.start, op.length]);
      if (decisions?.length || op) route.push([target.start, voice.length]);
      for (const [step, at] of hits) (steps[step] ??= []).push([at, 1]);
      for (const [pos, at] of written) {
        if (typeof at !== "number") (steps[rounded(pos)] ??= []).push(at);
        else if (source[at] === ".") (steps[rounded(pos)] ??= []).push([at, 1]);
      }
    } else {
      for (const [step] of played) (steps[step] ??= []).push([target.start, voice.length]);
    }
  }
  return steps;
}

// Wrap each target once per bar. Subsequent ticks only move the CSS class.
// The textarea, its selection and the overlay's text content stay untouched.
function markers(layer: Element, steps: Frames, route: Mark[]) {
  for (const old of layer.querySelectorAll("[data-note]")) old.replaceWith(old.firstChild!);
  layer.normalize();
  const spans = new Map<number, HTMLElement>();
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let base = 0, node = walk.nextNode() as Text | null;
  const targets = Object.values(steps).flat();
  const path = new Set(route.map(([at]) => at));
  const generated = new Set(targets.filter(([, length]) => length > 1).map(([at]) => at));
  for (const [at, length] of targets.concat(route).sort(([a], [b]) => a - b)) {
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
    if (path.has(at)) span.classList.add("route");
    else if (route.length && length === 1) span.classList.add("chosen");
    if (target.data === "." || (path.has(at) && generated.has(at))) span.classList.add("rest");
    target.replaceWith(span);
    span.append(target);
    spans.set(at, span);
  }
  return new Map(Object.entries(steps).map(([time, group]) =>
    [+time, group.flatMap(([at]) => spans.get(at) ?? [])]));
}

type Cache = { first: ChildNode | null; patterns: Pattern[]; bar: number; frames: Map<number, HTMLElement[]>; active?: HTMLElement[] };
const cache = new WeakMap<Element, Cache>();

export function pulse(input: HTMLTextAreaElement, patterns: Pattern[], bar: number, step: number) {
  const layer = input.previousElementSibling;
  if (!layer) return;
  let state = cache.get(layer);
  if (!Number.isInteger(step) && !state?.frames.has(step)) return;
  state?.active?.forEach(span => span.classList.remove("pulse"));
  layer.classList.toggle("tracking", step >= 0 && !!patterns.length);
  if (step < 0 || !patterns.length) return;
  if (!state || state.first !== layer.firstChild || state.patterns !== patterns || state.bar !== bar) {
    const route: Mark[] = [];
    const frames = markers(layer, sourceSteps(input.value, patterns, bar, route), route);
    state = { first: layer.firstChild, patterns, bar, frames };
    cache.set(layer, state);
  }
  state.active = state.frames.get(step);
  state.active?.forEach(span => span.classList.add("pulse"));
  return state.frames.keys();
}
