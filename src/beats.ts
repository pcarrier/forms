import createVM from "../wat/runtime.js";
import { player as createPlayer } from "./beats/player";
import { updateVocabulary } from "./beats/editor";
import { createWorkspace, musicSession } from "./beats/session";
import type { Frame } from "./beats/score";
import { notebook as notebookView, clearNotebook, highlight, rows, displayError, type View } from "./beats/notebook";
import { source } from "./sources";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const status = get<HTMLOutputElement>("status");
const buttons = [...document.querySelectorAll<HTMLButtonElement>("#presets button")];
const music = (name: string) => source("/sources/src/beats/" + name + ".stor");
const [vm, controller, reader, stork, controls, notebook, library, sound, perform, plots, lyrics, ...examples] = await Promise.all([
  createVM(), music("workspace"), music("score"), source("/stork.stor"), source("/sources/src/plot/sliders.stor"),
  music("notebook"), music("library"), music("sound"),
  music("perform"), music("plots"), music("lyrics"), ...buttons.map(button => music(button.textContent!)),
]).catch(error => {
  status.value = error.message;
  status.className = "error";
  throw error;
});

const blocks = (text: string) => text.trim().split(/\n\n+/);
const setup = [
  stork.trim(),
  controls.trim() + "\n" + notebook.trim(), ...blocks(library), ...blocks(sound), perform.trim(), ...blocks(plots), ...blocks(lyrics),
];
const pieces = Object.fromEntries(examples.map((text, i) => [buttons[i].textContent!, blocks(text)]));
const workspace = createWorkspace(vm, controller, setup, pieces);
const render = musicSession(stork, reader, dispatch);
const { addPhrase, display, meters, tap, stopMeters, sliders } = notebookView(workspace.call, workspace.audio,
  (key, value) => dispatch("slider", { key, value }));
const player = createPlayer(workspace.audio, now => dispatch("tick", { now }), highlight, workspace.call("player-settings"), tap);

type Row = [index: number, text: string, block: View];
type Command =
  | ["page", string, Row[]] | ["add", Row] | ["changed", number, boolean] | ["dirty", ...boolean[]]
  | ["status", string, string] | ["text", string, string] | ["enabled", string, boolean] | ["playing", boolean]
  | ["render", number, number, boolean, string] | ["present"] | ["queue"] | ["advance", boolean] | ["hits", [number, number][]]
  | ["paint", ...number[]] | ["inspect", number] | ["error", number, string]
  | ["meters", ...View[]] | ["hidden", string, boolean] | ["sliders", [number, View[]][]]
  | ["start"] | ["stop"] | ["volume", number] | ["share", [string, string][]];

function append([index, text, block]: Row) {
  const input = addPhrase(index, text, block, () => runBlock(index));
  input.oninput = () => dispatch("input", { index, value: input.value });
  return input;
}

function runBlock(index: number) {
  const input = rows[index].input;
  const selection = input.value.slice(input.selectionStart, input.selectionEnd).trim();
  dispatch("block", { index, selection });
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
function dispatch(event: string, input: object = {}, frame?: Frame): void {
  for (const cmd of workspace.event<Command[]>(event, input)) {
    switch (cmd[0]) {
      case "page":
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === cmd[1]));
        clearNotebook();
        for (const row of cmd[2]) append(row);
        break;
      case "add": append(cmd[1]).focus(); break;
      case "changed": rows[cmd[1]].box.classList.toggle("dirty", cmd[2]); break;
      case "dirty": rows.forEach(({ box }, i) => box.classList.toggle("dirty", cmd[i + 1] === true)); break;
      case "status":
        status.value = cmd[1];
        status.className = cmd[2];
        break;
      case "text": get(cmd[1]).textContent = cmd[2]; break;
      case "hidden": get(cmd[1]).hidden = cmd[2]; break;
      case "meters": meters(...cmd.slice(1) as View[]); break;
      case "sliders": sliders(cmd[1]); break;
      case "enabled": get(cmd[1]).disabled = !cmd[2]; break;
      case "playing": get("play").classList.toggle("playing", cmd[1]); break;
      case "render": render(cmd[1], cmd[2], cmd[3], cmd[4]); break;
      case "present": current = frame; break;
      case "queue": queued = frame; break;
      case "advance":
        current = queued;
        queued = undefined;
        if (cmd[1]) player.connect(current!.score.master);
        break;
      case "hits":
        for (const [step, at] of cmd[1]) player.hit(current!.score.steps[step], step, at);
        break;
      case "paint": {
        const { words, results, score } = current!;
        if (updateVocabulary(words)) rows.forEach(row => row.repaint());
        const [, ...rowsToPaint] = cmd;
        for (const index of rowsToPaint) display(index, results[index], score.master);
        break;
      }
      case "inspect": display(cmd[1], frame!.results[cmd[1]], frame!.score.master); break;
      case "error": displayError(cmd[1], cmd[2]); break;
      case "start":
        try {
          player.play(current!.score.master);
        } catch {
          return dispatch("audio-error");
        }
        break;
      case "stop":
        stopMeters();
        player.stop();
        queued = undefined;
        break;
      case "share": void share(cmd[1]); break;
      case "volume": player.setVolume(cmd[1]); break;
    }
  }
}

for (const button of buttons) button.onclick = () => dispatch("select", { requested: button.textContent });
for (const id of ["run", "play", "prev", "next", "share", "reset", "add"]) {
  get(id).onclick = () => dispatch(id);
}
const volume = get<HTMLInputElement>("volume");
const syncVolume = () => dispatch("volume", { level: volume.valueAsNumber });
volume.oninput = syncVolume;
syncVolume();
window.addEventListener("pagehide", () => dispatch("stop"));
document.addEventListener("keydown", event => {
  if (event.target instanceof Element && event.target.closest(".debugger")) return;
  const index = rows.findIndex(row => row.input === event.target);
  const action = workspace.call<string | undefined>("shortcut", {
    key: event.key, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, index,
  });
  if (!action) return;
  event.preventDefault();
  if (action === "block") runBlock(index);
  else dispatch(action);
});

function navigate() {
  const params = new URLSearchParams(location.hash.slice(1));
  const supplied = Object.fromEntries([...params].filter(([key, value]) => key.startsWith("v.") && Number.isFinite(+value))
    .map(([key, value]) => [key.slice(2), Number(value)]));
  dispatch("navigate", {
    requested: params.get("preset") ?? "", params: Object.fromEntries(params), hash: location.hash, supplied,
  });
}
window.addEventListener("hashchange", navigate);
navigate();
// The notebook is populated after the browser jumps to the fragment.
document.querySelector("#sources:target")?.scrollIntoView();
