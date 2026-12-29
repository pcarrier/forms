import VM from "./ants-worker.ts?worker";
import { editor, setPrelude, updateVocabulary } from "./editor";
import { source } from "./sources";
import { urlSync } from "./url";
import { actions, sensors } from "./ants/policy";
import { decode, encode } from "./ants/share";
import { renderer } from "./ants/draw";
import { speeds } from "./ants/clock";
import { brushRadius, defaults, limits, type Layout, type Point, type Settings, type Tool } from "./ants/model";
import Simulation from "./ants-simulation.ts?worker";
import type { Update, Frame } from "./ants-simulation";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const canvas = document.querySelector("canvas")!;
const draw = renderer(canvas);
const code = get<HTMLTextAreaElement>("code");
const status = get<HTMLOutputElement>("status");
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
  return (await source(path)).trimEnd();
}
const [stork, colony, terrain, sources] = await Promise.all([
  load("/stork.stor"), load("/colony.stor"), load("/terrain.stor"),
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
let world: Frame["world"];
let settings: Settings;
let active: { source: string; policy: string[][]; pending: boolean } | undefined;
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let selected = -1;
let cursor: Point | undefined;
let redraw = false, received = false, revision = 0;
// Capture the map after user edits only. Ants consuming food must not
// change the link on every tick or on unrelated settings changes.
let layout: Layout, layoutRevision = 0;
const address = urlSync(() => {
  if (layoutRevision) return;
  return encode({
    source: active?.source ?? initial.source, settings, layout, count: size.count,
    speed: speeds[speed.valueAsNumber - 1], trails: trails.checked,
  }, sources);
});
const simulation = new Simulation();
simulation.postMessage({ stork, colony, terrain });
canvas.inert = true;
function update(update: Update) {
  simulation.postMessage({ revision: ++revision, selected, update });
  if (update.paint || update.stroke || update.resize) layoutRevision = revision;
}
simulation.onmessage = ({ data }: MessageEvent<Frame>) => {
  received = true;
  world = data.world;
  canvas.inert = false;
  redraw = true;
  if (layoutRevision && data.revision >= layoutRevision) {
    layout = world.layout;
    layoutRevision = 0;
    address.update();
  }
  if (data.revision === revision) {
    if (data.mask !== undefined) readAnt(data.mask);
    if (active?.pending) {
      active.pending = false;
      if (!cancel && status.className !== "error") edited();
    }
  }
};
simulation.onerror = () => {
  simulation.terminate();
  message("Error", "error");
  error("The colony stopped. Reload the page to restart it.");
};

function playback() {
  const rate = speeds[speed.valueAsNumber - 1];
  get<HTMLOutputElement>("rate").value = rate === Infinity ? "∞" : rate + "/s";
  speed.setAttribute("aria-valuetext", rate === Infinity ? "Unbounded" : rate + " ticks per second");
  update({ rate: active && !paused && selected === -1 && !document.hidden ? rate : 0 });
}
speed.max = String(speeds.length);
speed.oninput = () => { playback(); address.update(); };
document.addEventListener("visibilitychange", playback);

function controls() {
  const running = !paused && selected === -1;
  pause.querySelector("span")!.textContent = running ? "Pause" : "Play";
  pause.querySelector("path")!.setAttribute("d", running ? "M4 3h4v14H4zm8 0h4v14h-4z" : "M4 2l13 8L4 18z");
  pause.disabled = get("step").disabled = !active;
  playback();
  redraw = true;
}

function frame() {
  if (world && redraw) {
    const radius = tool === "inspect" ? 13 : brushRadius[tool];
    draw(world, trails.checked, selected, cursor && { ...cursor, radius });
    const carrying = world.ants.reduce((n, ant) => n + Number(ant.carrying), 0);
    get("tick").textContent = String(world.tick);
    get("carrying").textContent = String(carrying);
    get("delivered").textContent = String(world.delivered);
    redraw = false;
  }
  if (received) {
    received = false;
    simulation.postMessage(null);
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

function readAnt(mask: number) {
  if (selected === -1 || !active) return;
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
  if (!debuggerVM) {
    const { mount } = await import("./debugger");
    if (selected < 0 || debuggerVM) return;
    debuggerVM = new VM();
    debuggerVM.onmessage = ({ data }) => {
      if (data.error) error("Could not inspect this decision. " + data.error);
    };
    unmount = mount(get("machine"), debuggerVM, "ants");
    update({});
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
  controls();
  update({ step: true });
};
get("reset").onclick = () => {
  closeInspector();
  update({ reset: [initial.layout, size.count], resize: [size.width, size.height], settings });
};
trails.onchange = () => { redraw = true; address.update(); };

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
    update({ paint: [tool, point.x, point.y, settings.drop] });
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
    update({ stroke: [tool, cursor.x, cursor.y, point.x, point.y] });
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
let size: Record<typeof sizes[number], number>;
function syncSize() {
  const { width, height } = size;
  canvas.style.maxWidth = (76 * width / height) + "vh";
  for (const key of sizes) {
    const range = get<HTMLInputElement>(key);
    const number = range.previousElementSibling as HTMLInputElement;
    number.valueAsNumber = range.valueAsNumber = size[key];
  }
}
for (const key of sizes) {
  const range = get<HTMLInputElement>(key);
  const number = range.previousElementSibling as HTMLInputElement;
  number.min = range.min = String(limits[key][0]);
  number.max = range.max = String(limits[key][1]);
  number.step = range.step;
  function resize() {
    size[key] = range.valueAsNumber;
    if (key === "count") {
      selected = Math.min(selected, size.count - 1);
      update({ population: size.count });
      address.update();
    } else {
      update({ resize: [size.width, size.height] });
      cursor = undefined;
    }
    syncSize();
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

function setSettings(values: Settings, publish = true) {
  settings = { ...values };
  for (const slider of sliders) {
    const key = slider.id as keyof Settings;
    slider.valueAsNumber = settings[key];
    slider.nextElementSibling!.textContent = settings[key] + (slider.dataset.unit ?? "%");
  }
  update({ settings });
  if (publish) address.update();
}
for (const slider of sliders) {
  const [min, max] = limits[slider.id as keyof Settings];
  slider.min = String(min);
  slider.max = String(max);
  slider.oninput = () => setSettings({ ...settings, [slider.id]: slider.valueAsNumber });
}
get("defaults").onclick = () => setSettings(defaults);

setPrelude(stork);
updateVocabulary([...sensors, ...actions]);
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
  const dirty = !active || code.value !== active.source;
  if (dirty) message("Edited", "dirty");
  else if (active?.pending) message("Applying…");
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
function apply(publish = true) {
  cancel?.();
  const source = code.value;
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
    if (cancel !== stop) return;
    stop();
    if (source !== code.value) return edited();
    message("Error", "error");
    error(problem + (active ? " The previous program is still active." : " Try restoring the starter code."));
  }
  worker.onerror = () => fail("Could not run the Form VM.");
  worker.onmessage = ({ data }) => {
    if (cancel !== stop) return;
    if (!data.policy) return fail(data.error || "Missing program result.");
    stop();
    active = { source, policy: data.policy, pending: true };
    update({ policy: data.policy });
    controls();
    edited();
    if (publish) address.update();
  };
  worker.postMessage({ stork, source });
}
get("apply").onclick = () => apply();
function selectProgram(publish = true) {
  code.value = drafts.get(preset.value) ?? programs.get(preset.value)!;
  get("description").textContent = descriptions[preset.value];
  highlight();
  apply(publish);
}
preset.onchange = () => selectProgram();
get("restore").onclick = () => {
  drafts.delete(preset.value);
  selectProgram();
};

function openColony() {
  let invalid = false;
  const forage = programs.get("forage")!;
  try {
    initial = decode(location.hash, forage, sources);
  } catch {
    initial = decode("", forage);
    invalid = true;
  }
  active = undefined;
  layout = initial.layout;
  layoutRevision = 0;
  trails.checked = initial.trails ?? true;
  speed.valueAsNumber = speeds.indexOf(initial.speed) + 1;
  size = { width: initial.layout.width, height: initial.layout.height, count: initial.count };
  selected = -1;
  update({ reset: [initial.layout, initial.count], rate: 0 });
  closeInspector();
  setTool("food");
  syncSize();
  setSettings(initial.settings, false);
  drafts.clear();
  const match = sources.find(([, source]) => source === initial.source);
  if (programs.delete("shared")) preset.remove(preset.options.length - 1);
  if (!match) {
    programs.set("shared", initial.source);
    preset.add(new Option("Shared", "shared"));
  }
  preset.value = match ? match[0] : "shared";
  preset.disabled = false;
  selectProgram(false);
  if (invalid) get("hint").textContent = "Invalid colony link. Loaded the default map and program.";
}
window.addEventListener("hashchange", openColony);
openColony();
requestAnimationFrame(frame);
