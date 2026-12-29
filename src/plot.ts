import { slider, type Slider } from "./slider";
import createVM from "../wat/runtime.js";
import { createController } from "./evaluate";
import { createEvaluator } from "./worker-client";
import type { Drawing } from "./plot/drawing";
import { editor, setPrelude, updateVocabulary } from "./editor";
import { fullscreen } from "./fullscreen";
import { urlSync } from "./url";
import { source } from "./sources";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const art = document.querySelector<SVGSVGElement>("#art")!;
const path = art.querySelector("path")!, pen = art.querySelector("circle")!;
const code = get<HTMLTextAreaElement>("code"), paint = editor(code);
const status = get<HTMLElement>("status"), error = get<HTMLElement>("error");
const play = get("play"), seek = get<HTMLInputElement>("seek"), save = get("save");

const view = get<HTMLElement>("drawing");
fullscreen(view);
const preset = get<HTMLSelectElement>("preset");
preset.onchange = () => send("choose", { key: preset.value });

// Run exactly the programs linked in Sources.
const links = document.querySelectorAll<HTMLAnchorElement>('.sources a[href$=".stor"]');
const [vm, entries] = await Promise.all([createVM(), Promise.all([...links].map(async link => {
  const name = link.pathname.slice(link.pathname.lastIndexOf("/") + 1, -".stor".length);
  return [name, (await source(link.pathname)).trim()] as const;
}))]).catch(problem => {
  status.textContent = "Load failed";
  error.textContent = problem.message;
  throw problem;
});
const { workspace, stork, series, ...sources } = Object.fromEntries(entries);
setPrelude(stork, series, sources.pen, sources.sliders);
const run = createController(vm, stork, workspace);
const evaluate = createEvaluator("plot", [stork, series]);

type Command =
  | ["words", string[]] | ["swatch", string, string] | ["sample", string, string, string, string]
  | ["page", string, string, string] | ["sliders", Slider[]] | ["ink", string, string[]]
  | ["status", string, string, boolean, boolean] | ["render", number, string] | ["draw", string]
  | ["trace", number, number, boolean, boolean, string, string];

const address = urlSync(() => {
  const params = run<string[][] | null>("share");
  if (params) return new URLSearchParams(params);
});
const edits = new Set(["choose", "reset", "ink", "edit", "slider"]);
let edited = false;

function send(event: string, data = {}, drawing?: Drawing) {
  apply(run("handle", { event, ...data }), drawing);
  if (event === "navigate") edited = false;
  if (edits.has(event)) {
    edited = true;
    address.update();
  }
}

async function plot(id: number, program: string) {
  const { drawing, error } = await evaluate(id, program);
  if (!drawing) throw Error(error || "Missing drawing.");
  return drawing;
}

type Fit = [string, number, ...number[]];
type Sample = Promise<{ svg: SVGSVGElement; d: string } | undefined>;

function bounds(svg: SVGSVGElement) {
  const { x, y, width, height } = svg.querySelector("path")!.getBBox();
  return { x, y, width, height, small: svg !== art };
}

function fit(svg: SVGSVGElement, [box, stroke, radius, ...ends]: Fit) {
  svg.setAttribute("viewBox", box);
  svg.querySelector("path")!.setAttribute("stroke-width", String(stroke));
  if (svg !== art) return;
  pen.setAttribute("r", String(radius));
  const gradient = art.querySelector("linearGradient")!;
  ["x1", "y1", "x2", "y2"].forEach((key, i) => gradient.setAttribute(key, String(ends[i])));
}

// Set all paths before measuring, then ask the workspace to fit them in one pass.
async function gallery(samples: Sample[]) {
  const images = (await Promise.all(samples)).filter(image => image !== undefined);
  for (const { svg, d } of images) svg.querySelector("path")!.setAttribute("d", d);
  const sizes = run<Fit[]>("fit-gallery", images.map(({ svg }) => bounds(svg)));
  images.forEach(({ svg }, i) => fit(svg, sizes[i]));
}

function select(group: string, key: string) {
  for (const button of get(group).querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === key));
  }
}

// Use the bounds of the complete drawing even when entering fullscreen
// halfway through a trace. Resize the view without running the sketch.
let box: ReturnType<typeof bounds> | undefined;
function refit() {
  if (!box || !art.clientHeight) return;
  const ratio = view.classList.contains("expanded") ? art.clientWidth / art.clientHeight : 4 / 3;
  fit(art, run<Fit>("fit", { ...box, ratio }));
}
new ResizeObserver(refit).observe(art);

let strokes: Drawing = { path: "", offsets: new Uint32Array(1), controls: [], words: [] };
let animation = 0;
function apply(commands: Command[], drawing?: Drawing) {
  const samples: Sample[] = [];
  for (const cmd of commands) {
    switch (cmd[0]) {
      case "words": if (updateVocabulary(cmd[1])) paint(); break;
      case "swatch": {
        const [, key, background] = cmd;
        const swatch = document.createElement("button");
        swatch.title = swatch.value = key;
        swatch.setAttribute("aria-label", key);
        swatch.style.background = background;
        swatch.onclick = () => send("ink", { key });
        get("inks").append(swatch);
        break;
      }
      case "sample": {
        const [, key, name, ink, program] = cmd;
        const template = get<HTMLTemplateElement>("sample");
        const button = template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
        button.value = key;
        preset.add(new Option(name, key));
        button.querySelector("span")!.textContent = name;
        button.onclick = () => send("choose", { key });
        const svg = button.querySelector("svg")!;
        svg.setAttribute("stroke", ink);
        get("examples").append(button);
        samples.push(plot(-get("examples").childElementCount, program).then(
          result => ({ svg, d: result.path }),
          () => { svg.remove(); return undefined; },
        ));
        break;
      }
      case "page":
        select("examples", cmd[1]);
        preset.value = cmd[1];
        updateVocabulary([]);
        code.value = cmd[2];
        code.rows = Math.max(5, code.value.split("\n").length);
        paint();
        get("hint").textContent = cmd[3];
        get("sliders").replaceChildren();
        break;
      case "sliders":
        get("sliders").replaceChildren(...cmd[1].map(row => slider(row, (key, value) => send("slider", { key, value }))));
        break;
      case "ink":
        select("inks", cmd[1]);
        art.querySelectorAll("stop").forEach((stop, i) => stop.setAttribute("stop-color", cmd[2][i]));
        break;
      case "status":
        status.textContent = cmd[1];
        error.textContent = cmd[2];
        save.disabled = cmd[3];
        play.disabled = seek.disabled = cmd[4];
        break;
      case "render": {
        const [, id, program] = cmd;
        void plot(id, program).then(
          result => send("resolved", {
            id, error: "", length: result.offsets.length - 1, controls: result.controls, words: result.words,
          }, result),
          problem => send("resolved", { id, error: problem.message }),
        );
        break;
      }
      case "draw":
        strokes = drawing!;
        path.setAttribute("d", strokes.path);
        box = bounds(art);
        refit();
        // The worker may have removed obsolete slider overrides.
        if (edited) address.update();
        save.value = cmd[1];
        break;
      case "trace": {
        const [, n, total, playing, showPen, progress, label] = cmd;
        const { path: d, offsets } = strokes;
        if (strokes !== drawing || n !== total) path.setAttribute("d", d.slice(0, offsets[n]));
        pen.style.display = showPen ? "" : "none";
        if (showPen) {
          // Each validated stroke ends in Lx y. Avoid measuring the whole path on every frame.
          const [x, y] = d.slice(offsets[n - 1], offsets[n]).split("L")[1].split(" ");
          pen.setAttribute("cx", x);
          pen.setAttribute("cy", y);
        }
        seek.max = String(total);
        seek.value = String(n);
        get("progress").textContent = progress;
        play.querySelector("span")!.textContent = label;
        play.setAttribute("aria-pressed", String(playing));
        cancelAnimationFrame(animation);
        if (playing) animation = requestAnimationFrame(time => send("frame", { time }));
        break;
      }
    }
  }
  if (samples.length) void gallery(samples);
}

code.oninput = () => send("edit", { code: code.value });
get("reset").onclick = () => send("reset");
seek.oninput = () => send("seek", { value: seek.valueAsNumber });
play.onclick = () => send("toggle", { time: performance.now() });
save.onclick = () => {
  const svg = art.cloneNode(true) as SVGSVGElement;
  svg.querySelector("circle")!.remove();
  svg.querySelector("path")!.setAttribute("d", strokes.path);
  svg.style.background = "#0e1013";
  const link = document.createElement("a");
  link.download = save.value;
  link.href = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function navigate() {
  const params = new URLSearchParams(location.hash.slice(1));
  const { preset, ink, code } = Object.fromEntries(params);
  const values = Object.fromEntries([...params].filter(([key, value]) => key.startsWith("v.") && Number.isFinite(+value))
    .map(([key, value]) => [key.slice(2), Number(value)]));
  send("navigate", { preset, ink, code, values });
}
apply(run("init", sources));
window.addEventListener("hashchange", navigate);
navigate();
