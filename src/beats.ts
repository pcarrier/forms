import createVM from "../wat/runtime.js";
import { Player } from "./beats/player";
import { updateVocabulary } from "./beats/editor";
import { createWorkspace, render } from "./beats/session";
import type { Frame, Score } from "./beats/score";
import { addPhrase, clearNotebook, display, highlight, rows, displayError, source } from "./beats/notebook";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const play = get("play");
const status = get<HTMLOutputElement>("status");
const buttons = [...document.querySelectorAll<HTMLButtonElement>("#presets button")];
const music = (name: string) => source("/sources/src/beats/" + name + ".stor");
const [vm, controller, stork, notebook, library, sound, perform, plots, ...examples] = await Promise.all([
  createVM(), music("workspace"), source("/stork.stor"), music("notebook"), music("library"), music("sound"),
  music("perform"), music("plots"), ...buttons.map(button => music(button.textContent!)),
]).catch(error => {
  status.value = error.message;
  status.className = "error";
  throw error;
});

const blocks = (text: string) => text.trim().split(/\n\n+/);
const setup = [
  '#c "Stork · primitives and control flow"\n' + stork.trim(),
  notebook.trim(), ...blocks(library), ...blocks(sound), perform.trim(), ...blocks(plots),
];
const pieces = Object.fromEntries(examples.map((text, i) => [buttons[i].textContent!, blocks(text)]));
const workspace = createWorkspace(vm, controller, setup, pieces);
const player = new Player(input => workspace.call("schedule", input), workspace.call("player-settings"));
const cursor = (input: object) => workspace.call<[string, number]>("spectrogram-cursor", input);
const lines = () => rows.map(row => row.input.value);

type Row = [index: number, name: string, text: string, folded: boolean];
type Command =
  | ["page", string, Row[]] | ["add", number, string] | ["changed", number, boolean] | ["dirty", ...boolean[]]
  | ["status", string, string] | ["controls", string, boolean, boolean, boolean, boolean, string, string]
  | ["render", number, number, boolean, string] | ["present"] | ["queue"] | ["advance"]
  | ["paint", number?, number?] | ["inspect", number] | ["error", number, string]
  | ["start"] | ["stop"] | ["volume", number] | ["share", [string, string][]];

function append(index: number, name: string, text = "", folded = false) {
  const input = addPhrase(index, name, text, () => runBlock(index), folded);
  input.oninput = () => dispatch("input", { index, value: input.value });
  return input;
}

function runBlock(index: number) {
  const input = rows[index].input;
  const selection = input.value.slice(input.selectionStart, input.selectionEnd).trim();
  dispatch("block", { index, selection, lines: lines() });
}

async function share(edits: [string, string][]) {
  const url = new URL(location.href);
  url.hash = new URLSearchParams(edits).toString();
  try {
    await navigator.clipboard.writeText(url.href);
    get("share").textContent = "copied!";
    window.setTimeout(() => get("share").textContent = "copy link", 1600);
  } catch {
    window.prompt("Copy the link to your program", url.href);
  }
}

// Keep the large, validated audio buffers on the browser side. STOR decides
// which render to present now, hold for the next bar, inspect or discard.
let current: Frame | undefined;
let queued: Frame | undefined;
function dispatch(event: string, input: object = {}, frame?: Frame): Score | undefined {
  let next: Score | undefined;
  for (const cmd of workspace.event<Command[]>(event, input)) {
    switch (cmd[0]) {
      case "page":
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === cmd[1]));
        clearNotebook();
        for (const row of cmd[2]) append(...row);
        break;
      case "add": append(cmd[1], cmd[2]).focus(); break;
      case "changed": rows[cmd[1]].box.classList.toggle("dirty", cmd[2]); break;
      case "dirty": rows.forEach(({ box }, i) => box.classList.toggle("dirty", cmd[i + 1] === true)); break;
      case "status":
        status.value = cmd[1];
        status.className = cmd[2];
        break;
      case "controls":
        play.textContent = cmd[1];
        play.classList.toggle("playing", player.playing);
        play.disabled = !cmd[2];
        get("prev").disabled = !cmd[3];
        get("next").disabled = !cmd[4];
        get("add").disabled = !cmd[5];
        get("bar").textContent = cmd[6];
        get("tempo").textContent = cmd[7];
        break;
      case "render": {
        const [, id, count, inspecting, program] = cmd;
        void render(id, program, count, inspecting).then(result => {
          const info = { ...result.controls, next: result.score.next };
          dispatch("resolved", { id, info, lines: lines() }, result);
        }, error => dispatch("rejected", { id, index: error.index ?? 0, message: error.message }));
        break;
      }
      case "present": current = frame; break;
      case "queue": queued = frame; break;
      case "advance":
        current = queued;
        queued = undefined;
        next = current!.score;
        break;
      case "paint": {
        const { words, results, score } = current!;
        if (updateVocabulary(words)) rows.forEach(row => row.repaint());
        results.forEach((result, index) => {
          if (rows[index] && index !== cmd[1] && index !== cmd[2]) display(index, result, score.master, cursor);
        });
        break;
      }
      case "inspect": display(cmd[1], frame!.results[cmd[1]], frame!.score.master, cursor); break;
      case "error": displayError(cmd[1], cmd[2]); break;
      case "start":
        try {
          player.play(current!.score, () => dispatch("boundary"), highlight);
        } catch {
          return dispatch("audio-error");
        }
        break;
      case "stop":
        player.stop();
        highlight(-1);
        queued = undefined;
        break;
      case "share": void share(cmd[1]); break;
      case "volume": player.setVolume(cmd[1]); break;
    }
  }
  return next;
}

for (const button of buttons) button.onclick = () => dispatch("select", { requested: button.textContent, lines: lines() });
for (const id of ["run", "play", "prev", "next", "share", "reset", "add"]) {
  get(id).onclick = () => dispatch(id, { lines: lines() });
}
const volume = get<HTMLInputElement>("volume");
const syncVolume = () => dispatch("volume", { level: volume.valueAsNumber });
volume.oninput = syncVolume;
syncVolume();
window.addEventListener("pagehide", () => dispatch("stop", { lines: lines() }));
document.addEventListener("keydown", event => {
  if (event.target instanceof Element && event.target.closest(".debugger")) return;
  const index = rows.findIndex(row => row.input === event.target);
  const action = workspace.call<string | undefined>("shortcut", {
    key: event.key, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, index,
  });
  if (!action) return;
  event.preventDefault();
  if (action === "block") runBlock(index);
  else dispatch(action, { lines: lines() });
});

function navigate() {
  const params = new URLSearchParams(location.hash.slice(1));
  dispatch("navigate", {
    requested: params.get("preset") ?? "", params: Object.fromEntries(params), hash: location.hash, lines: lines(),
  });
}
window.addEventListener("hashchange", navigate);
navigate();
