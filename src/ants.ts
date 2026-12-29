import VM from "./ants-worker.ts?worker";
import { editor, updateVocabulary } from "./beats/editor";
import { actions, sensors } from "./ants/policy";
import { decode, encode } from "./ants/share";
import { renderer } from "./ants/draw";
import { WIDTH, HEIGHT, World, brushRadius, defaults, type Point, type Settings, type Tool } from "./ants/world";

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

async function load(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw Error("Could not load " + path);
  return (await response.text()).trimEnd();
}
const [stork, forage] = await Promise.all([load("/stork.stor"), load("/forage.stor")]).catch(problem => {
  message("Error", "error");
  error(problem.message);
  throw problem;
});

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
let previous = 0;

function controls() {
  const running = !paused && selected === -1;
  pause.querySelector("span")!.textContent = running ? "Pause" : "Play";
  pause.querySelector("path")!.setAttribute("d", running ? "M4 3h4v14H4zm8 0h4v14h-4z" : "M4 2l13 8L4 18z");
  pause.disabled = get("step").disabled = !active;
  share.disabled = !active || active.source !== code.value;
  previous = performance.now();
  redraw = true;
}

function frame(time: number) {
  if (active && !paused && selected === -1) {
    // Limit catch-up after a background tab or a slow frame.
    previous = Math.max(previous, time - 100);
    while (time - previous >= 1000 / 30) {
      world.step(active.policy, settings);
      previous += 1000 / 30;
      redraw = true;
    }
  }
  if (redraw) {
    const radius = tool === "inspect" ? 13 : brushRadius[tool];
    draw(world, trails.checked, selected, cursor && { ...cursor, radius });
    const carrying = world.ants.reduce((n, ant) => n + Number(ant.carrying), 0);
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
  world = new World(initial.layout);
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
    world.paint(tool, point.x, point.y);
    redraw = true;
  }
}

function position(event: PointerEvent) {
  const box = canvas.getBoundingClientRect();
  return { x: WIDTH * (event.clientX - box.left) / box.width, y: HEIGHT * (event.clientY - box.top) / box.height };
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
    case "ArrowDown": point.y = Math.min(HEIGHT - 1, point.y + 6); break;
    case "ArrowLeft": point.x = Math.max(0, point.x - 6); break;
    case "ArrowRight": point.x = Math.min(WIDTH - 1, point.x + 6); break;
    case " ":
    case "Enter": useTool(point); break;
    default: return;
  }
  event.preventDefault();
  cursor = point;
  redraw = true;
};

function setSettings(values: Settings) {
  settings = { ...values };
  for (const slider of sliders) {
    const key = slider.id as keyof Settings;
    slider.valueAsNumber = settings[key];
    slider.nextElementSibling!.textContent = settings[key] + "%";
  }
  readAnt();
}
for (const slider of sliders) slider.oninput = () => setSettings({ ...settings, [slider.id]: slider.valueAsNumber });
get("defaults").onclick = () => setSettings(defaults);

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
  share.disabled = !active || code.value !== active.source;
  if (share.disabled) message("Edited", "dirty");
  else message("Live", "live");
}
code.addEventListener("input", edited);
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
get("restore").onclick = () => {
  code.value = forage;
  highlight();
  apply();
};

share.onclick = async () => {
  if (!active) return;
  const url = new URL(location.href);
  url.hash = encode({ source: active.source, settings, layout: world.layout });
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
  try {
    initial = decode(location.hash, forage);
  } catch {
    initial = decode("", forage);
    invalid = true;
  }
  active = undefined;
  closeInspector();
  setTool("food");
  world = new World(initial.layout);
  get("population").textContent = String(world.ants.length);
  setSettings(initial.settings);
  code.value = initial.source;
  highlight();
  apply();
  if (invalid) get("hint").textContent = "Invalid colony link. Loaded the default map and program.";
}
window.addEventListener("hashchange", openColony);
openColony();
requestAnimationFrame(frame);
