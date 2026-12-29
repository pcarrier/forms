import createVM from "../wat/runtime.js";
import { createController } from "./evaluate";
import { editor, updateVocabulary } from "./beats/editor";
import { source } from "./sources";
import StudioWorker from "./studio-worker.ts?worker";
import type { Job } from "./studio-run";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const canvas = get<HTMLCanvasElement>("image"), time = get<HTMLInputElement>("time"), play = get("play");
const gpu = get<HTMLInputElement>("gpu");
const seed = get<HTMLInputElement>("seed"), next = get("next"), back = get("back");
const code = get<HTMLTextAreaElement>("code"), paint = editor(code);
const status = get("status"), error = get("error"), share = get("share"), save = get("save");
const output = get("output");

// A Form link can only select a seed in this draft. Keep all other text literal.
function showText(text: string) {
  const params = new URLSearchParams(run<string[][]>("share"));
  const here = "#" + params;
  const choices = document.createElement("nav");
  // Back should restore this exact scene even after an edit or a seed change.
  choices.onclick = () => history.replaceState(null, "", here);
  const body = text.replace(/\n→ (\d{1,10}) (.+)/g, (line, value, caption) => {
    if (Number(value) > 0xffffffff) return line;
    const a = document.createElement("a");
    params.set("seed", value);
    a.href = "#" + params;
    a.textContent = caption;
    choices.append("\n", a);
    return "";
  });
  output.replaceChildren(body, choices);
}

function problem(message: string) {
  status.textContent = "Check code";
  error.textContent = message;
  share.disabled = save.disabled = true;
  if (next) next.disabled = true;
}

const links = document.querySelectorAll<HTMLAnchorElement>('.sources a[href$=".stor"]');
const [vm, entries] = await Promise.all([createVM(), Promise.all([...links].map(async link => {
  const name = link.pathname.split("/").pop()!.slice(0, -5);
  return [name, (await source(link.pathname)).trim()] as const;
}))]).catch(e => { problem(e.message); throw e; });
const { studio, examples, stork, pack, ...files } = Object.fromEntries(entries);
const compiler = [stork, files.library, pack].join("\n");
const run = createController(vm, stork, examples + "\n" + studio);
const [words, menu] = run<[string[], [string, string[]][]]>("init", files);
const choices = new Map(menu);
updateVocabulary(words);

// Only one frame can be outstanding. Superseding a slow edit also stops its VM.
let worker: Worker | undefined, busy = false, timeout = 0;
function cancel() {
  clearTimeout(timeout);
  if (busy) {
    worker?.terminate();
    worker = undefined;
    busy = false;
  }
}
function submit(job: Job, done: (result: string | Uint8ClampedArray<ArrayBuffer>, width: number) => void) {
  worker ??= new StudioWorker();
  busy = true;
  function failed(message: string) {
    cancel();
    pause();
    problem(message);
  }
  timeout = window.setTimeout(() => failed("The program took too long."), 8000);
  worker.onerror = () => failed("The VM stopped. Edit or reset to retry.");
  worker.onmessage = ({ data }) => {
    if (data.error) return failed(data.error);
    clearTimeout(timeout);
    busy = false;
    if (canvas && job.width !== 64) {
      const ops = data.ops as [number, number][] | undefined;
      get("engine").textContent = ops ? "WebGL 2 · " + ops.length + " ops" : "WebAssembly";
      get("ops").textContent = ops ? format(ops) :
        "This frame ran in WebAssembly.";
    }
    done(data.result, data.width);
  };
  worker.postMessage({ ...job, program: stork + "\n" + job.program });
}

function format(ops: [number, number][]) {
  const words = [], ends: number[] = [];
  for (const [i, [op, value]] of ops.entries()) {
    if (op === -11) {
      ends.push(i + value);
      words.push("[");
    } else if (op === -3) words.push(value ? "#t" : "#f");
    else words.push(op === -48 ? String(value) : "%" + op);
    while (ends[ends.length - 1] === i) {
      words.push("]");
      ends.pop();
    }
  }
  return words.join(" ");
}

function draw(target: HTMLCanvasElement, bytes: Uint8ClampedArray<ArrayBuffer>, width: number) {
  target.width = width;
  target.height = width * 3 / 4;
  target.getContext("2d", { willReadFrequently: true })!.putImageData(new ImageData(bytes, width), 0, 0);
}

let preset = "", program = "", playing = false, epoch = 0, animation = 0;
function pause() {
  cancelAnimationFrame(animation);
  playing = false;
  if (play) play.textContent = "▶ Play";
}
function frame() {
  render(Math.floor((performance.now() - epoch) * 6284 / 12000) % 6284);
}
function render(value: number, after?: () => void) {
  const width = canvas ? playing ? 160 : 640 : 0;
  const shader = gpu?.checked ? { code: code.value, compiler } : undefined;
  submit({ program, width, time: value, gpu: shader }, (result, renderedWidth) => {
    if (typeof result === "string") {
      if (result.length > 65536) return problem("Keep the result under 65,536 characters.");
      if (seed && result.includes("→ ")) showText(result);
      else output.textContent = result;
      if (back) {
        const [comparison, bytes] = run<[string, string]>("compare", { output: result });
        get("comparison").textContent = comparison;
        get("bytes").textContent = bytes;
        showChange(code.value, result);
      }
      next.disabled = false;
    } else {
      draw(canvas, result, renderedWidth);
      time.value = String(value);
      get("clock").textContent = "t " + (value / 1000).toFixed(2);
      inspect();
      play.disabled = false;
      if (playing) animation = requestAnimationFrame(frame);
    }
    status.textContent = "Live";
    share.disabled = save.disabled = false;
    after?.();
  });
}

function showChange(before: string, after: string) {
  let left = 0, right = 0;
  while (left < before.length && before[left] === after[left]) left++;
  while (right < Math.min(before.length, after.length) - left &&
    before[before.length - right - 1] === after[after.length - right - 1]) right++;
  const mark = document.createElement("mark");
  mark.textContent = after.slice(left, after.length - right);
  output.replaceChildren(after.slice(0, left), mark, after.slice(after.length - right));
  get("change").textContent = before === after ? "Every byte matches the program." :
    "First difference at character " + (left + 1);
}

function show(event: string, data = {}) {
  cancel();
  pause();
  const [key, draft, value, previous, source] = run<[string, string, number, number, string]>(event, data);
  preset = key;
  program = source;
  const [, hint, title, symbol] = choices.get(key)!;
  for (const button of get("examples").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === key));
  }
  document.body.dataset.preset = key;
  if (event !== "edit") {
    code.value = draft;
    code.scrollTop = code.scrollLeft = 0;
    paint();
  }
  get("hint").textContent = hint;
  if (seed) {
    if (event !== "parameter") seed.value = String(value);
    get("issue").textContent = "№ " + value;
    get("masthead").textContent = title;
    get("ornament").textContent = symbol;
  }
  if (back) {
    back.disabled = !previous;
    get("generation").textContent = "Generation " + value;
  }
  if (time) {
    time.value = String(value);
    play.disabled = true;
  }
  status.textContent = "Running…";
  error.textContent = "";
  share.disabled = save.disabled = true;
  if (next) next.disabled = true;
  if (!draft.trim()) return problem("Enter a Form program.");
  if (!program) return problem("Use up to 8 KiB of Form code.");
  if (event === "edit" || (time && event === "parameter")) {
    timeout = window.setTimeout(() => render(value), event === "edit" ? 120 : 40);
  } else render(value);
}

let px = 0.5, py = 0.5;
function inspect() {
  const x = Math.floor(px * canvas.width), y = Math.floor(py * canvas.height);
  const bytes = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
  const hex = "#" + [...bytes.slice(0, 3)].map(v => v.toString(16).padStart(2, "0")).join("");
  get("point").textContent = "x " + ((2 * x + 1 - canvas.width) / canvas.width).toFixed(3) +
    "   y " + ((2 * y + 1 - canvas.height) / canvas.width).toFixed(3);
  get("swatch").style.backgroundColor = get("color").textContent = hex;
}

async function copy(button: HTMLButtonElement, value: string) {
  const label = button.dataset.label ??= button.textContent!;
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = "Copied!";
    button.disabled = true;
    window.setTimeout(() => {
      button.textContent = label;
      button.disabled = status.textContent !== "Live";
    }, 1400);
  } catch {
    window.prompt(label, value);
  }
}

function navigate() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (gpu) gpu.checked = params.get("renderer") !== "wasm";
  const key = time ? "time" : seed ? "seed" : "generation";
  const n = Number(params.get(key));
  const value = params.has(key) && Number.isInteger(n) && n >= 0 && n <= (time ? 6283 : 0xffffffff) ? n : undefined;
  show("navigate", { preset: params.get("preset") ?? undefined, code: params.get("code") ?? undefined, value });
}

const buttons = document.createDocumentFragment();
for (const [key, [name, , symbol, ornament]] of menu) {
  const button = document.createElement("button");
  button.value = key;
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  if (canvas) {
    const preview = document.createElement("canvas");
    icon.append(preview);
    const sample = run<string>("sample", { key });
    await new Promise<void>(resolve => submit({ program: sample, width: 64 }, pixels => {
      if (typeof pixels !== "string") draw(preview, pixels, 64);
      resolve();
    }));
  } else icon.textContent = ornament || symbol;
  button.append(icon, name);
  button.onclick = () => show("choose", { key });
  buttons.append(button);
}
get("examples").append(buttons);
code.disabled = get("reset").disabled = false;
code.oninput = () => show("edit", { code: code.value });
get("reset").onclick = () => show("reset");
if (next) next.onclick = () => show("next", { output: output.textContent });
if (back) back.onclick = () => show("back");
if (seed) {
  seed.oninput = () => {
    if (seed.value && seed.validity.valid) show("parameter", { value: seed.valueAsNumber });
  };
  seed.onblur = () => {
    if (!seed.value || !seed.validity.valid) seed.value = get("issue").textContent!.slice(2);
  };
}
if (canvas) {
  canvas.onpointermove = event => {
    px = Math.min(0.99999, Math.max(0, event.offsetX / canvas.clientWidth));
    py = Math.min(0.99999, Math.max(0, event.offsetY / canvas.clientHeight));
    inspect();
  };
  play.onclick = () => {
    if (playing) return show("parameter", { value: time.valueAsNumber });
    playing = true;
    epoch = performance.now() - time.valueAsNumber * 12000 / 6284;
    play.textContent = "Ⅱ Pause";
    animation = requestAnimationFrame(frame);
  };
  time.oninput = gpu.onchange = () => show("parameter", { value: time.valueAsNumber });
}
share.onclick = () => {
  if (time) run("parameter", { value: time.valueAsNumber });
  const url = new URL(location.href);
  const params = new URLSearchParams(run<string[][]>("share"));
  if (gpu && !gpu.checked) params.set("renderer", "wasm");
  url.hash = params.toString();
  void copy(share, url.href);
};
save.onclick = () => {
  if (!canvas) return void copy(save, output.textContent!);
  const download = () => {
    const link = document.createElement("a");
    link.download = preset + ".png";
    link.href = canvas.toDataURL();
    link.click();
  };
  if (!playing) return download();
  cancel();
  pause();
  play.disabled = save.disabled = true;
  render(time.valueAsNumber, download);
};
window.addEventListener("hashchange", navigate);
navigate();
