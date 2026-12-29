import createVM from "../wat/runtime.js";
import { player as createPlayer } from "./beats/player";
import { setPrelude, updateVocabulary } from "./editor";
import { createWorkspace, musicSession } from "./beats/session";
import type { Frame } from "./beats/score";
import { notebook as notebookView, clearNotebook, setBar, highlight, rows, displayError, type View } from "./beats/notebook";
import { source } from "./sources";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const status = get<HTMLOutputElement>("status");
const buttons = [...document.querySelectorAll<HTMLButtonElement>("#presets button")];
const music = (name: string) => source("/sources/src/beats/" + name + ".stor");
const [vm, controller, reader, stork, controls, notebook, library, sound, perform, plots, lyrics, templates, ...examples] = await Promise.all([
  createVM(), music("workspace"), music("score"), source("/stork.stor"), source("/sources/src/plot/sliders.stor"),
  music("notebook"), music("library"), music("sound"),
  music("perform"), music("plots"), music("lyrics"), music("blocks"), ...buttons.map(button => music(button.textContent!)),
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
setPrelude(stork);
const workspace = createWorkspace(vm, controller, setup, pieces);
const render = musicSession(stork, reader, dispatch);
const { addPhrase, removePhrase, preview, display, meters, tap, stopMeters, sliders } = notebookView(workspace.call, workspace.audio,
  (key, value) => dispatch("slider", { key, value }));
const player = createPlayer(workspace.audio, now => dispatch("tick", { now }), highlight, workspace.call("player-settings"), tap);

type Row = [index: number, text: string, block: View, group: string];
type Command =
  | ["page", string, Row[]] | ["add", Row, number] | ["remove", number] | ["changed", number, boolean] | ["dirty", ...boolean[]]
  | ["status", string, string] | ["text", string, string] | ["enabled", string, boolean] | ["playing", boolean]
  | ["render", number, number, boolean, string, number[]] | ["present"] | ["queue", string?] | ["advance", boolean] | ["hits", [number, number][]]
  | ["mix", string[], string] | ["position", number] | ["paint", ...number[]] | ["inspect", number] | ["error", number, string]
  | ["meters", ...View[]] | ["hidden", string, boolean] | ["sliders", [number, View[]][]]
  | ["start"] | ["stop"] | ["volume", number] | ["share", [string, string][]];

const mix = get("mix"), solo = get("solo");
solo.onclick = () => solo.setAttribute("aria-pressed", String(solo.getAttribute("aria-pressed") !== "true"));
for (const voice of [...workspace.call<string[]>("channels"), ""]) {
  const button = document.createElement("button");
  button.textContent = voice || "all";
  button.className = button.value = voice;
  button.title = voice ? "Mute " + voice + " · Shift-click to solo" : "Restore all voices";
  button.onclick = event => {
    dispatch("mix", { voice, isolate: event.shiftKey || solo.getAttribute("aria-pressed") === "true" });
    if (!voice) solo.setAttribute("aria-pressed", "false");
  };
  mix.append(button);
}

const score = get("score"), expand = get("expand");
function foldLabel() {
  const closed = score.querySelector('.fold[aria-expanded="false"]');
  expand.disabled = !score.childElementCount;
  expand.textContent = closed ? "expand" : "collapse";
}
expand.onclick = () => {
  const open = !score.querySelector('.fold[aria-expanded="false"]');
  for (const fold of score.querySelectorAll<HTMLButtonElement>('.fold[aria-expanded="' + open + '"]')) fold.click();
};
new MutationObserver(foldLabel).observe(score, { subtree: true, attributeFilter: ["aria-expanded"] });

const picker = get<HTMLDialogElement>("picker");
let before = 0;

function choose(slot: number) {
  before = slot;
  picker.showModal();
}

function insert(text: string) {
  picker.close();
  dispatch("add", { before, text });
}

get("add").onclick = () => choose(0);
get("add-definition").onclick = () => choose(-1);
get("empty").onclick = () => insert("");
for (const text of blocks(templates)) {
  const button = document.createElement("button");
  const [title, line] = text.split("\n", 2);
  const code = document.createElement("code");
  code.textContent = line;
  button.append(title.replace(/^#c "(.*)"$/, "$1"), code);
  button.onclick = () => insert(text);
  get("choices").append(button);
}

function mount([index, text, block, group]: Row, next: HTMLElement | null = null) {
  const { box, input, fold } = addPhrase(index, text, block, () => runBlock(index), get(group), next);
  input.oninput = () => dispatch("input", { index, value: input.value });
  const plus = box.querySelector<HTMLButtonElement>(".insert");
  if (plus) {
    plus.onclick = () => choose(index);
    box.prepend(plus);
  }
  const remove = box.querySelector<HTMLButtonElement>(".remove");
  if (remove) {
    remove.onclick = () => dispatch("remove", { index });
    fold.before(remove);
  }
  return { input, fold };
}

function renumber() {
  foldLabel();
  document.querySelectorAll(".phrase").forEach((box, i) => {
    const name = "Block " + (i + 1);
    box.querySelector("textarea")!.setAttribute("aria-label", name);
    box.querySelector(".eval")!.setAttribute("aria-label", "Run " + name);
    box.querySelector(".fold")!.setAttribute("aria-label", "Toggle " + name);
    box.querySelector(".insert")?.setAttribute("aria-label", "Insert before " + name);
    box.querySelector(".remove")?.setAttribute("aria-label", "Remove " + name);
  });
}

function runBlock(index: number) {
  const input = rows[index].input;
  const selection = input.parentElement!.hidden ? "" : input.value.slice(input.selectionStart, input.selectionEnd).trim();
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
      case "page": {
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.textContent === cmd[1]));
        picker.close();
        solo.setAttribute("aria-pressed", "false");
        clearNotebook();
        updateVocabulary([]);
        for (const row of cmd[2]) mount(row);
        foldLabel();
        break;
      }
      case "add": {
        const next = cmd[2] > 0 ? rows[cmd[2]].box : null;
        const { input, fold } = mount(cmd[1], next);
        renumber();
        if (input.value) fold.focus();
        else {
          fold.click();
          input.focus();
        }
        rows[cmd[1][0]].box.scrollIntoView({ block: "nearest" });
        break;
      }
      case "remove": {
        const box = rows[cmd[1]].box;
        const next = box.nextElementSibling?.querySelector<HTMLButtonElement>(".fold")
          ?? get(box.parentElement!.id === "score" ? "add" : "add-definition");
        current = queued = undefined;
        updateVocabulary([]);
        removePhrase(cmd[1]);
        renumber();
        // The next command can re-enable the add button at the block limit.
        queueMicrotask(() => next.focus());
        break;
      }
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
      case "enabled":
        if (cmd[1] === "add") {
          for (const button of document.querySelectorAll<HTMLButtonElement>(".add, .insert")) button.disabled = !cmd[2];
        } else get(cmd[1]).disabled = !cmd[2];
        break;
      case "mix":
        for (const button of mix.querySelectorAll<HTMLButtonElement>(":scope > button")) {
          if (button.value) {
            button.setAttribute("aria-pressed", String(cmd[1].includes(button.value)));
            button.classList.toggle("solo", cmd[2] === button.value);
          } else button.disabled = !cmd[1].length;
        }
        break;
      case "playing": get("play").classList.toggle("playing", cmd[1]); break;
      case "render": render(cmd[1], cmd[2], cmd[3], cmd[4], cmd[5]); break;
      case "present":
        preview();
        queued = undefined;
        current = frame;
        break;
      case "queue":
        queued = frame;
        if (cmd[1]) preview(frame, cmd[1]);
        break;
      case "advance":
        preview();
        current = queued;
        queued = undefined;
        if (cmd[1]) player.connect(current!.score.master);
        break;
      case "hits":
        for (const [step, at] of cmd[1]) player.hit(current!.score.steps[step], step, at);
        break;
      case "position": setBar(cmd[1]); break;
      case "paint": {
        if (!current) break;
        const { words, results, score } = current;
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
        preview();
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
for (const id of ["run", "play", "prev", "next", "share", "reset"]) {
  get(id).onclick = () => dispatch(id);
}
const volume = get<HTMLInputElement>("volume");
const syncVolume = () => dispatch("volume", { level: volume.valueAsNumber });
volume.oninput = syncVolume;
syncVolume();
window.addEventListener("pagehide", () => dispatch("stop"));
document.addEventListener("keydown", event => {
  if (picker.open || event.target instanceof Element && event.target.closest(".debugger")) return;
  const index = rows.findIndex(row => row?.input === event.target);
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
