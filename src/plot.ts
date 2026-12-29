import createVM from "../wat/runtime.js";
import { createController, createEvaluator, unpack } from "./evaluate";
import { editor, updateVocabulary } from "./beats/editor";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const art = document.querySelector<SVGSVGElement>("#art")!;
const path = art.querySelector("path")!, pen = art.querySelector("circle")!;
const code = get<HTMLTextAreaElement>("code"), paint = editor(code);
const status = get<HTMLElement>("status"), error = get<HTMLElement>("error");
const play = get("play"), seek = get<HTMLInputElement>("seek"), share = get("share"), save = get("save");
const evaluate = createEvaluator("plot");

// Run exactly the programs linked in Sources.
const links = document.querySelectorAll<HTMLAnchorElement>('.sources a[href$=".stor"]');
const [vm, entries] = await Promise.all([createVM(), Promise.all([...links].map(async link => {
  const response = await fetch(link.href);
  if (!response.ok) throw Error("Could not load " + link.pathname);
  return [link.textContent!.slice(0, -5), (await response.text()).trim()] as const;
}))]).catch(problem => {
  status.textContent = "Load failed";
  error.textContent = problem.message;
  throw problem;
});
const { workspace, ...sources } = Object.fromEntries(entries);
const run = createController(vm, sources.stork, workspace);

type Slider = [string, number, number, number, string, number, string];
type Command =
  | ["words", string[]] | ["inks", [string, string[]][]] | ["sample", string, string, string, string]
  | ["page", string, string, string] | ["sliders", Slider[]] | ["ink", string, string[]]
  | ["pending"] | ["render", number, string] | ["draw", string] | ["error", string]
  | ["trace", number, number, boolean] | ["share", [string, string][]];

function send(event: string, data = {}, lines?: string[]) {
  apply(run("handle", { event, ...data }), lines);
}

// The worker returns SVG strokes as data. Never insert markup from an edit.
async function plot(id: number, program: string) {
  const { stack, error } = await evaluate(id, program);
  if (error || !stack) throw Error(error || "Missing drawing.");
  const result = unpack(stack) as unknown[];
  const [lines, cursor, controls] = result;
  if (result.length !== 3 || !Array.isArray(lines) || !Array.isArray(cursor) ||
      cursor.length !== 3 || !cursor.every(Number.isFinite)) {
    throw Error("Leave just the drawing and pen on the stack.");
  }
  if (!lines.length) throw Error("Use forward to draw a line.");
  if (!lines.every(s => typeof s === "string" && /^M-?\d+ -?\d+L-?\d+ -?\d+$/.test(s))) {
    throw Error("Expected a line from forward.");
  }
  if (!Array.isArray(controls) || !controls.every(row => Array.isArray(row) && row.length === 7 &&
      [row[0], row[4], row[6]].every(v => typeof v === "string") &&
      [row[1], row[2], row[3], row[5]].every(Number.isFinite))) throw Error("Invalid sliders.");
  return { lines, controls };
}

function fit(svg: SVGSVGElement, lines: string[]) {
  const drawing = svg.querySelector("path")!;
  drawing.setAttribute("d", lines.join(""));
  const { x, y, width, height } = drawing.getBBox();
  const [box, stroke, radius, ...ends] = run<[string, number, number, ...number[]]>(
    "fit", { x, y, width, height, small: svg !== art });
  svg.setAttribute("viewBox", box);
  drawing.setAttribute("stroke-width", String(stroke));
  if (svg !== art) return;
  pen.setAttribute("r", String(radius));
  const gradient = art.querySelector("linearGradient")!;
  ["x1", "y1", "x2", "y2"].forEach((key, i) => gradient.setAttribute(key, String(ends[i])));
}

function select(group: string, key: string) {
  for (const button of get(group).querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.value === key));
  }
}

async function copy(params: [string, string][]) {
  const url = new URL(location.href);
  url.hash = new URLSearchParams(params).toString();
  try {
    await navigator.clipboard.writeText(url.href);
    const label = share.querySelector("span")!;
    label.textContent = "Copied!";
    setTimeout(() => label.textContent = "Copy link", 1500);
  } catch {
    window.prompt("Copy the link to your drawing", url.href);
  }
}

let strokes: string[] = [];
let animation = 0;
function apply(commands: Command[], lines?: string[]) {
  for (const cmd of commands) {
    switch (cmd[0]) {
      case "words": if (updateVocabulary(cmd[1])) paint(); break;
      case "inks":
        for (const [key, colors] of cmd[1]) {
          const swatch = document.createElement("button");
          swatch.title = swatch.value = key;
          swatch.setAttribute("aria-label", key);
          swatch.style.background = "linear-gradient(125deg," + colors.join(",") + ")";
          swatch.onclick = () => send("ink", { key });
          get("inks").append(swatch);
        }
        break;
      case "sample": {
        const [, key, name, ink, program] = cmd;
        const template = get<HTMLTemplateElement>("sample");
        const button = template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement;
        button.value = key;
        button.querySelector("span")!.textContent = name;
        button.onclick = () => send("choose", { key });
        const svg = button.querySelector("svg")!;
        svg.setAttribute("stroke", ink);
        get("examples").append(button);
        void plot(-get("examples").childElementCount, program).then(result => fit(svg, result.lines), () => svg.remove());
        break;
      }
      case "page":
        select("examples", cmd[1]);
        code.value = cmd[2];
        code.rows = Math.max(5, code.value.split("\n").length);
        paint();
        get("hint").textContent = cmd[3];
        get("sliders").replaceChildren();
        break;
      case "sliders":
        get("sliders").replaceChildren(...cmd[1].map(slider));
        break;
      case "ink":
        select("inks", cmd[1]);
        art.querySelectorAll("stop").forEach((stop, i) => stop.setAttribute("stop-color", cmd[2][i]));
        break;
      case "pending":
        share.disabled = save.disabled = true;
        status.textContent = "Drawing…";
        error.textContent = "";
        break;
      case "render": {
        const [, id, program] = cmd;
        void plot(id, program).then(
          ({ lines, controls }) => send("resolved", { id, error: "", length: lines.length, controls }, lines),
          problem => send("resolved", { id, error: problem.message }),
        );
        break;
      }
      case "error":
        status.textContent = "Check code";
        error.textContent = cmd[1];
        break;
      case "draw":
        strokes = lines!;
        fit(art, strokes);
        save.value = cmd[1];
        share.disabled = save.disabled = play.disabled = seek.disabled = false;
        status.textContent = "Live";
        break;
      case "trace": {
        const [, n, total, playing] = cmd;
        path.setAttribute("d", strokes.slice(0, n).join(""));
        pen.style.display = n && n < total ? "" : "none";
        if (n && n < total) {
          const point = path.getPointAtLength(path.getTotalLength());
          pen.setAttribute("cx", String(point.x));
          pen.setAttribute("cy", String(point.y));
        }
        seek.max = String(total);
        seek.value = String(n);
        get("progress").textContent = n + " / " + total;
        play.querySelector("span")!.textContent = playing ? "Pause" : "Trace";
        play.querySelector("path")!.setAttribute("d", playing ? "M3 1h4v14H3zM10 1h4v14h-4z" : "M3 1l11 7-11 7z");
        cancelAnimationFrame(animation);
        if (playing) animation = requestAnimationFrame(time => send("frame", { time }));
        break;
      }
      case "share": void copy(cmd[1]); break;
    }
  }
}

function slider([key, min, max, step, unit, value]: Slider) {
  const row = get<HTMLTemplateElement>("slider").content.cloneNode(true) as DocumentFragment;
  const [label, suffix] = row.querySelectorAll("span");
  label.textContent = key;
  suffix.textContent = unit;
  const [range, number] = row.querySelectorAll("input");
  for (const control of [range, number]) Object.assign(control, { min, max, step, value });
  number.setAttribute("aria-label", "Set " + key);
  range.oninput = () => {
    number.value = range.value;
    send("slider", { key, value: range.valueAsNumber });
  };
  number.oninput = () => {
    if (!number.value || !number.validity.valid) return;
    range.value = number.value;
    send("slider", { key, value: range.valueAsNumber });
  };
  number.onblur = () => number.value = range.value;
  return row;
}
code.oninput = () => send("edit", { code: code.value });
get("reset").onclick = () => send("reset");
seek.oninput = () => send("seek", { value: seek.valueAsNumber });
play.onclick = () => send("toggle", { time: performance.now() });
share.onclick = () => send("share");
save.onclick = () => {
  const svg = art.cloneNode(true) as SVGSVGElement;
  svg.querySelector("circle")!.remove();
  svg.querySelector("path")!.setAttribute("d", strokes.join(""));
  svg.style.background = "#0e1013";
  const link = document.createElement("a");
  link.download = save.value + ".svg";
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
