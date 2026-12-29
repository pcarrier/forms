import { Player } from "./beats/player";
import { updateVocabulary } from "./beats/editor";
import { arrange, render } from "./beats/session";
import { Fault, string, vector, type Frame } from "./beats/score";
import { addPhrase, clearNotebook, display, highlight, rows, displayError, source } from "./beats/notebook";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const play = get("play");
const status = get<HTMLOutputElement>("status");
const player = new Player();
const buttons = [...document.querySelectorAll<HTMLButtonElement>("#presets button")];
const music = (name: string) => source("/sources/src/beats/" + name + ".stor");
const [stork, notebook, library, sound, perform, plots, ...examples] = await Promise.all([
  source("/stork.stor"), music("notebook"), music("library"), music("sound"),
  music("perform"), music("plots"), ...buttons.map(button => music(button.textContent!)),
]).catch(error => {
  message(error.message, "error");
  throw error;
});

const blocks = (text: string) => text.trim().split(/\n\n+/);
const presets = new Map(buttons.map((button, i) => [button.textContent!, blocks(examples[i])]));
// Definitions run first so every editable pattern and instrument can use them.
const definitions = [
  '#c "Stork · primitives and control flow"\n' + stork.trim(),
  notebook.trim(), ...blocks(library), ...blocks(sound), perform.trim(), ...blocks(plots),
];
const original = (name: string) => [...definitions, ...presets.get(name)!];
// The editor runs the shipped evaluator with quoted text, even when a draft
// contains syntax errors. Send each vector separately to fit the VM input buffer.
const quote = (text: string) => JSON.stringify(text);
const texts = (items: string[]) => "[ " + items.map(quote).join(" ") + " ]";
const workspace = (action: "layout" | "restore" | "edits", fields: string, ...data: string[]) =>
  arrange([stork, ...data, "{ setup-count #u32 " + definitions.length +
    " action [ " + action + " ] " + fields + " } enter", notebook]);
const orders = new Map<number, number[]>();
for (const piece of presets.values()) {
  if (!orders.has(piece.length)) {
    const order = await workspace("layout", "piece-count #u32 " + piece.length);
    orders.set(piece.length, order.map(index => Number(index[1])));
  }
}
let drafts = new Map<string, string[]>();
let preset = "techno";
let bar = 0;
let active: string[] = [];
let activePreset = "";
let current: Frame | undefined;
let queued: Frame | undefined;
let revision = 0;
let inspection: { index: number } | undefined;
let fault: number | undefined;

function message(text: string, style = "") {
  status.value = text;
  status.className = style;
}

function controls() {
  play.textContent = player.playing ? "stop" : "play";
  play.classList.toggle("playing", player.playing);
  play.disabled = !player.playing && (!current || activePreset !== preset);
  get("prev").disabled = player.playing || !bar;
  get("next").disabled = player.playing;
  get("bar").textContent = "bar " + bar;
  get("tempo").textContent = current ? current.score.bpm + " bpm" : "";
}

function dirty() {
  rows.forEach(({ box, input }, i) => box.classList.toggle("dirty", input.value !== (active[i] ?? "")));
}

function paint(frame: Frame) {
  if (updateVocabulary(frame.words)) rows.forEach(row => row.repaint());
  frame.results.forEach((result, index) => {
    if (index !== inspection?.index && index !== fault) display(index, result, frame.score.master);
  });
}

function show(frame: Frame) {
  current = frame;
  if (activePreset === preset) paint(frame);
  controls();
}

function fail(error: Fault) {
  fault = error.index;
  displayError(fault, error.message);
  message("Check " + rows[fault].input.getAttribute("aria-label"), "error");
}

// Edits are transactions. Keep the last successful score playing until the
// VM has evaluated every phrase, then switch at a bar boundary.
async function submit(program: string[]) {
  const id = ++revision;
  inspection = undefined;
  const target = player.playing ? current!.score.next : bar;
  try {
    const frame = await render(program, target);
    if (id !== revision) return;
    if (target !== (player.playing ? current!.score.next : bar)) return void submit(program);
    active = program;
    activePreset = preset;
    fault = undefined;
    dirty();
    if (player.playing) {
      queued = frame;
      message("queued for bar " + target, "pending");
    } else {
      show(frame);
      message("ready");
    }
  } catch (error) {
    if (id === revision) fail(error as Fault);
  }
}

async function prepare() {
  const source = active;
  const target = current!.score.next;
  try {
    const frame = await render(source, target);
    if (player.playing && active === source && target === current?.score.next) queued = frame;
  } catch (error) {
    if (player.playing && active === source && activePreset === preset) fail(error as Fault);
  }
}

function nextBar() {
  if (!queued) return;
  bar = current!.score.next;
  show(queued);
  queued = undefined;
  if (fault === undefined && !inspection) message("live");
  void prepare();
  return current!.score;
}

function silence() {
  player.stop();
  highlight(-1);
  queued = undefined;
  bar = 0;
}

function stop() {
  silence();
  controls();
  void replay();
}

play.onclick = () => {
  if (player.playing) return stop();
  if (!current) return;
  try {
    player.play(current.score, nextBar, highlight);
    controls();
    if (fault === undefined) message("live");
    void prepare();
  } catch {
    message("Audio unavailable in this browser.", "error");
  }
};
window.addEventListener("pagehide", () => { if (player.playing) stop(); });
get("prev").onclick = () => { bar = Math.max(0, bar - 1); void replay(); };
get("next").onclick = () => { bar = current?.score.next ?? 0; void replay(); };
get("volume").oninput = () => player.setVolume(get<HTMLInputElement>("volume").valueAsNumber / 100);

const lines = () => rows.map(row => row.input.value);
const runAll = () => submit(lines());
const replay = () => activePreset === preset ? submit(active) : runAll();

function clearInspection() {
  if (!inspection) return;
  inspection = undefined;
  if (current && !queued && activePreset === preset) paint(current);
  if (fault === undefined) message(player.playing ? "live" : "ready");
}

async function runPhrase(index: number) {
  const input = rows[index].input;
  const selection = input.value.slice(input.selectionStart, input.selectionEnd).trim();
  const updated = activePreset === preset ? rows.map((_, i) => active[i] ?? "") : lines();
  if (selection && index < 2) {
    message("Run this setup block in full or inspect its words in a new block.");
    return;
  }
  if (!selection) {
    updated[index] = input.value;
    return submit(updated);
  }
  // Inspect a subexpression in its original scope without touching the loop.
  clearInspection();
  const request = { index };
  inspection = request;
  try {
    const frame = await render([...updated.slice(0, index), selection], bar, true);
    if (inspection !== request) return;
    display(index, frame.results[index], frame.score.master);
    message("selection · program unchanged");
  } catch (error) {
    if (inspection === request) displayError(index, (error as Error).message);
  }
}

function append(text: string, index = rows.length) {
  const input = addPhrase(index, text, () => runPhrase(index), index < definitions.length);
  input.oninput = () => {
    clearInspection();
    dirty();
  };
  get("add").disabled = rows.length >= 64;
  return input;
}

function select(name: string) {
  preset = name;
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === preset));
  clearNotebook();
  const program = drafts.get(name) ?? original(name);
  for (const i of orders.get(presets.get(name)!.length)!) {
    if (i < program.length) append(program[i], i);
  }
  if (!player.playing) bar = 0;
  controls();
  message("loading…");
  void runAll();
}
for (const button of buttons) button.onclick = () => {
  drafts.set(preset, lines());
  select(button.textContent!);
};
get("add").onclick = () => append("").focus();
get("reset").onclick = () => {
  drafts.delete(preset);
  select(preset);
};
get("run").onclick = runAll;
document.addEventListener("keydown", event => {
  if (event.target instanceof Element && event.target.closest(".debugger")) return;
  if (event.key === "Escape") clearInspection();
  if (event.key !== "Enter") return;
  if (event.altKey) {
    event.preventDefault();
    play.click();
  } else if (event.ctrlKey || event.metaKey || event.shiftKey) {
    event.preventDefault();
    const index = rows.findIndex(row => row.input === event.target);
    if (event.shiftKey && (event.ctrlKey || event.metaKey)) void runAll();
    else if (index >= 0) void runPhrase(index);
    else void runAll();
  }
});

// Keep shared edits to the music independent of changes in the library.
const share = get("share");
share.onclick = async () => {
  const params = new URLSearchParams({ preset });
  try {
    const edits = await workspace("edits", "", "{ base " + texts(original(preset)) + " } enter",
      "{ lines " + texts(lines()) + " } enter");
    for (const edit of edits) {
      const [key, value] = vector(edit, 2);
      params.set(string(key), string(value));
    }
  } catch (error) {
    return message((error as Error).message, "error");
  }
  const url = new URL(location.href);
  url.hash = params.toString();
  try {
    await navigator.clipboard.writeText(url.href);
    share.textContent = "copied!";
    window.setTimeout(() => share.textContent = "copy link", 1600);
  } catch {
    window.prompt("Copy the link to your program", url.href);
  }
};

// Fragment navigation leaves the document alive. Keep an independent set
// of drafts per shared program so Back can restore unsubmitted code too.
const sessions = new Map<string, { preset: string; drafts: typeof drafts }>();
let link: string | undefined;
let navigation = 0;

async function openProgram() {
  const request = ++navigation;
  const params = new URLSearchParams(location.hash.slice(1));
  const name = params.get("preset") ?? "";
  const key = presets.has(name) ? location.hash : "";
  if (key === link) return;
  if (link !== undefined) {
    revision++;
    inspection = undefined;
    drafts.set(preset, lines());
    sessions.set(link, { preset, drafts });
    link = undefined;
    silence();
    current = undefined;
    activePreset = "";
    fault = undefined;
    controls();
    message("loading…");
  }

  const saved = sessions.get(key);
  drafts = saved?.drafts ?? new Map();
  if (key && !saved) {
    const pairs = [...params.entries()].flat().map(quote).join(" ");
    try {
      const shared = await workspace("restore", "preset " + quote(name) + " params { " + pairs + " }",
        "{ base " + texts(original(name)) + " } enter");
      if (request !== navigation) return;
      drafts.set(name, shared.map(string));
    } catch (error) {
      if (request !== navigation) return;
      link = key;
      select(name);
      return message((error as Error).message, "error");
    }
  }
  link = key;
  select(saved?.preset ?? (key ? name : "techno"));
}
window.addEventListener("hashchange", openProgram);
openProgram();
