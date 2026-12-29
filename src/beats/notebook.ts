import { spectrogram, type Master } from "../synth";
import type { Pattern, Result, Plot } from "./score";
import { editor } from "./editor";

const score = document.getElementById("score")!;
export const rows: { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement; repaint: () => void }[] = [];
let step = -1;

export function addPhrase(index: number, name: string, text: string, run: () => void, definition: boolean) {
  const box = document.createElement("div");
  box.className = "phrase";
  const button = document.createElement("button");
  button.className = "eval";
  button.textContent = "▶";
  button.title = "Run block (Ctrl + Enter)";
  button.setAttribute("aria-label", "Run " + name);
  button.onclick = run;
  const container = document.createElement("div");
  container.className = "editor";
  const input = document.createElement("textarea");
  input.setAttribute("aria-label", name);
  input.setAttribute("autocorrect", "off");
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.rows = 1;
  container.append(input);
  const result = document.createElement("output");
  result.className = "result";
  result.setAttribute("aria-live", "off");
  box.append(button, container, result);
  score.append(box);
  input.value = text;
  rows[index] = { input, result, box, repaint: editor(input) };
  const size = () => resizeInput(input);
  input.addEventListener("input", size);
  // Folding a phrase changes neither its scope nor its execution order.
  const label = () => input.value.match(/^#c "([^"\n]+)"/)?.[1];
  if (definition) {
    const fold = document.createElement("button");
    fold.className = "fold";
    fold.textContent = label() || "Code";
    const expand = (open: boolean) => {
      box.classList.toggle("expanded", open);
      container.hidden = !open;
      fold.setAttribute("aria-expanded", String(open));
      if (open) size();
    };
    fold.onclick = () => expand(!!container.hidden);
    input.addEventListener("input", () => { fold.textContent = label() || "Code"; });
    container.before(fold);
    expand(!label());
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
  score.replaceChildren();
  rows.length = 0;
}

export function highlight(position: number) {
  step = position;
  for (const strip of score.querySelectorAll(".strip:not(.preview)")) {
    strip.querySelector(".current")?.classList.remove("current");
    if (step >= 0) strip.children[step]?.classList.add("current");
  }
}

function patternStrip({ voice, live, title, label, cells }: Pattern) {
  const strip = document.createElement("span");
  strip.className = "strip " + voice;
  strip.dataset.voice = voice;
  strip.classList.toggle("preview", !live);
  strip.setAttribute("role", "img");
  strip.setAttribute("aria-label", label);
  strip.title = title;
  for (const [i, [glyph, style]] of cells.entries()) {
    const tick = document.createElement("i");
    tick.textContent = glyph;
    tick.className = style;
    if (live && i === step) tick.classList.add("current");
    strip.append(tick);
  }
  return strip;
}

type Cursor = (point: {
  x: number; y: number; width: number; height: number; duration: number; bands: number;
}) => [time: string, row: number];

// Reuse a rendered note across bars when only the rhythm changes.
const spectra = new Map<string, Promise<ImageData>>();
function drawPatch(plot: Plot, master: Master, cursor: Cursor) {
  const panel = document.createElement("span");
  panel.className = "signal " + plot.voice;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", plot.viewBox);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "shape " + plot.voice);
  svg.setAttribute("role", "img");
  const title = document.createElementNS(ns, "title");
  title.textContent = plot.title;
  svg.append(title);
  for (const points of plot.lines) {
    const line = document.createElementNS(ns, "polyline");
    line.setAttribute("points", points);
    svg.append(line);
  }
  const canvas = document.createElement("canvas");
  canvas.className = "spectrum";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", plot.title + " · spectrogram, frequency increases upward");
  canvas.onpointermove = event => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const { bands } = plot.spectrum;
    const [time, row] = cursor({
      x: event.clientX - left, y: event.clientY - top, width, height,
      duration: plot.duration, bands: bands.length,
    });
    panel.dataset.cursor = time + bands[row].label;
  };
  canvas.onpointerleave = () => { delete panel.dataset.cursor; };
  panel.append(svg, canvas);
  const key = JSON.stringify([plot.voice, plot.patch, plot.duration, plot.spectrum, plot.scan, master]);
  queueMicrotask(async () => {
    if (!panel.isConnected) return;
    if (!spectra.has(key)) {
      if (spectra.size >= 24) spectra.delete(spectra.keys().next().value!);
      const color = getComputedStyle(panel).getPropertyValue("--voice").trim() || "#eee";
      spectra.set(key, spectrogram(plot, master, color));
    }
    try {
      const image = await spectra.get(key)!;
      if (!panel.isConnected) return;
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d")!.putImageData(image, 0, 0);
    } catch {
      spectra.delete(key);
      canvas.replaceWith("Spectrogram unavailable");
    }
  });
  return panel;
}

export function display(index: number, data: Result, master: Master, cursor: Cursor) {
  const el = rows[index].result;
  el.replaceChildren();
  el.classList.remove("error");
  if (data.text) el.append(data.text);
  for (const pattern of data.patterns) el.append(patternStrip(pattern));
  if (data.plot?.lines.length) el.append(drawPatch(data.plot, master, cursor));
}

export function displayError(index: number, message: string) {
  const row = rows[index];
  if (!row) return;
  row.result.classList.add("error");
  row.result.textContent = message;
  row.box.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
}

export async function source(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw Error("Could not load " + path);
  return response.text();
}

// Load browser and VM files only when their read-only views are opened.
for (const block of document.querySelectorAll<HTMLDetailsElement>(".sources div details")) {
  const code = block.querySelector("pre")!;
  block.ontoggle = async () => {
    if (!block.open || code.textContent) return;
    code.textContent = "loading…";
    try {
      code.textContent = await source(block.querySelector("a")!.pathname);
    } catch {
      code.textContent = "Could not load this source. Open the file with ↗.";
    }
  };
}
