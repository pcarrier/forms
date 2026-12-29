import createVM from "../wat/runtime.js";
import { createController } from "./evaluate";
import { editor, setPrelude, updateVocabulary } from "./editor";
import { source } from "./sources";
import StudioWorker from "./studio-worker.ts?worker";
import { type Job, type Pixels, draw, pictureX, pictureY, shaderDownload } from "./studio-run";
import { viewer } from "./picture/viewer";
import type { Slider } from "./slider";
import { urlSync } from "./url";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const canvas = get<HTMLCanvasElement>("image"), time = get<HTMLInputElement>("time"), play = get("play");
const clock = get<HTMLInputElement>("clock");
const gpu = get<HTMLSelectElement>("gpu");
const seed = get<HTMLInputElement>("seed"), next = get("next"), back = get("back");
const code = get<HTMLTextAreaElement>("code"), paint = editor(code);
const status = get("status"), error = get("error"), save = get("save");
const output = get("output");
let inspected: string | undefined;

// A Form link can only select a seed in this draft. Keep all other text literal.
function showText(text: string) {
  const params = new URLSearchParams(run<string[][]>("share"));
  const choices = document.createElement("nav");
  // Commit a pending edit before the link creates a new history entry.
  choices.onclick = address.flush;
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
  if (canvas) {
    inspected = undefined;
    get("generated").hidden = get("ops").hidden = true;
    get("engine").textContent = "";
    shaderDownload(get<HTMLAnchorElement>("wasm"));
  }
  status.textContent = "Check code";
  error.textContent = message;
  save.disabled = true;
  if (next) next.disabled = true;
}

const links = document.querySelectorAll<HTMLAnchorElement>('.sources a[href$=".stor"]');
const [vm, entries] = await Promise.all([createVM(), Promise.all([...links].map(async link => {
  const name = link.pathname.split("/").pop()!.slice(0, -5);
  return [name, (await source(link.pathname)).trim()] as const;
}))]).catch(e => { problem(e.message); throw e; });
const { studio, examples, stork, pack, sliders, controls, viewer: display, ...files } = Object.fromEntries(entries);
const library = files.library;
const compiler = [stork, library, pack].join("\n");
const setup = [compiler, sliders, controls].join("\n");
const run = createController(vm, stork, [examples, display, studio].join("\n"));
const [words, menu] = run<[string[], [string, string[]][]]>("init", files);
const choices = new Map(menu);
setPrelude(stork, files.library ?? "");
updateVocabulary(words);
const picture = canvas && viewer(run, menu, key => show("choose", { key }), adjust, refresh);
let rebuild = false, dirty = false, changed = false;
const address = urlSync(() => {
  // Keep unfinished edits shareable, within the workspace's 8 KiB limit.
  if (!program && code.value) return;
  // Capture the playhead on a user change, never on an animation frame.
  if (playing) run("parameter", { value: time.valueAsNumber });
  const params = new URLSearchParams(run<string[][]>("share"));
  if (gpu && gpu.selectedIndex > 0) params.set("renderer", gpu.value);
  picture?.save(params);
  return params;
});
function updateAddress() {
  changed = true;
  address.update();
}

// Only one frame can be outstanding. Superseding a slow edit also stops its VM.
let worker: Worker | undefined, busy = false, timeout = 0;
function cancel() {
  dirty = false;
  clearTimeout(timeout);
  if (busy) {
    worker?.terminate();
    worker = undefined;
    busy = false;
  }
}
function submit(job: Job, done: (result: string | Pixels, width: number) => void) {
  worker ??= new StudioWorker();
  busy = true;
  function failed(message: string) {
    cancel();
    pause();
    problem(message);
  }
  const watch = () => window.setTimeout(() => failed("The program took too long."), (job.width ?? 0) > 640 ? 30000 : 8000);
  timeout = watch();
  worker.onerror = () => failed("The VM stopped. Edit or reset to retry.");
  worker.onmessage = ({ data }) => {
    if (data.error) return failed(data.error);
    clearTimeout(timeout);
    if (data.progress) {
      if (dirty) {
        cancel();
        return refresh();
      }
      timeout = watch();
      return;
    }
    busy = false;
    if (dirty) {
      draw(canvas, data.result, data.width);
      return refresh();
    }
    if (canvas) {
      if (rebuild) {
        const rows = data.controls as Slider[];
        const vocabulary = run<string[]>("accept", rows);
        picture.controls(rows);
        if (updateVocabulary(vocabulary)) paint();
        rebuild = false;
        // Accepting an edit can discard an override for a redefined slider.
        if (changed) address.update();
      }
      const { ops } = data;
      const stream = ops ? (data.wgsl ? "wgsl" : "glsl") + program : "wasm" + program;
      if (inspected !== stream) {
        inspected = stream;
        const engine = data.wgsl ? "WebGPU" : "WebGL 2";
        get("engine").textContent = ops ? engine + " · " + ops.length + " ops" : "Compiled WebAssembly";
        get("language").textContent = data.wgsl ? "WGSL" : "GLSL";
        get("ops").hidden = !ops;
        get("ops").textContent = ops ? run<string>("instructions", ops) : "";
        shaderDownload(get<HTMLAnchorElement>("wasm"), data.wasm);
        get("glsl").textContent = data.source ?? "";
        get("generated").hidden = !ops;
      }
    }
    if (data.words && updateVocabulary(data.words)) paint();
    done(data.result, data.width);
  };
  worker.postMessage(job);
}

let preset = "", program = "", playing = false, animation = 0;
function adjust(event: string, data?: object) {
  program = run<string>(event, data);
  if (event !== "adjust") rebuild = true;
  updateAddress();
  refresh();
}
function refresh() {
  if (!program || status.textContent === "Check code") return;
  if (playing) picture.synchronize(time.valueAsNumber);
  dirty = busy;
  save.disabled = true;
  if (busy) return;
  cancelAnimationFrame(animation);
  clearTimeout(timeout);
  render(time.valueAsNumber);
}
function pause() {
  cancelAnimationFrame(animation);
  playing = false;
  if (play) play.textContent = "▶ Play";
}
function frame(now: number) {
  render(run<number>("frame-time", { now }));
}
function setTime(value: number) {
  // Change the visible interval before assigning the frame. Range inputs
  // silently clamp values outside their bounds.
  if (!time.min || value < +time.min || value > +time.max) {
    const [min, max] = run<[number, number]>("scrub-window", { time: value });
    time.min = String(min);
    time.max = String(max);
  }
  time.valueAsNumber = value;
  if (document.activeElement !== clock) clock.value = (value / 1000).toFixed(3);
}
function render(value: number, after?: () => void) {
  const job: Job = picture ? { program, ...picture.size(), time: value,
    picture: { setup, library, compiler, renderer: gpu.value } }
    : { program: stork + "\n" + program };
  submit(job, (result, renderedWidth) => {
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
      setTime(value);
      // Only sample a pixel while paused or in response to pointer movement.
      if (!playing) inspect();
      play.disabled = false;
      if (playing) animation = requestAnimationFrame(frame);
    }
    status.textContent = "Live";
    save.disabled = false;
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
  if (playing && (event === "edit" || event === "choose")) run("parameter", { value: time.valueAsNumber });
  const resume = playing && event === "choose";
  pause();
  playing = resume;
  const [key, draft, value, previous, source] = run<[string, string, number, number, string]>(event, data);
  preset = key;
  program = source;
  const [, hint, title, symbol] = choices.get(key)!;
  for (const button of get("examples").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === key));
  }
  document.body.dataset.preset = key;
  if (event !== "edit") {
    if (event !== "parameter") updateVocabulary(words);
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
    if (event !== "parameter") {
      rebuild = true;
      picture.select(key);
    }
    setTime(value);
    if (playing) {
      picture.synchronize(value);
      play.textContent = "Ⅱ Pause";
    }
    play.disabled = true;
  }
  status.textContent = "Running…";
  error.textContent = "";
  save.disabled = true;
  if (next) next.disabled = true;
  if (event !== "navigate") updateAddress();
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
  get("point").textContent = "x " + pictureX(x, canvas.width, canvas.height).toFixed(3) +
    "   y " + pictureY(y, canvas.height).toFixed(3);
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
  address.cancel();
  changed = false;
  const params = new URLSearchParams(location.hash.slice(1));
  if (gpu) {
    gpu.value = params.get("renderer") ?? "";
    if (!gpu.value) gpu.selectedIndex = 0;
  }
  const key = time ? "time" : seed ? "seed" : "generation";
  const n = Number(params.get(key));
  const value = params.has(key) && Number.isSafeInteger(n) && (time || (n >= 0 && n <= 0xffffffff)) ? n : undefined;
  picture?.load(params);
  const values = picture ? Object.fromEntries([...params].filter(([k, v]) => k.startsWith("v.") && Number.isFinite(+v))
    .map(([k, v]) => [k.slice(2), Number(v)])) : undefined;
  show("navigate", { preset: params.get("preset") ?? undefined, code: params.get("code") ?? undefined, value, values });
}

const buttons = document.createDocumentFragment();
const previews: HTMLCanvasElement[] = [];
for (const [key, [name, , symbol, ornament]] of menu) {
  const button = document.createElement("button");
  button.value = key;
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  if (canvas) {
    const preview = document.createElement("canvas");
    icon.append(preview);
    preview.width = 64;
    preview.height = 48;
    previews.push(preview);
  } else icon.textContent = ornament || symbol;
  button.append(icon, name);
  button.onclick = () => show("choose", { key });
  buttons.append(button);
}
get("examples").append(buttons);
if (picture) {
  // Render thumbnails independently so the selected shader is usable immediately.
  const gallery = new StudioWorker();
  const keys = [...choices.keys()];
  function sample() {
    gallery.postMessage({ program: run("sample", { key: keys.shift() }), width: 64, height: 48,
      picture: { setup, library } });
  }
  gallery.onmessage = ({ data }) => {
    const preview = previews.shift()!;
    if (data.result) draw(preview, data.result, 64);
    if (previews.length) sample();
    else gallery.terminate();
  };
  sample();
}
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
    if (get("viewer").classList.contains("expanded")) return;
    px = Math.min(0.99999, Math.max(0, event.offsetX / canvas.clientWidth));
    py = Math.min(0.99999, Math.max(0, event.offsetY / canvas.clientHeight));
    inspect();
  };
  play.onclick = () => {
    if (playing) return show("parameter", { value: time.valueAsNumber });
    playing = true;
    play.textContent = "Ⅱ Pause";
    refresh();
  };
  time.oninput = () => show("parameter", { value: time.valueAsNumber });
  clock.onfocus = () => {
    if (playing) show("parameter", { value: time.valueAsNumber });
  };
  clock.oninput = () => {
    const value = Math.round(clock.valueAsNumber * 1000);
    if (Number.isSafeInteger(value)) show("parameter", { value });
  };
  clock.onchange = () => clock.value = (time.valueAsNumber / 1000).toFixed(3);
  gpu.onchange = refresh;
  for (const id of ["gpu", "speed", "resolution", "aspect"]) {
    get(id).addEventListener("change", updateAddress);
  }
}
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
  run("parameter", { value: time.valueAsNumber });
  updateAddress();
  play.disabled = save.disabled = true;
  render(time.valueAsNumber, download);
};
window.addEventListener("hashchange", navigate);
navigate();
