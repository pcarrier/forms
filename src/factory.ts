import createVM from "../wat/runtime.js";
import { createController } from "./evaluate";
import { source } from "./sources";

type Machine = [string, string, string[], string[]];
type Order = [string, string[], string[], number, string];
type View = [number, Order, string[], string[][], boolean, number[], string, string];

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => get<HTMLButtonElement>(id);
const status = get("status"), next = button("next"), hint = button("hint");
const play = button("play"), tape = get("tape"), share = button("share");
const run = createController(...await Promise.all([
  createVM(), source("/stork.stor"), source("/sources/src/factory/workspace.stor"),
]).catch(error => {
  get("name").textContent = "Load failed";
  status.textContent = error.message;
  throw error;
}));
const [machines, orders] = run<[Machine[], string[]]>("init");

function crate(value: string) {
  const box = get<HTMLTemplateElement>("box").content.querySelector("svg")!.cloneNode(true) as SVGSVGElement;
  box.dataset.value = value;
  box.querySelector("text")!.textContent = value;
  return box;
}

// Keep matching crates on the belt so a swap visibly moves the same two boxes.
function arrange(id: string, values: string[], width: number) {
  const belt = get(id);
  const old = [...belt.querySelectorAll("svg")];
  const boxes = values.map(value => {
    const index = old.findIndex(box => box.dataset.value === value);
    return index < 0 ? crate(value) : old.splice(index, 1)[0];
  });
  for (const box of old) box.remove();
  boxes.forEach((box, i) => {
    box.style.setProperty("--slot", String(i - width / 2));
    if (!box.isConnected) belt.append(box);
  });
  belt.setAttribute("aria-label", values.join(" ") || "Empty");
}

const keys = machines.map(([name, description, input, output]) => {
  const key = get<HTMLTemplateElement>("key").content.querySelector("button")!.cloneNode(true) as HTMLButtonElement;
  key.querySelector("b")!.textContent = key.value = name;
  key.lastElementChild!.textContent = description;
  const [before, after] = key.querySelectorAll(".diagram span");
  before.append(...input.map(crate));
  after.append(...output.map(crate));
  if (!output.length) after.textContent = "∅";
  key.onclick = () => send("add", { name });
  get("words").append(key);
  return key;
});
const tabs = orders.map((title, number) => {
  const tab = document.createElement("button");
  tab.textContent = String(number + 1).padStart(2, "0");
  tab.title = title;
  tab.onclick = () => send("choose", { number });
  get("orders").append(tab);
  return tab;
});

let view: View;
let position = 0, timer = 0;

function show(frame: number, playing = false) {
  clearTimeout(timer);
  const [, [, , goal], , frames] = view;
  const end = frames.length - 1;
  position = frame;
  arrange("stack", frames[frame], Math.max(goal.length, frames[frame].length));
  get("position").textContent = frame + " / " + end;
  button("rewind").disabled = frame === 0;
  button("step").disabled = frame === end;
  play.disabled = !end;
  const active = playing && frame < end;
  play.setAttribute("aria-pressed", String(active));
  play.querySelector("span")!.textContent = active ? "Pause" : frame === end ? "Replay" : "Run";
  [...tape.children].forEach((word, i) => word.setAttribute("aria-current", String(i + 1 === frame)));
  if (active) timer = window.setTimeout(() => show(frame + 1, true), 700);
}

function token(name: string, index: number) {
  const cell = document.createElement("button");
  cell.textContent = name;
  cell.title = "Remove " + name;
  cell.setAttribute("aria-label", "Remove " + name + " at step " + (index + 1));
  cell.onclick = () => send("remove", { index });
  cell.draggable = true;
  cell.ondragstart = event => event.dataTransfer!.setData("application/x-form-step", String(index));
  cell.ondragover = event => event.preventDefault();
  cell.ondrop = event => {
    event.preventDefault();
    const from = event.dataTransfer!.getData("application/x-form-step");
    if (/^\d{1,2}$/.test(from)) send("exchange", { from: +from, to: index });
  };
  cell.onkeydown = event => {
    const to = index + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0);
    if (to !== index && tape.children[to]) {
      event.preventDefault();
      send("exchange", { from: index, to });
      (tape.children[to] as HTMLElement).focus();
    }
  };
  return cell;
}

function send(event: string, data = {}) {
  const previous = view?.[0];
  view = run<View>("handle", { event, ...data });
  const [number, [title, , goal, limit, clue], program, frames, matched, solved, problem, message] = view;
  if (number !== previous) {
    hint.setAttribute("aria-expanded", "false");
    get("clue").hidden = true;
    get("clue").textContent = clue;
    get("name").textContent = title;
    get("limit").textContent = String(limit);
  }
  tabs.forEach((tab, i) => {
    tab.setAttribute("aria-pressed", String(i === number));
    tab.classList.toggle("shipped", solved.includes(i));
    tab.setAttribute("aria-label", tab.textContent + " " + orders[i] + (solved.includes(i) ? ", shipped" : ""));
  });
  get("shipped").textContent = solved.length + " / " + orders.length + " shipped";
  const length = program.length;
  tape.replaceChildren(...program.map(token));
  get("count").textContent = length + " / " + limit;
  button("undo").disabled = button("reset").disabled = length === 0;
  share.disabled = !!problem;
  for (const key of keys) key.disabled = !!problem || length >= limit;
  next.hidden = !matched || solved.length === orders.length;
  status.className = problem ? "blocked" : matched ? "shipped" : "";
  status.textContent = message;
  if (problem) tape.children[frames.length - 1].classList.add("blocked");
  arrange("goal", goal, goal.length);
  show(frames.length - 1);
}

button("rewind").onclick = () => show(0);
button("step").onclick = () => show(position + 1);
play.onclick = () => {
  const paused = play.getAttribute("aria-pressed") !== "true";
  show(position === view[3].length - 1 ? 0 : position, paused);
};
button("undo").onclick = () => send("remove", { index: view[2].length - 1 });
button("reset").onclick = () => send("reset");
hint.onclick = () => {
  const clue = get("clue");
  clue.hidden = !clue.hidden;
  hint.setAttribute("aria-expanded", String(!clue.hidden));
};
next.onclick = () => send("next");
share.onclick = async () => {
  const url = new URL(location.href);
  url.hash = new URLSearchParams({ order: String(view[0] + 1), program: view[2].join(" ") }).toString();
  try {
    await navigator.clipboard.writeText(url.href);
    share.textContent = "Copied!";
    setTimeout(() => share.textContent = "Copy link", 1500);
  } catch {
    window.prompt("Copy the link to your factory", url.href);
  }
};

function navigate() {
  const params = new URLSearchParams(location.hash.slice(1));
  const order = Number(params.get("order"));
  const number = Number.isInteger(order) && order > 0 && order <= orders.length ? order - 1 : 0;
  const program = params.get("program") || "";
  send("import", { number, program: program.length <= 64 ? program.match(/\S+/g) ?? [] : [] });
}
window.addEventListener("hashchange", navigate);
navigate();
