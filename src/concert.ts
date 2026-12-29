import createVM from "../wat/runtime.js";
import { createController } from "./evaluate";
import { editor, editorWords } from "./editor";
import { source } from "./sources";
import { slider, type Slider } from "./slider";
import { draw, shaderDownload, type Job } from "./studio-run";
import StudioWorker from "./studio-worker.ts?worker";
import { signalCount, signalNames, spectrumSize } from "./picture/signals";
import { watchPixels } from "./picture/viewer";
import type { Score } from "./beats/score";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const canvas = get<HTMLCanvasElement>("image"), screen = get("screen");
const gpu = get<HTMLSelectElement>("gpu"), resolution = get<HTMLSelectElement>("resolution");
const code = get<HTMLTextAreaElement>("code"), error = get("stage-error");
const stor = (path: string) => source("/sources/src/" + path + ".stor");
type Step = [number, number, number, number, Score["cues"][number]];

export async function concert(stork: string, sliders: string, updateAddress: () => void) {
  const [vm, examples, studio, stage, library, pack, controls] = await Promise.all([
    createVM(), stor("picture/examples"), stor("studio"), stor("concert/stage"),
    stor("picture/library"), stor("picture/pack"), stor("picture/controls"),
  ]);
  const run = createController(vm, stork, [examples, studio, stage].join("\n"));
  const compiler = [stork, library, pack].join("\n");
  const setup = [compiler, sliders, controls].join("\n");
  const files = await Promise.all([...document.querySelectorAll<HTMLAnchorElement>('.sources a[href*="/src/concert/"]')]
    .filter(a => !a.pathname.endsWith("/stage.stor")).map(async a =>
      [a.pathname.split("/").pop()!.slice(0, -5), (await source(a.pathname)).trim()] as const));
  const [words, menu] = run<[string[], [string, string][]]>("init", Object.fromEntries(files));
  const scope = editorWords(stork, library);
  for (const word of words) scope.set(word, "picture");
  for (const word of [...signalNames, "spectrum", "screen-x"]) scope.set(word, "music");
  const paint = editor(code, undefined, scope);
  for (const [key, title] of menu) {
    const button = document.createElement("button");
    button.value = key;
    button.textContent = title;
    button.onclick = () => show("choose", { key });
    get("shaders").append(button);
  }

  // Follow the audio device. A queued step may arrive several animation
  // frames early. Form checks each onset against the actual output time.
  let analyser: AnalyserNode | undefined;
  const bins = new Uint8Array(256);
  const history: Step[] = [];
  let epoch: number | undefined;
  function sample() {
    if (!analyser) return { signals: Array<number>(signalCount).fill(0), time: 0 };
    const context = analyser.context as AudioContext;
    const now = context.getOutputTimestamp?.().contextTime ?? context.currentTime;
    analyser.getByteFrequencyData(bins);
    const signals = run<number[]>("signals", { history, now, rate: context.sampleRate, bins: Array.from(bins) });
    for (let i = 0; i < spectrumSize; i++) signals.push(bins[i] / 255);
    return { signals, time: Math.max(0, now - (epoch ?? now)) * 1000 };
  }

  // One in-flight frame. Controls can change while compiling a pipeline.
  let worker: Worker | undefined, busy = false, animation = 0, timeout = 0;
  let program = "", revision = 0, rebuild = true, engine = "", inspected = "";
  let changed = false;
  function wake() {
    if (!animation && !busy && program) animation = requestAnimationFrame(render);
  }
  function failed(reason: string) {
    clearTimeout(timeout);
    worker?.terminate();
    worker = undefined;
    busy = false;
    program = inspected = engine = "";
    get("engine").textContent = "";
    get("generated").hidden = true;
    shaderDownload(get<HTMLAnchorElement>("wasm"));
    error.textContent = reason;
  }
  function render() {
    animation = 0;
    if (!program) return;
    const native = measure(), scale = +resolution.value;
    const width = Math.max(1, Math.round(native.width * scale));
    const height = Math.max(1, Math.round(native.height * scale));
    const request = revision;
    const job: Job = { program, ...sample(), width, height,
      picture: { library, setup, compiler, renderer: gpu.value } };
    worker ??= new StudioWorker();
    busy = true;
    const watch = () => window.setTimeout(() => failed("The shader took too long. Edit it or choose another."), 15000);
    timeout = watch();
    worker.onerror = () => failed("The shader stopped. Edit it or choose another.");
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      if (data.progress) {
        if (request === revision) {
          timeout = watch();
          return;
        }
        worker?.terminate();
        worker = undefined;
      }
      busy = false;
      if (request !== revision) {
        data.result?.close?.();
        return wake();
      }
      if (data.error) return failed(data.error);
      draw(canvas, data.result, data.width);
      const active = data.ops ? data.wgsl ? "WebGPU" : "WebGL 2" : "Compiled Wasm";
      if (rebuild || active !== engine || inspected !== program) {
        inspected = program;
        shaderDownload(get<HTMLAnchorElement>("wasm"), data.wasm);
        engine = active;
        get("generated").hidden = !data.ops;
        get("glsl").textContent = data.source ?? "";
      }
      if (rebuild) {
        rebuild = false;
        const rows: Slider[] = data.controls;
        run("accept", rows);
        if (changed) updateAddress();
        get("knobs").replaceChildren(...rows.map(row => slider(row, (name, value) => {
          program = run<string>("adjust", { [name]: value });
          refresh();
          updateAddress();
        })));
      }
      const label = engine + " · " + canvas.width + "×" + canvas.height;
      if (get("engine").textContent !== label) get("engine").textContent = label;
      if (analyser) wake();
    };
    worker.postMessage(job);
  }

  function refresh() {
    revision++;
    error.textContent = "";
    wake();
  }
  function show(event: string, data = {}) {
    const [key, draft, , , next] = run<[string, string, number, number, string]>(event, data);
    program = next;
    if (event !== "edit") {
      code.value = draft;
      code.scrollTop = code.scrollLeft = 0;
      paint();
    }
    for (const b of get("shaders").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.value === key));
    get("description").textContent = draft.match(/^#c "[^"·]+· ([^"]+)"/)?.[1] ?? "";
    get("knobs").replaceChildren();
    rebuild = true;
    refresh();
    changed = event !== "navigate";
    if (changed) updateAddress();
    if (!draft.trim() || !program) failed(!draft.trim() ? "Enter a shader." : "Use up to 8 KiB of shader code.");
  }
  code.oninput = () => show("edit", { code: code.value });
  get("reset-picture").onclick = () => show("reset");
  gpu.onchange = resolution.onchange = () => {
    refresh();
    updateAddress();
  };
  const measure = watchPixels(canvas, refresh);
  bindScreen();
  return {
    navigate(params: URLSearchParams) {
      const values = Object.fromEntries([...params].filter(([k, v]) => k.startsWith("light.v.") && Number.isFinite(+v))
        .map(([k, v]) => [k.slice(8), Number(v)]));
      gpu.value = params.get("renderer") ?? "";
      if (!gpu.value) gpu.selectedIndex = 0;
      resolution.value = params.get("resolution") ?? "";
      if (!resolution.value) resolution.value = "1";
      show("navigate", { preset: params.get("light.preset") ?? undefined, code: params.get("light.code") ?? undefined, values });
    },
    share(params: URLSearchParams) {
      for (const [key, value] of run<[string, string][]>("share")) params.set("light." + key, value);
      if (gpu.selectedIndex > 0) params.set("renderer", gpu.value);
      if (resolution.value !== "1") params.set("resolution", resolution.value);
    },
    start(bus: GainNode) {
      analyser = new AnalyserNode(bus.context, { fftSize: bins.length * 2, smoothingTimeConstant: 0.62, maxDecibels: -12 });
      bus.connect(analyser);
      screen.classList.add("running");
      wake();
    },
    hit(score: Score, step: number, at: number) {
      epoch ??= at;
      while (history.length && history[0][0] < at - 1.5) history.shift();
      history.push([at, step, score.steps.length, score.seconds[step], score.cues?.[step] ?? []]);
    },
    stop() {
      history.length = 0;
      epoch = analyser = undefined;
      screen.classList.remove("running");
      refresh();
    },
  };
}

function bindScreen() {
  const full = get("fullscreen");
  const isFull = () => document.fullscreenElement === screen || screen.classList.contains("cover");
  let idle = 0;
  function show() {
    screen.classList.remove("idle");
    full.textContent = isFull() ? "exit fullscreen" : "fullscreen";
    clearTimeout(idle);
    idle = window.setTimeout(() => screen.classList.add("idle"), 1900);
  }
  // Keep the same buttons and editable bar in fullscreen.
  function layout() {
    const transport = get("transport");
    if (isFull()) full.before(transport);
    else get("presets").after(transport);
    show();
  }
  async function toggle() {
    if (document.fullscreenElement === screen) return document.exitFullscreen();
    if (!isFull()) {
      try { return await screen.requestFullscreen(); }
      catch { /* Fall back to covering the viewport. */ }
    }
    screen.classList.toggle("cover");
    layout();
  }
  full.onclick = toggle;
  screen.ondblclick = e => { if (e.target === canvas) void toggle(); };
  screen.onpointermove = screen.onpointerdown = show;
  document.addEventListener("fullscreenchange", layout);
  document.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat ||
        (event.target as HTMLElement).closest("textarea,input,select,dialog,.debugger")) return;
    if (event.key === "Escape" && screen.classList.contains("cover")) void toggle();
    if (event.key.toLowerCase() === "f") void toggle();
    if (event.code === "Space" && isFull() && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      get("play").click();
    }
  });
}
