import { Type, type Sap } from "./sap";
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
const setup = [
  '#c "Stork · primitives and control flow"\n' + stork.trim(),
  notebook.trim(), ...blocks(library), ...blocks(sound), perform.trim(), ...blocks(plots),
];
const pieces = Object.fromEntries(examples.map((text, i) => [buttons[i].textContent!, blocks(text)]));
function workspace(action: "page" | "share" | "revise", inputs: object) {
  // Send drafts as data. Split at code point boundaries to leave room for
  // UTF-8 and escapes in each VM input, even when a draft is too big to run.
  const data = JSON.stringify(action === "revise" ? inputs : { setup, pieces, ...inputs });
  const chunks = data.match(/.{1,8192}/gsu)!.map((part, i) => JSON.stringify(part) + (i ? " +" : ""));
  return arrange([stork, ...chunks, "{ action [ editor-input " + action + " ] } enter", notebook]);
}

let slots: Sap[][] = [];
let drafts = new Map<string, string[]>();
let preset = "";
let bar = 0;
let active: string[] = [];
let activePreset = "";
let current: Frame | undefined;
let queued: Frame | undefined;
let revision = 0;
let inspection: { index: number } | undefined;
let fault: number | undefined;
let loading = true;

function message(text: string, style = "") {
  status.value = text;
  status.className = style;
}

function controls() {
  play.textContent = player.playing ? "stop" : "play";
  play.classList.toggle("playing", player.playing);
  play.disabled = loading || (!player.playing && (!current || activePreset !== preset));
  get("prev").disabled = loading || player.playing || !current?.controls || current.controls.prev === bar;
  get("next").disabled = loading || player.playing || !current;
  get("bar").textContent = current?.controls?.bar ?? "";
  get("tempo").textContent = current?.controls?.tempo ?? "";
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
get("prev").onclick = () => { bar = current!.controls!.prev; void replay(); };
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
  const request = selection ? revision : ++revision;
  clearInspection();
  const view = inspection = { index };
  try {
    const updated = (await workspace("revise", {
      lines: lines(), active: activePreset === preset ? active : [], index, selection,
    })).map(string);
    if (request !== revision) return;
    if (!selection) return submit(updated);
    if (inspection !== view) return;
    const frame = await render(updated, bar, true);
    if (inspection !== view) return;
    display(index, frame.results[index], frame.score.master);
    message("selection · program unchanged");
  } catch (error) {
    if (inspection === view) {
      displayError(index, (error as Error).message);
      message((error as Error).message, "error");
    }
  }
}

function append([slot, name, text, fold] = slots[rows.length]) {
  const index = Number(slot[1]);
  const input = addPhrase(index, string(name), text[0] === Type.Undef ? "" : string(text),
    () => runPhrase(index), fold[1] === true);
  input.oninput = () => {
    clearInspection();
    dirty();
  };
  get("add").disabled = loading || rows.length >= slots.length;
  return input;
}

function loadingPage(busy: boolean) {
  loading = busy;
  get("score").inert = busy;
  get("add").disabled = busy || rows.length >= slots.length;
  for (const id of ["reset", "run", "share"]) get(id).disabled = busy || !rows.length;
  controls();
}

async function select(name: string, params = new URLSearchParams(), key = link) {
  const id = ++revision;
  inspection = undefined;
  loadingPage(true);
  message("loading…");
  try {
    const [selected, layout] = await workspace("page", {
      requested: name, draft: drafts.get(name) ?? [], params: Object.fromEntries(params),
    });
    if (id !== revision) return;
    link = key;
    preset = string(selected);
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === preset));
    clearNotebook();
    slots = vector(layout, 64).map(row => vector(row, 4));
    for (const row of slots) if (row[2][0] !== Type.Undef) append(row);
    if (!player.playing) bar = 0;
  } catch (error) {
    if (id === revision) message((error as Error).message, "error");
    return;
  } finally {
    if (id === revision) loadingPage(false);
  }
  void runAll();
}
for (const button of buttons) button.onclick = () => {
  drafts.set(preset, lines());
  void select(button.textContent!);
};
get("add").onclick = () => append().focus();
get("reset").onclick = () => {
  drafts.delete(preset);
  void select(preset);
};
get("run").onclick = runAll;
document.addEventListener("keydown", event => {
  if (loading || event.target instanceof Element && event.target.closest(".debugger")) return;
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
  const params = new URLSearchParams();
  try {
    const edits = await workspace("share", { requested: preset, lines: lines() });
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

function openProgram() {
  const params = new URLSearchParams(location.hash.slice(1));
  const name = params.get("preset") ?? "";
  const key = buttons.some(button => button.textContent === name) ? location.hash : "";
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
  void select(saved?.preset ?? name, key && !saved ? params : undefined, key);
}
window.addEventListener("hashchange", openProgram);
openProgram();
