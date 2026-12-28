import type { Score, Result, Plot } from "./score";
import { editor } from "./editor";

const score = document.getElementById("score")!;
const definitions = document.getElementById("definitions")!;
export const rows: { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement }[] = [];
let step = -1;

export function addPhrase(text: string, run: () => void, definition: boolean) {
  const notebook = definition ? definitions : score;
  const name = (definition ? "Definition " : "Block ") + (notebook.childElementCount + 1);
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
  notebook.append(box);
  rows.push({ input, result, box });
  editor(input)(text);
  const size = () => resizeInput(input);
  input.addEventListener("input", size);
  // Folding a phrase changes neither its scope nor its execution order.
  const label = () => input.value.match(/^#c "([^"\n]+)"/)?.[1];
  if (definition && label()) {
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
  score.replaceChildren();
  definitions.replaceChildren();
  rows.length = 0;
}

export function highlight(position: number) {
  step = position;
  for (const strip of document.querySelectorAll(".strip:not(.preview)")) {
    strip.querySelector(".current")?.classList.remove("current");
    if (step >= 0) strip.children[step]?.classList.add("current");
  }
}

function patternStrip(voice: string, pattern: string, live: boolean) {
  const strip = document.createElement("span");
  strip.className = "strip " + voice;
  strip.dataset.voice = voice;
  strip.classList.toggle("preview", !live);
  strip.setAttribute("role", "img");
  strip.setAttribute("aria-label", voice + " " + pattern);
  strip.title = voice + " · " + pattern + (live ? "" : " · preview");
  for (const [i, value] of [...pattern].entries()) {
    const tick = document.createElement("i");
    if (value !== ".") {
      tick.className = value === "x" ? "on soft" : "on";
      tick.textContent = value;
    }
    if (live && i === step) tick.classList.add("current");
    strip.append(tick);
  }
  return strip;
}

function drawPatch(voice: string, plot: Plot) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 240 30");
  svg.setAttribute("class", "shape " + voice);
  svg.setAttribute("role", "img");
  const title = document.createElementNS(ns, "title");
  title.textContent = voice + " · " + plot.label;
  svg.append(title);
  for (const points of plot.lines) {
    const line = document.createElementNS(ns, "polyline");
    line.setAttribute("points", points);
    svg.append(line);
  }
  return svg;
}

export function display(index: number, data: Result, score: Score) {
  const el = rows[index].result;
  el.replaceChildren();
  el.classList.remove("error");
  if (data.text) el.append(data.text);
  for (const pattern of data.patterns) el.append(patternStrip(...pattern));
  const shape = score.shapes.get(data.patch ?? "");
  if (data.patch && shape?.lines.length) el.append(drawPatch(data.patch, shape));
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
