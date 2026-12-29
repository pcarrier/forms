import VM from "./ants-worker.ts?worker";
import { editor, updateVocabulary } from "./beats/editor";
import { actions, sensors } from "./ants/policy";
import { decode, encode } from "./ants/share";
import { renderer } from "./ants/draw";
import { clock, speeds } from "./ants/clock";
import { World, brushRadius, defaults, limits, type Point, type Settings, type Tool } from "./ants/world";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const canvas = document.querySelector("canvas")!;
const draw = renderer(canvas);
const code = get<HTMLTextAreaElement>("code");
const status = get<HTMLOutputElement>("status");
const share = get("share");
const pause = get("pause");
const trails = get<HTMLInputElement>("trails");
const inspector = get<HTMLElement>("inspector");
const tools = document.querySelectorAll<HTMLButtonElement>("[data-tool]");
const sliders = document.querySelectorAll<HTMLInputElement>(".settings input");
const speed = get<HTMLInputElement>("speed");
const preset = get<HTMLSelectElement>("preset");
const descriptions: Record<string, string> = {
  forage: "Carry crumbs home and follow the trails back to food.",
  couriers: "Double the pace and follow every scent. Try blocking a busy route.",
  orbits: "Spiral around the nest. Change the turn angle to widen the rings.",
  lace: "Trace overlapping loops. Curiosity flips the direction of each turn.",
  weave: "Turn away from fresh trails to weave a shifting maze.",
  shared: "This program came with the shared colony.",
};

async function load(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw Error("Could not load " + path);
  return (await response.text()).trimEnd();
}
const [stork, sources] = await Promise.all([
  load("/stork.stor"),
  Promise.all(Array.from(preset.options, async ({ value }) => [value, await load("/" + value + ".stor")] as const)),
]).catch(problem => {
  message("Error", "error");
  error(problem.message);
  throw problem;
});
const programs = new Map(sources);
const drafts = new Map<string, string>();

const hints = {
  food: "Click to drop food. Choose Inspect to step through an ant’s next decision.",
  wall: "Drag to draw a wall. Watch the ants find a way around it.",
  erase: "Drag to clear walls, crumbs and pheromones.",
  nest: "Click to move the nest. Ants carrying food will turn toward it.",
  inspect: "Click anywhere to pause and inspect the nearest ant. Press Escape to return.",
};

let tool: Tool | "inspect" = "food";
let initial: ReturnType<typeof decode>;
let world: World;
let settings: Settings;
let active: { source: string; policy: string[][] } | undefined;
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let selected = -1;
let cursor: Point | undefined;
let redraw = true;
const setRate = clock(() => {
  if (active) world.step(active.policy, settings);
  redraw = true;
});

function playback() {
  const rate = speeds[speed.valueAsNumber - 1];
  get<HTMLOutputElement>("rate").value = rate === Infinity ? "∞" : rate + "/s";
  speed.setAttribute("aria-valuetext", rate === Infinity ? "Unbounded" : rate + " ticks per second");
  setRate(active && !paused && selected === -1 && !document.hidden ? rate : 0);
}
speed.max = String(speeds.length);
speed.oninput = playback;
document.addEventListener("visibilitychange", playback);

function controls() {
  const running = !paused && selected === -1;
  pause.querySelector("span")!.textContent = running ? "Pause" : "Play";
  pause.querySelector("path")!.setAttribute("d", running ? "M4 3h4v14H4zm8 0h4v14h-4z" : "M4 2l13 8L4 18z");
  pause.disabled = get("step").disabled = !active;
  share.disabled = !active || active.source !== code.value;
  playback();
  redraw = true;
}

function frame() {
  if (redraw) {
    const radius = tool === "inspect" ? 13 : brushRadius[tool];
    draw(world, trails.checked, selected, cursor && { ...cursor, radius });
    const carrying = world.ants.reduce((n, ant) => n + Number(ant.carrying), 0);
    get("tick").textContent = String(world.tick);
    get("carrying").textContent = String(carrying);
    get("delivered").textContent = String(world.delivered);
    redraw = false;
  }
  requestAnimationFrame(frame);
}

let debuggerVM: Worker | undefined;
let unmount: (() => void) | undefined;

function closeInspector() {
  selected = -1;
  unmount?.();
  unmount = undefined;
  debuggerVM?.terminate();
  debuggerVM = undefined;
  inspector.hidden = true;
  controls();
}

function readAnt() {
  if (selected === -1 || !active) return;
  const mask = world.sense(selected, settings);
  get("ant").textContent = "Ant #" + (selected + 1) + " · tick " + world.tick;
  get("senses").replaceChildren(...sensors.map((name, bit) => {
    const yes = mask & (1 << bit);
    const value = document.createElement(yes ? "b" : "i");
    value.textContent = name + (yes ? " #t" : " #f");
    return value;
  }));
  get("decision").textContent = active.policy[mask].join(" ") || "(none)";
  debuggerVM?.postMessage({ stork, source: active.source, mask });
}

async function inspect(index: number) {
  if (!active) return;
  selected = index;
  inspector.hidden = false;
  cursor = undefined;
  controls();
  readAnt();
  if (!debuggerVM) {
    const { mount } = await import("./debugger");
    if (selected < 0 || debuggerVM) return;
    debuggerVM = new VM();
    debuggerVM.onmessage = ({ data }) => {
      if (data.error) error("Could not inspect this decision. " + data.error);
    };
    unmount = mount(get("machine"), debuggerVM, "ants");
    readAnt();
  }
  inspector.scrollIntoView({ block: "nearest" });
}

get("close").onclick = closeInspector;
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && selected !== -1) closeInspector();
});
pause.onclick = () => {
  paused = selected === -1 && !paused;
  closeInspector();
};
get("step").onclick = () => {
  if (!active) return;
  paused = true;
  world.step(active.policy, settings);
  readAnt();
  controls();
};
get("reset").onclick = () => {
  const { width, height } = world.layout;
  world = new World(initial.layout, world.ants.length);
  world.resize(width, height);
  closeInspector();
};
trails.onchange = () => { redraw = true; };

function setTool(next: typeof tool) {
  if (next !== "inspect" && selected !== -1) closeInspector();
  tool = next;
  for (const button of tools) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  get("hint").textContent = hints[tool];
}
for (const button of tools) button.onclick = () => setTool(button.dataset.tool as typeof tool);

function useTool(point: Point) {
  if (tool === "inspect") {
    const distances = world.ants.map(ant => Math.hypot(ant.x - point.x, ant.y - point.y));
    void inspect(distances.indexOf(Math.min(...distances)));
  } else {
    world.paint(tool, point.x, point.y, settings.drop);
    redraw = true;
  }
}

function position(event: PointerEvent) {
  const box = canvas.getBoundingClientRect();
  const { width, height } = world.layout;
  return { x: width * (event.clientX - box.left) / box.width, y: height * (event.clientY - box.top) / box.height };
}
canvas.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  cursor = position(event);
  useTool(cursor);
};
canvas.onpointermove = event => {
  if (!event.isPrimary) return;
  const point = position(event);
  if (cursor && canvas.hasPointerCapture(event.pointerId) && (tool === "wall" || tool === "erase")) {
    const dx = point.x - cursor.x, dy = point.y - cursor.y;
    const steps = Math.ceil(Math.hypot(dx, dy) / brushRadius[tool]);
    for (let i = 1; i <= steps; i++) useTool({ x: cursor.x + dx * i / steps, y: cursor.y + dy * i / steps });
  }
  cursor = point;
  redraw = true;
};
canvas.onpointerleave = () => { cursor = undefined; redraw = true; };
canvas.onblur = () => {
  get("hint").textContent = hints[tool];
  cursor = undefined;
  redraw = true;
};
canvas.onfocus = () => {
  if (!canvas.matches(":focus-visible")) return;
  cursor = { ...world.layout.nest };
  get("hint").textContent = "Move with the arrow keys. Press Space or Enter to use the selected tool.";
  redraw = true;
};
canvas.onkeydown = event => {
  const point = cursor ?? { ...world.layout.nest };
  switch (event.key) {
    case "ArrowUp": point.y = Math.max(0, point.y - 6); break;
    case "ArrowDown": point.y = Math.min(world.layout.height - 1, point.y + 6); break;
    case "ArrowLeft": point.x = Math.max(0, point.x - 6); break;
    case "ArrowRight": point.x = Math.min(world.layout.width - 1, point.x + 6); break;
    case " ":
    case "Enter": useTool(point); break;
    default: return;
  }
  event.preventDefault();
  cursor = point;
  redraw = true;
};

const sizes = ["width", "height", "count"] as const;
function syncSize() {
  const { width, height } = world.layout;
  canvas.style.maxWidth = (76 * width / height) + "vh";
  for (const key of sizes) {
    const range = get<HTMLInputElement>(key);
    const number = range.previousElementSibling as HTMLInputElement;
    number.valueAsNumber = range.valueAsNumber = key === "count" ? world.ants.length : world.layout[key];
  }
}
for (const key of sizes) {
  const range = get<HTMLInputElement>(key);
  const number = range.previousElementSibling as HTMLInputElement;
  number.min = range.min = String(limits[key][0]);
  number.max = range.max = String(limits[key][1]);
  number.step = range.step;
  function resize() {
    if (key === "count") {
      world.setPopulation(range.valueAsNumber);
      selected = Math.min(selected, world.ants.length - 1);
    } else {
      world.resize(get<HTMLInputElement>("width").valueAsNumber, get<HTMLInputElement>("height").valueAsNumber);
      cursor = undefined;
    }
    syncSize();
    readAnt();
    redraw = true;
  }
  range.oninput = resize;
  number.onchange = () => {
    // Let the range input clamp to the nearest supported size.
    if (number.value) range.value = number.value;
    resize();
  };
  number.onkeydown = event => {
    if (event.key === "Enter") number.blur();
  };
}

function setSettings(values: Settings) {
  settings = { ...values };
  for (const slider of sliders) {
    const key = slider.id as keyof Settings;
    slider.valueAsNumber = settings[key];
    slider.nextElementSibling!.textContent = settings[key] + (slider.dataset.unit ?? "%");
  }
  readAnt();
}
for (const slider of sliders) {
  const [min, max] = limits[slider.id as keyof Settings];
  slider.min = String(min);
  slider.max = String(max);
  slider.oninput = () => setSettings({ ...settings, [slider.id]: slider.valueAsNumber });
}
get("defaults").onclick = () => setSettings(defaults);

updateVocabulary([...sensors, ...actions, "cond", "if", "when"]);
const highlight = editor(code);
function message(text: string, style = "") {
  status.value = text;
  status.className = style;
}
function error(text = "") {
  get("error").textContent = text;
  get("error").hidden = !text;
}
function edited() {
  error();
  share.disabled = !active || code.value !== active.source;
  if (share.disabled) message("Edited", "dirty");
  else message("Live", "live");
}
code.addEventListener("input", () => {
  drafts.set(preset.value, code.value);
  edited();
});
code.onkeydown = event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    apply();
  }
};
if (navigator.platform.includes("Mac")) get("apply").querySelector("kbd")!.textContent = "⌘ ↵";

let cancel: (() => void) | undefined;
function apply() {
  cancel?.();
  const source = code.value;
  share.disabled = !active || active.source !== source;
  message("Checking…");
  error();
  const worker = new VM();
  const timeout = setTimeout(() => fail("Program timed out."), 5000);
  function stop() {
    clearTimeout(timeout);
    worker.terminate();
    cancel = undefined;
  }
  cancel = stop;
  function fail(problem: string) {
    stop();
    if (source !== code.value) return edited();
    message("Error", "error");
    error(problem + (active ? " The previous program is still active." : " Try restoring the starter code."));
  }
  worker.onerror = () => fail("Could not run the Form VM.");
  worker.onmessage = ({ data }) => {
    if (!data.policy) return fail(data.error || "Missing program result.");
    stop();
    active = { source, policy: data.policy };
    controls();
    edited();
    readAnt();
  };
  worker.postMessage({ stork, source });
}
get("apply").onclick = apply;
function selectProgram() {
  code.value = drafts.get(preset.value) ?? programs.get(preset.value)!;
  get("description").textContent = descriptions[preset.value];
  highlight();
  apply();
}
preset.onchange = selectProgram;
get("restore").onclick = () => {
  drafts.delete(preset.value);
  selectProgram();
};

share.onclick = async () => {
  if (!active) return;
  const url = new URL(location.href);
  url.hash = encode({
    source: active.source, settings, layout: world.layout,
    count: world.ants.length, speed: speeds[speed.valueAsNumber - 1],
  });
  try {
    await navigator.clipboard.writeText(url.href);
    const label = share.querySelector("span")!;
    label.textContent = "Copied!";
    setTimeout(() => label.textContent = "Copy link", 1600);
  } catch {
    window.prompt("Copy the link to your colony", url.href);
  }
};

function openColony() {
  let invalid = false;
  const forage = programs.get("forage")!;
  try {
    initial = decode(location.hash, forage);
  } catch {
    initial = decode("", forage);
    invalid = true;
  }
  active = undefined;
  speed.valueAsNumber = speeds.indexOf(initial.speed) + 1;
  closeInspector();
  setTool("food");
  world = new World(initial.layout, initial.count);
  syncSize();
  setSettings(initial.settings);
  drafts.clear();
  const match = sources.find(([, source]) => source === initial.source);
  if (programs.delete("shared")) preset.remove(preset.options.length - 1);
  if (!match) {
    programs.set("shared", initial.source);
    preset.add(new Option("Shared", "shared"));
  }
  preset.value = match ? match[0] : "shared";
  preset.disabled = false;
  selectProgram();
  if (invalid) get("hint").textContent = "Invalid colony link. Loaded the default map and program.";
}
window.addEventListener("hashchange", openColony);
openColony();
requestAnimationFrame(frame);
