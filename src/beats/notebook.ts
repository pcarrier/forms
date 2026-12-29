import { spectrogram, type AudioCommands, type Master, type Tap } from "../synth";
import type { Result, Plot } from "./score";
import { editor } from "./editor";

const score = document.getElementById("score")!;
type Row = { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement; repaint: () => void; stamp?: string };
export const rows: Row[] = [];
let step = -1;

// Only the trusted workspace builds views. User text is appended as text nodes.
export type View = [tag: string, attrs: string[], ...children: (View | string)[]];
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

function mark(strip: Element, position: number) {
  strip.querySelector(".current")?.classList.remove("current");
  strip.children[position]?.classList.add("current");
}

export function highlight(position: number) {
  step = position;
  for (const strip of score.querySelectorAll(".strip:not(.preview)")) {
    mark(strip, step);
  }
}

export function notebook(call: <T>(word: string, data?: object) => T, audio: AudioCommands,
    onSlider: (key: string, value: number) => void) {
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

  function sliders(groups: [number, View[]][]) {
    const blocks = new Map(groups);
    rows.forEach(({ input }, index) => {
      const controls = input.nextElementSibling!;
      const views = blocks.get(index) ?? [];
      views.forEach((view, i) => {
        const label = element(view) as HTMLLabelElement;
        const key = label.dataset.key!;
        const [range, number] = label.querySelectorAll("input");
        const current = controls.children[i] as HTMLLabelElement | undefined;
        // A bar can arrive while a pointer is down or a number is half typed.
        if (current?.dataset.key === key) {
          if (current.matches(":focus-within, :active")) return;
          for (const field of current.querySelectorAll("input")) {
            for (const attr of ["min", "max", "step", "value"] as const) {
              if (field[attr] !== range[attr]) field[attr] = range[attr];
            }
          }
          current.lastElementChild!.textContent = label.lastElementChild!.textContent;
          return;
        }
        range.oninput = () => {
          number.value = range.value;
          onSlider(key, range.valueAsNumber);
        };
        number.oninput = () => {
          if (!number.value || !number.validity.valid) return;
          range.value = number.value;
          onSlider(key, range.valueAsNumber);
        };
        number.onblur = () => number.value = range.value;
        if (current) current.replaceWith(label);
        else controls.append(label);
      });
      while (controls.childElementCount > views.length) controls.lastElementChild!.remove();
    });
  }

  // The host keeps browser nodes and FFT buffers. STORM lays out each
  // meter, chooses the active label and returns the SVG for this instant.
  const rack = document.querySelector<HTMLElement>(".meters")!;
  const live = new Map<string, { analyser: AnalyserNode; samples: Uint8Array<ArrayBuffer> }>();
  const previews = new Map<string, { rate: number; samples: Uint8Array }>();
  let animation = 0;
  const wake = () => { if (!animation && !rack.hidden) animation = requestAnimationFrame(draw); };
  function draw() {
    animation = 0;
    for (const panel of rack.children) {
      const { id } = panel;
      const input = live.get(id);
      if (input) input.analyser.getByteFrequencyData(input.samples);
      const context = input?.analyser.context;
      const [caption, index, chart] = call<[string, number, View]>("meter-frame", {
        id, now: context?.currentTime ?? 0, rate: context?.sampleRate ?? previews.get(id)?.rate,
        samples: Array.from(input?.samples ?? previews.get(id)?.samples ?? []),
      });
      panel.querySelector("figcaption span")!.textContent = caption;
      panel.querySelector(".chart")!.replaceChildren(element(chart));
      mark(panel.lastElementChild!, index);
      if (input) wake();
    }
  }
  const tap: Tap = (id, node, options) => {
    if (!live.has(id)) {
      const analyser = new AnalyserNode(node.context, options);
      live.set(id, { analyser, samples: new Uint8Array(analyser.frequencyBinCount) });
    }
    node.connect(live.get(id)!.analyser);
    wake();
  };
  function meters(...panels: View[]) {
    rack.replaceChildren(...panels.map(panel => element(panel)));
    rack.hidden = !panels.length;
    if (rack.hidden) previews.clear();
    wake();
  }
  function stopMeters() { live.clear(); wake(); }

  const [limit, fallback, unavailable] = call<[number, string, string]>("preview-settings");
  const spectra = new Map<string, { image: Promise<ImageData>; peaks?: Uint8Array }>();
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
        const peaks = plot.meter ? new Uint8Array(plot.spectrum.size / 2) : undefined;
        spectra.set(key, { image: spectrogram(plot, master, color, audio, peaks), peaks });
      }
      try {
        const { image: pending, peaks } = spectra.get(key)!;
        const image = await pending;
        if (!panel.isConnected) return;
        if (plot.meter && peaks) {
          previews.set(plot.meter, { rate: plot.spectrum.rate, samples: peaks });
          wake();
        }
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
  return { addPhrase, display, sliders, meters, tap, stopMeters };
}

export function displayError(index: number, message: string) {
  const row = rows[index];
  if (!row) return;
  row.stamp = undefined;
  row.result.classList.add("error");
  row.result.textContent = message;
  row.box.querySelector<HTMLButtonElement>('.fold[aria-expanded="false"]')?.click();
}
