import { spectrogram, type AudioCommands, type Master, type Tap } from "../synth";
import { pulse, tickKey } from "./pulse";
import type { Frame, Result, Pattern, Plot } from "./score";
import { destroyEditor, editor, jumpToBlock } from "../editor";

const program = document.querySelector(".beats main > section")!;
type Row = { input: HTMLTextAreaElement; result: HTMLOutputElement; box: HTMLElement; repaint: () => void;
  stamp?: string; spectrum?: string; patterns?: Pattern[]; soundLink?: Result["soundLink"]; waiting?: boolean };
export const rows: Row[] = [];
export const guide = new Map<string, { signature: string; show(): void }>();
let step = -1, bar = 0;
export function setBar(position: number) { bar = position; }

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

// Slots stay with their editor, including its selection and undo history.
function dropRow(index: number) {
  const { input, box } = rows[index];
  destroyEditor(input);
  box.remove();
  delete rows[index];
}

export function clearNotebook() {
  rows.forEach((_, index) => dropRow(index));
  rows.length = 0;
}

// Definitions execute before the score, although the score is shown first.
function* executionOrder() {
  for (const group of ["bootstrap", "library", "score"]) {
    yield* document.getElementById(group)!.querySelectorAll("textarea");
  }
}

function mark(strip: Element, position: number) {
  strip.querySelector(".current")?.classList.remove("current");
  strip.children[position]?.classList.add("current");
}

function highlightCode({ input, patterns, box, waiting }: Row) {
  if (!input.parentElement!.hidden && patterns?.length) {
    return pulse(input, patterns, bar, box.classList.contains("dirty") || waiting ? -1 : step);
  }
}

export function highlight(position: number) {
  step = tickKey(position);
  const fractions = new Set<number>();
  rows.forEach(row => {
    const times = highlightCode(row);
    if (times && Number.isInteger(step)) {
      for (const time of times) if (time > step && time < step + 1) fractions.add(time);
    }
  });
  for (const strip of program.querySelectorAll(".strip:not(.preview, .upcoming .strip)")) {
    if (Number.isInteger(step)) mark(strip, step);
    for (const hit of strip.querySelectorAll<HTMLElement>(".onset")) {
      const start = tickKey(+hit.dataset.step!), end = tickKey(+hit.dataset.end!);
      hit.classList.toggle("sounding", start <= step && step < end);
      // A release between grid ticks needs its own cursor update,
      // including when the source block is folded.
      if (Number.isInteger(step)) {
        if (start > step && start < step + 1) fractions.add(start);
        if (end > step && end < step + 1) fractions.add(end);
      }
    }
  }
  return fractions;
}

export function notebook(call: <T>(word: string, data?: object) => T, audio: AudioCommands,
    onSlider: (key: string, value: number) => void,
    audition: (plan: Master, patch: Plot["patch"], ended: () => void) => (() => void) | undefined) {
  const view = (word: string, fields: object) => element(call<View>(word, fields)) as HTMLElement;
  const firstLine = (s: string) => s.split(/\r?\n/, 1)[0];

  function addPhrase(index: number, text: string, block: View, run: () => void, parent: HTMLElement, before: HTMLElement | null) {
    const box = element(block) as HTMLElement;
    const input = box.querySelector("textarea")!;
    const container = input.parentElement!;
    const fold = box.querySelector<HTMLButtonElement>(".fold")!;
    box.querySelector<HTMLButtonElement>(".eval")!.onclick = run;
    fold.textContent = firstLine(text);
    input.value = text;
    parent.insertBefore(box, before);

    // Keep native selection and undo while folding. Highlight hidden code on demand.
    let paint: (() => void) | undefined;
    function repaint() {
      if (container.hidden) return;
      if (paint) paint();
      else paint = editor(input, executionOrder, undefined, guide);
    }
    const result = box.querySelector("output")!;
    rows[index] = { input, result, box, repaint };
    result.addEventListener("click", event => {
      const link = (event.target as Element).closest<HTMLElement>("button[data-writer]");
      if (!link) return;
      const target = rows[Number(link.dataset.writer)];
      if (target) jumpToBlock(target.input, input);
    });
    const show = () => { repaint(); resize(input); highlightCode(rows[index]); };
    fold.onclick = () => {
      const open = !!container.hidden;
      box.classList.toggle("expanded", open);
      container.hidden = !open;
      fold.setAttribute("aria-expanded", String(open));
      fold.textContent = call("fold-text", { open, firstLine: firstLine(input.value) });
      if (open) show();
    };
    input.addEventListener("input", () => resize(input));
    return { box, input, fold };
  }

  function sliders(groups: [number, View[]][]) {
    const blocks = new Map(groups);
    rows.forEach(({ input }, index) => {
      const controls = input.parentElement!.nextElementSibling!;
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
      const plot = panel.querySelector(".chart")!;
      const fresh = !plot.firstElementChild;
      plot.replaceChildren(element(chart));
      if (fresh) layout.observe(plot);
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
  // The plot fills the panel. Undo its nonuniform scaling on SVG labels.
  const layout = new ResizeObserver(entries => {
    for (const { target, contentRect: { width, height } } of entries) {
      const box = target.querySelector("svg")?.viewBox.baseVal;
      if (box && width && height) {
        (target as HTMLElement).style.setProperty("--axis-scale", String((height / box.height) / (width / box.width)));
      }
    }
  });
  function meters(...panels: View[]) {
    layout.disconnect();
    rack.replaceChildren(...panels.map(panel => element(panel)));
    rack.hidden = !panels.length;
    if (rack.hidden) previews.clear();
    wake();
  }
  function stopMeters() { live.clear(); wake(); }

  const [limit, fallback, unavailable] = call<[number, string, string]>("preview-settings");
  const spectra = new Map<string, { image: Promise<ImageData>; peaks: Map<string, Uint8Array> }>();
  let listening: { index: number; upcoming: boolean; button: HTMLButtonElement; stop: () => void } | undefined;
  function signal(index: number, plot: Plot, master: Master, key: string, upcoming: boolean) {
    const { voice, title, viewBox, lines, duration, scan } = plot;
    const panel = view("signal-view", { voice, title, viewBox, lines, duration,
      reference: plot.reference, offset: scan.offset, captured: scan.duration });
    const button = panel.querySelector("button")!;
    // Keep the stop control when a new bar redraws the plot under it.
    if (listening?.index === index && (listening.upcoming === upcoming || (advancing && !upcoming))) {
      listening = { ...listening, button, upcoming };
      button.setAttribute("aria-pressed", "true");
    }
    panel.onclick = () => {
      if (listening?.button === button) return listening.stop();
      const stop = audition(master, plot.patch, () => {
        listening?.button.setAttribute("aria-pressed", "false");
        listening = undefined;
      });
      if (stop) {
        listening = { index, upcoming, button, stop };
        button.setAttribute("aria-pressed", "true");
      }
    };
    const canvas = panel.querySelector("canvas")!;
    canvas.onpointermove = event => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const { bands } = plot.spectrum;
      const [time, row] = call<[string, number]>("spectrogram-cursor", {
        x: event.clientX - left, y: event.clientY - top, width, height,
        offset: scan.offset, duration: scan.duration, bands: bands.length,
      });
      panel.dataset.cursor = time + bands[row].label;
    };
    canvas.onpointerleave = () => { delete panel.dataset.cursor; };
    queueMicrotask(async () => {
      if (!panel.isConnected) return;
      if (!spectra.has(key)) {
        if (spectra.size >= limit) spectra.delete(spectra.keys().next().value!);
        const color = getComputedStyle(panel).getPropertyValue("--voice").trim() || fallback;
        const peaks = new Map<string, Uint8Array>();
        spectra.set(key, { image: spectrogram(plot, master, color, audio, peaks), peaks });
      }
      try {
        const { image: pending, peaks } = spectra.get(key)!;
        const image = await pending;
        if (!panel.isConnected) return;
        if (!upcoming && peaks.size) {
          for (const [id, samples] of peaks) previews.set(id, { rate: plot.spectrum.rate, samples });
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

  function removePhrase(index: number) {
    dropRow(index);
    meters();
    sliders([]);
    rows.forEach(row => {
      row.stamp = row.spectrum = row.patterns = row.soundLink = undefined;
      row.result.replaceChildren();
      row.result.classList.remove("error");
      row.repaint();
    });
    resizeAll();
  }

  // Keep the lane in place while the worker computes the following bar.
  let advancing = false;
  function present(advance = false) {
    advancing = advance;
    rows.forEach(row => {
      row.waiting = false;
      row.result.querySelector(".upcoming")?.classList.add("reserved");
    });
  }

  function preview(frame?: Frame, label?: string, edits?: number[]) {
    const previous = program.querySelectorAll(".upcoming");
    if (!frame && !previous.length) return;
    const active = document.activeElement?.closest(".phrase") && document.activeElement;
    const top = active?.getBoundingClientRect().top;
    for (const panel of previous) panel.remove();
    if (frame && label) {
      rows.forEach((row, index) => {
        row.waiting = edits?.includes(index);
        if (row.waiting) highlightCode(row);
        const result = frame.results[index];
        if (!result || row.result.classList.contains("error")) return;
        // Include sound changes when a different block will own the next bar.
        if (edits || result.patterns.length || row.patterns?.length || result.soundLink || row.soundLink) {
          display(index, result, frame.score.master, label);
        }
      });
    }
    advancing = false;
    // Keep the block being edited still when the preview appears or clears.
    if (active && top !== undefined && top > 0 && top < innerHeight) {
      window.scrollBy(0, active.getBoundingClientRect().top - top);
    }
  }

  function display(index: number, data: Result, master: Master, upcoming?: string) {
    const row = rows[index];
    if (!row || !data) return;
    const { text, patterns, plot, soundLink } = data;
    const spectrum = plot?.lines.length ? JSON.stringify([plot, master]) : undefined;
    const stamp = JSON.stringify([text, patterns, soundLink]);
    const same = row.stamp === stamp && row.spectrum === spectrum;
    if (same && !(patterns.length && (upcoming || advancing))) return;
    const following = row.result.querySelector(".upcoming");
    let panel: HTMLElement = row.result;
    if (upcoming) {
      if (!text && !patterns.length && !plot && !soundLink && !row.result.childElementCount && !row.result.textContent) return;
      panel = view("upcoming-view", { label: upcoming });
      row.result.append(panel);
    } else {
      row.stamp = stamp;
      row.spectrum = spectrum;
      if (row.patterns?.length && !patterns.length) pulse(row.input, row.patterns, bar, -1);
      row.patterns = patterns;
      row.soundLink = soundLink;
      row.result.classList.remove("error");
      row.result.replaceChildren();
    }
    if (text && !(same && upcoming)) panel.append(text);
    for (const p of patterns) {
      // One link serves both bars when the same block wins both.
      const shared = upcoming && row.patterns?.some(prev => prev.voice === p.voice && prev.writer === p.writer);
      const strip = view("strip-view", { ...p, writer: shared ? undefined : p.writer, step: upcoming ? -1 : step });
      if (advancing) (strip.querySelector(".strip") ?? strip).classList.add("arriving");
      panel.append(strip);
    }
    if (soundLink && !(upcoming && row.soundLink?.writer === soundLink.writer && row.soundLink.voice === soundLink.voice)) {
      panel.append(view("sound-link", soundLink));
    }
    if (plot && spectrum && !(upcoming && row.spectrum === spectrum)) panel.append(signal(index, plot, master, spectrum, !!upcoming));
    if (!upcoming && following) panel.append(following);
    if (upcoming && !text && !patterns.length && !plot && !soundLink) panel.append("—");
    // Both columns share a caption row, one row per instrument, and a
    // final row for the spectrogram. Edits can reorder or add instruments.
    const tracks = new Map<string, number>();
    for (const strip of row.result.querySelectorAll<HTMLElement>(".strip")) {
      const voice = strip.dataset.voice!;
      if (!tracks.has(voice)) tracks.set(voice, tracks.size + 2);
      (strip.closest<HTMLElement>(".overridden") ?? strip).style.gridRow = String(tracks.get(voice));
    }
    row.result.style.setProperty("--voices", String(Math.max(1, tracks.size)));
    // Results can reclaim the right column after a removal or edit.
    if (!(upcoming && row.patterns?.length) && row.box.classList.contains("expanded") && row.input.offsetWidth) resize(row.input);
  }
  return { addPhrase, removePhrase, present, preview, display, sliders, meters, tap, stopMeters };
}

export function displayError(index: number, message: string) {
  const row = rows[index];
  if (!row) return;
  if (row.patterns) pulse(row.input, row.patterns, bar, -1);
  row.stamp = row.spectrum = row.patterns = row.soundLink = undefined;
  row.result.classList.add("error");
  row.result.textContent = message;
  const group = row.box.closest("details");
  if (group) group.open = true;
  if (row.box.classList.contains("expanded")) resize(row.input);
  else row.box.querySelector<HTMLButtonElement>(".fold")!.click();
}
