import { spectrogram, type AudioCommands, type Master } from "../synth";
import type { Result, Plot } from "./score";
import { editor } from "./editor";

const score = document.getElementById("score")!;
type Row = { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement; repaint: () => void; stamp?: string };
export const rows: Row[] = [];
let step = -1;

// Only the trusted workspace builds views. User text is appended as text nodes.
type View = [tag: string, attrs: string[], ...children: (View | string)[]];
function element([tag, attrs, ...children]: View, svg = false): Element {
  svg ||= tag === "svg";
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (let i = 0; i < attrs.length; i += 2) el.setAttribute(attrs[i], attrs[i + 1]);
  for (const child of children) el.append(typeof child === "string" ? child : element(child, svg));
  return el;
}

function resize(input: HTMLTextAreaElement) {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
}
const resizeAll = () => rows.forEach(({ input }) => { if (input.offsetWidth) resize(input); });
window.addEventListener("resize", resizeAll);
document.fonts.ready.then(resizeAll);

export function clearNotebook() {
  score.replaceChildren();
  rows.length = 0;
}

export function highlight(position: number) {
  step = position;
  for (const strip of score.querySelectorAll(".strip:not(.preview)")) {
    strip.querySelector(".current")?.classList.remove("current");
    strip.children[step]?.classList.add("current");
  }
}

export function notebook(call: <T>(word: string, data?: object) => T, audio: AudioCommands) {
  const view = (word: string, fields: object) => element(call<View>(word, fields)) as HTMLElement;
  const firstLine = (s: string) => s.split(/\r?\n/, 1)[0];

  function addPhrase(index: number, name: string, text: string, run: () => void, definition: boolean) {
    const box = view("block-view", { name, definition, firstLine: firstLine(text) });
    const input = box.querySelector("textarea")!;
    const container = input.parentElement!;
    const fold = box.querySelector<HTMLButtonElement>(".fold");
    box.querySelector<HTMLButtonElement>(".eval")!.onclick = run;
    input.value = text;
    score.append(box);

    // Keep native selection and undo while folding. Highlight hidden code on demand.
    let paint: (() => void) | undefined;
    function repaint() {
      if (container.hidden) return;
      if (paint) paint();
      else paint = editor(input);
    }
    rows[index] = { input, result: box.querySelector("output")!, box, repaint };
    const show = () => { repaint(); resize(input); };
    if (fold) fold.onclick = () => {
      const open = !!container.hidden;
      box.classList.toggle("expanded", open);
      container.hidden = !open;
      fold.setAttribute("aria-expanded", String(open));
      fold.textContent = call("fold-text", { open, firstLine: firstLine(input.value) });
      if (open) show();
    };
    input.addEventListener("input", () => resize(input));
    if (!container.hidden) show();
    return input;
  }

  const [limit, fallback, unavailable] = call<[number, string, string]>("preview-settings");
  const spectra = new Map<string, Promise<ImageData>>();
  function signal(plot: Plot, master: Master, key: string) {
    const { voice, title, viewBox, lines } = plot;
    const panel = view("signal-view", { voice, title, viewBox, lines });
    const canvas = panel.querySelector("canvas")!;
    canvas.onpointermove = event => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const { bands } = plot.spectrum;
      const [time, row] = call<[string, number]>("spectrogram-cursor", {
        x: event.clientX - left, y: event.clientY - top, width, height,
        duration: plot.duration, bands: bands.length,
      });
      panel.dataset.cursor = time + bands[row].label;
    };
    canvas.onpointerleave = () => { delete panel.dataset.cursor; };
    queueMicrotask(async () => {
      if (!panel.isConnected) return;
      if (!spectra.has(key)) {
        if (spectra.size >= limit) spectra.delete(spectra.keys().next().value!);
        const color = getComputedStyle(panel).getPropertyValue("--voice").trim() || fallback;
        spectra.set(key, spectrogram(plot, master, color, audio));
      }
      try {
        const image = await spectra.get(key)!;
        if (!panel.isConnected) return;
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d")!.putImageData(image, 0, 0);
      } catch {
        spectra.delete(key);
        canvas.replaceWith(unavailable);
      }
    });
    return panel;
  }

  function display(index: number, data: Result, master: Master) {
    const row = rows[index];
    const stamp = JSON.stringify([data, data.plot && master]);
    if (row.stamp === stamp) return;
    row.stamp = stamp;
    const { text, patterns, plot } = data;
    row.result.classList.remove("error");
    row.result.replaceChildren(...(text ? [text] : []), ...patterns.map(p => view("strip-view", { ...p, step })));
    if (plot?.lines.length) row.result.append(signal(plot, master, stamp));
  }
  return { addPhrase, display };
}

export function displayError(index: number, message: string) {
  const row = rows[index];
  if (!row) return;
  row.stamp = undefined;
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
