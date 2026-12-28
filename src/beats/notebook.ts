import type { Patch } from "../synth";
import type { Score, Result } from "./score";
import { editor } from "./editor";

const notebook = document.getElementById("score")!;
export const rows: { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement }[] = [];
let step = -1;

export function addPhrase(text: string, run: () => void) {
  const box = document.createElement("div");
  box.className = "phrase";
  const button = document.createElement("button");
  button.className = "eval";
  button.textContent = "▶";
  button.title = "Run block (Ctrl + Enter)";
  button.setAttribute("aria-label", "Run block " + (rows.length + 1));
  button.onclick = run;
  const container = document.createElement("div");
  container.className = "editor";
  const input = document.createElement("textarea");
  input.setAttribute("aria-label", "Block " + (rows.length + 1));
  input.setAttribute("autocorrect", "off");
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.rows = 1;
  container.append(input);
  const result = document.createElement("output");
  result.className = "result";
  result.setAttribute("aria-live", "off");
  box.append(button, container, result);
  notebook.append(box);
  rows.push({ input, result, box });
  editor(input)(text);
  const size = () => resizeInput(input);
  input.addEventListener("input", size);
  // Folding a phrase changes neither its scope nor its execution order.
  const label = () => input.value.match(/^#c "([^"\n]+)"/)?.[1];
  if (label() && text.split("\n").length > 2) {
    const fold = document.createElement("button");
    fold.className = "fold";
    fold.textContent = label()!;
    const expand = (open: boolean) => {
      box.classList.toggle("expanded", open);
      container.hidden = !open;
      fold.setAttribute("aria-expanded", String(open));
      if (open) size();
    };
    fold.onclick = () => expand(!!container.hidden);
    input.addEventListener("input", () => { fold.textContent = label() || "Code"; });
    container.before(fold);
    expand(false);
  } else size();
  return input;
}

function resizeInput(input: HTMLTextAreaElement) {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}

function resize() {
  for (const { input } of rows) if (input.offsetWidth) resizeInput(input);
}
window.addEventListener("resize", resize);
document.fonts.ready.then(resize);

export function clearNotebook() {
  notebook.replaceChildren();
  rows.length = 0;
}

export function highlight(position: number) {
  step = position;
  for (const strip of notebook.querySelectorAll(".strip:not(.preview)")) {
    strip.querySelector(".current")?.classList.remove("current");
    if (step >= 0) strip.children[step]?.classList.add("current");
  }
}

function patternStrip(pattern: string, voice?: string, preview = false) {
  const strip = document.createElement("span");
  strip.className = "strip " + (voice ?? "pattern");
  strip.dataset.voice = voice ?? "";
  strip.classList.toggle("preview", preview);
  strip.setAttribute("role", "img");
  strip.setAttribute("aria-label", (voice ?? "pattern") + " " + pattern);
  strip.title = (voice ?? "pattern") + " · " + pattern + (preview ? " · preview" : "");
  for (const [i, value] of [...pattern].entries()) {
    const tick = document.createElement("i");
    if (value !== ".") {
      tick.className = value === "x" ? "on soft" : "on";
      tick.textContent = value;
    }
    if (!preview && i === step) tick.classList.add("current");
    strip.append(tick);
  }
  return strip;
}

// Draw the same attack, hold and exponential decay scheduled by Web Audio.
function drawPatch(voice: string, patch: Patch) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 240 30");
  svg.setAttribute("class", "shape " + voice);
  svg.setAttribute("role", "img");
  const end = Math.max(...patch.map(c => c.duration + c.delay));
  const title = document.createElementNS(ns, "title");
  title.textContent = voice + " · " + patch.map(l => l.wave).join(" + ") + " · " + Math.round(end * 1000) + " ms";
  svg.append(title);
  for (const { level, attack, hold, duration, delay } of patch) {
    const points = [delay / end * 240 + ",29"];
    const sustain = attack + hold;
    const point = (t: number, gain: number) => points.push(((t + delay) / end * 240) + "," + (29 - gain * 56));
    point(attack, level);
    point(sustain, level);
    for (let i = 1; i <= 48; i++) {
      point(sustain + (duration - sustain) * i / 48, level * Math.min(1, 0.0001 / level) ** (i / 48));
    }
    const line = document.createElementNS(ns, "polyline");
    line.setAttribute("points", points.join(" "));
    svg.append(line);
  }
  return svg;
}

export function display(index: number, data: Result, score: Score, previews?: Set<string>) {
  const el = rows[index].result;
  el.replaceChildren();
  el.classList.remove("error");
  const pattern = data.text?.match(/^['"]([.xX1-8]{16})"?$/)?.[1];
  if (pattern) el.append(patternStrip(pattern, undefined, true));
  else if (data.text) el.append(data.text);
  for (const [voice, pattern] of data.patterns) el.append(patternStrip(pattern, voice, !previews || previews.has(voice)));
  const shape = score.shapes.get(data.patch ?? "");
  if (data.patch && shape?.length) el.append(drawPatch(data.patch, shape));
}

export function displayError(index: number, message: string) {
  const row = rows[index];
  if (!row) return;
  row.result.classList.add("error");
  row.result.textContent = message;
  row.box.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
}

const files = new Map<string, Promise<string>>();
export function source(path: string) {
  if (!files.has(path)) {
    files.set(path, fetch(path).then(response => {
      if (!response.ok) throw Error("Could not load " + path);
      return response.text();
    }));
  }
  return files.get(path)!;
}

// Browser and VM sources are read-only. Fetch them on demand so the
// notebook never downloads a second copy of the runtime to start playing.
for (const link of document.querySelectorAll<HTMLAnchorElement>(".sources a")) {
  const block = document.createElement("details");
  const heading = document.createElement("summary");
  const code = document.createElement("pre");
  heading.textContent = link.textContent;
  link.replaceWith(block);
  link.setAttribute("aria-label", "Open " + link.textContent);
  link.textContent = "↗";
  heading.append(link);
  block.append(heading, code);
  block.ontoggle = async () => {
    if (!block.open || code.textContent) return;
    code.textContent = "loading…";
    try {
      code.textContent = await source(link.pathname);
    } catch {
      code.textContent = "Could not load this source. Open the file with ↗.";
    }
  };
}
