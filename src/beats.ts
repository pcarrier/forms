import createVM from "../wat/runtime.js";
import { player as createPlayer } from "./beats/player";
import { setPrelude, updateVocabulary } from "./editor";
import { createWorkspace, musicSession, noteTrail } from "./beats/session";
import type { Frame } from "./beats/score";
import { notebook as notebookView, clearNotebook, guide, setBar, highlight, rows, displayError, type View } from "./beats/notebook";
import { source } from "./sources";
import { highlightForm } from "./syntax";
import { urlSync } from "./url";

const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const status = get<HTMLOutputElement>("status");
const seek = get<HTMLInputElement>("seek");
let shown = { bar: 0, prev: 0, next: 0 };
const presets = get<HTMLSelectElement>("presets");
const names = [...presets.options].map(option => option.value).filter(Boolean);
const music = (name: string) => source("/sources/src/beats/" + name + ".stor");
const [vm, controller, reader, stork, controls, notebook, library, sound, perform, plots, lyrics, templates, reference, ...examples] = await Promise.all([
  createVM(), music("workspace"), music("score"), source("/stork.stor"), source("/sources/src/plot/sliders.stor"),
  music("notebook"), music("library"), music("sound"),
  music("perform"), music("plots"), music("lyrics"), music("blocks"), music("reference"), ...names.map(music),
]).catch(error => {
  status.value = error.message;
  status.className = "error";
  throw error;
});

const address = urlSync(parameters);
let changed = false;
function updateAddress() {
  changed = true;
  address.update();
}
const stage = get("stage") ? await (await import("./concert")).concert(stork, controls, updateAddress) : undefined;
const blocks = (text: string) => text.trim().split(/\n\n+/);
const setup = [
  stork.trim(),
  controls.trim() + "\n" + notebook.trim(), ...blocks(library), ...blocks(sound), perform.trim(), ...blocks(plots), ...blocks(lyrics),
];
const pieces = Object.fromEntries(examples.map((text, i) => [names[i], blocks(text)]));
setPrelude(stork);
const workspace = createWorkspace(vm, controller, setup, pieces);
const render = musicSession(stork, reader, dispatch);
const { addPhrase, removePhrase, present, preview, display, meters, tap, stopMeters, sliders } = notebookView(workspace.call, workspace.audio,
  (key, value) => dispatch("slider", { key, value }),
  (plan, patch, ended): (() => void) | undefined => {
    try { return player.audition(plan, patch, ended); }
    catch {
      status.value = "Unable to audition this sound.";
      status.className = "error";
    }
  });
function audioFailed(error: unknown) {
  player.stopAudition();
  dispatch("audio-error", { message: error instanceof Error ? error.message : String(error) });
}
const player = createPlayer(workspace.audio, now => dispatch("tick", { now }), highlight, workspace.call("player-settings"), tap, audioFailed);

type Row = [index: number, text: string, block: View, group: string];
type Command =
  | ["page", string, Row[]] | ["add", Row, number] | ["remove", number] | ["changed", number, boolean] | ["dirty", ...boolean[]]
  | ["status", string, string] | ["text", string, string] | ["enabled", string, boolean] | ["playing", boolean]
  | ["counter", number, number, number, string, boolean]
  | ["render", number, number, boolean, string, number[]] | ["present"] | ["queue", string?, number[]?]
  | ["repeat", string] | ["advance", boolean] | ["hits", [number, number][]]
  | ["mix", string[], string] | ["position", number] | ["paint", ...number[]] | ["inspect", number] | ["error", number, string]
  | ["meters", ...View[]] | ["hidden", string, boolean] | ["sliders", [number, View[]][]]
  | ["unlock"] | ["start"] | ["stop"] | ["volume", number];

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
const filter = get<HTMLInputElement>("filter"), choices = get("choices");
const category = get<HTMLSelectElement>("category");
const switchCatalog = get("switch-catalog");
let before = 0;

function choose(slot: number, words = false, word = "") {
  before = slot;
  picker.classList.toggle("reference", words);
  category.hidden = !words;
  category.value = "";
  get("empty").hidden = words;
  get("picker-title").textContent = words ? "Word reference" : "Insert block";
  get("picker-hint").textContent = words ? "Examples use the blank kit. Insert one to run it here."
    : "Blocks play on insertion. The last pattern for each instrument wins.";
  switchCatalog.hidden = slot < 0;
  switchCatalog.textContent = words ? "Blocks" : "Words";
  filter.placeholder = words ? "Find a word or sound…" : "Search blocks and code…";
  filter.setAttribute("aria-label", filter.placeholder);
  filter.value = word;
  search();
  if (!picker.open) picker.showModal();
  if (word) switchCatalog.focus();
  else filter.focus();
}

get("words").onclick = () => choose(0, true);
switchCatalog.onclick = () => choose(before, !!category.hidden);
category.onchange = () => search();

function insert(text: string) {
  picker.close();
  dispatch("add", { before, text });
}

get("add").onclick = () => choose(0);
get("add-definition").onclick = () => choose(-1);
get("empty").onclick = () => insert("");
const catalog = blocks(templates).map(text => {
  const button = document.createElement("button");
  const [heading, ...lines] = text.split("\n");
  const line = lines.find(s => !s.trimStart().startsWith("#c ")) ?? "";
  const title = heading.replace(/^#c "(.*)"$/, "$1");
  const code = document.createElement("code");
  code.textContent = line;
  button.append(title, code);
  button.onclick = () => insert(text);
  return { view: button, title: title.toLowerCase(), source: text.toLowerCase(), group: "" };
});

type Entry = [word: string, category: string, signature: string, description: string, example: string];
const entries = workspace.call<Entry[]>("entries stor>", { entries: reference });
for (const group of [...new Set(entries.map(row => row[1]))].sort()) category.add(new Option(group));
const words = entries.map(([name, group, signature, description, example]) => {
  guide.set(name, { signature, show: () => choose(0, true, name) });
  const view = document.createElement("article");
  const heading = document.createElement("h3");
  const info = document.createElement("span");
  info.textContent = group;
  const add = document.createElement("button");
  add.textContent = "+ block";
  add.setAttribute("aria-label", "Insert " + name + " example");
  add.onclick = () => insert('#c "' + group + " · " + name + '"\n' + example);
  heading.append(name, info, add);
  const stack = document.createElement("code");
  stack.textContent = signature;
  const note = document.createElement("p");
  note.textContent = description;
  const code = document.createElement("pre");
  code.append(highlightForm(example));
  view.append(heading, stack, note, code);
  return { view, group, title: name.toLowerCase(), source: [name, group, signature, description, example].join(" ").toLowerCase() };
});

function search() {
  choices.querySelector(".suggested")?.classList.remove("suggested");
  const query = filter.value.toLowerCase().trim();
  const terms = query.split(/\s+/);
  const blocks = category.hidden;
  const matches = (blocks ? catalog : words).filter(({ source, group }) =>
    (!category.value || group === category.value) && terms.every(term => source.includes(term)));
  const rank = (title: string) => title === query ? Infinity : terms.filter(term => title.includes(term)).length;
  matches.sort((a, b) => rank(b.title) - rank(a.title));
  choices.replaceChildren(...matches.map(match => match.view));
  choices.scrollTop = 0;
  get("found").textContent = matches.length + (blocks ? " block" : " word") + (matches.length === 1 ? "" : "s");
  if (!matches.length) choices.textContent = "No matches. Try a voice like hat or a word like swing.";
  else if (blocks && query) matches[0].view.classList.add("suggested");
}
filter.oninput = search;
filter.onkeydown = event => {
  if (event.isComposing || !category.hidden || !choices.firstElementChild) return;
  const current = choices.querySelector<HTMLButtonElement>(".suggested");
  if (event.key === "Enter") {
    event.preventDefault();
    (current ?? get("empty")).click();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const down = event.key === "ArrowDown";
    const next = down ? current?.nextElementSibling ?? choices.firstElementChild
      : current?.previousElementSibling ?? choices.lastElementChild!;
    current?.classList.remove("suggested");
    next.classList.add("suggested");
    next.scrollIntoView({ block: "nearest" });
  }
};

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
    fold.after(remove);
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
  // Inserting an empty block changes display numbers without rerunning the score.
  for (const link of document.querySelectorAll<HTMLElement>(".phrase button[data-writer]")) {
    link.lastElementChild!.textContent = rows[Number(link.dataset.writer)].input.getAttribute("aria-label");
  }
}

function runBlock(index: number) {
  const input = rows[index].input;
  const selection = input.parentElement!.hidden ? "" : input.value.slice(input.selectionStart, input.selectionEnd).trim();
  dispatch("block", { index, selection });
}

function parameters() {
  const [[, edits]] = workspace.event<["share", [string, string][]][]>("share");
  const params = new URLSearchParams(edits);
  stage?.share(params);
  return params;
}

// Keep the large, validated audio buffers on the browser side. STOR decides
// which render to present now, hold for the next bar, inspect or discard.
let current: Frame | undefined;
let queued: Frame | undefined;
const notes = noteTrail();
const edits = new Set(["select", "play-jam", "reset", "input", "add", "remove", "slider"]);
function dispatch(event: string, input: object = {}, frame?: Frame): void {
  if (edits.has(event)) updateAddress();
  for (const cmd of workspace.event<Command[]>(event, input)) {
    switch (cmd[0]) {
      case "page": {
        player.stopAudition();
        player.display.cancel();
        presets.value = cmd[1] === "blank" ? "" : cmd[1];
        presets.disabled = false;
        picker.close();
        solo.setAttribute("aria-pressed", "false");
        notes.reset();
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
        notes.reset();
        player.stopAudition();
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
      case "text": player.display.show(() => { get(cmd[1]).textContent = cmd[2]; }); break;
      case "hidden": get(cmd[1]).hidden = cmd[2]; break;
      case "meters": meters(...cmd.slice(1) as View[]); break;
      case "sliders":
        sliders(cmd[1]);
        // A successful run can drop overrides for renamed controls.
        if (changed) address.update();
        break;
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
      case "counter": player.display.show(() => {
        const [, bar, prev, next, label, ready] = cmd;
        shown = { bar, prev, next };
        get("bar").textContent = label;
        if (document.activeElement !== seek) seek.valueAsNumber = bar;
        get("prev").disabled = !ready || prev === bar;
        get("next").disabled = get("rewind").disabled = seek.disabled = !ready;
      }); break;
      case "render": render(cmd[1], cmd[2], cmd[3], cmd[4], cmd[5]); break;
      case "present":
        notes.present(frame!);
        player.display.show(() => present());
        queued = undefined;
        current = frame;
        break;
      case "queue":
        notes.preview(frame!);
        queued = frame;
        if (cmd[1]) player.display.show(() => preview(frame, cmd[1], cmd[2]));
        break;
      case "repeat": {
        const repeat = current;
        player.display.show(() => preview(repeat, cmd[1]));
        break;
      }
      case "advance":
        if (event === "tick") player.display.defer();
        player.display.show(() => present(true));
        notes.advance(queued!, event === "next");
        current = queued;
        queued = undefined;
        if (cmd[1]) player.connect(current!.score.master);
        break;
      case "hits":
        for (const [step, at] of cmd[1]) {
          player.hit(current!.score, step, at);
          stage?.hit(current!.score, step, at);
        }
        break;
      case "position": player.display.show(() => setBar(cmd[1])); break;
      case "paint": {
        if (!current) break;
        const { words, results, score } = current;
        player.display.show(() => {
          if (updateVocabulary(words)) rows.forEach(row => row.repaint());
          const [, ...rowsToPaint] = cmd;
          for (const index of rowsToPaint) display(index, results[index], score.master);
        });
        break;
      }
      case "inspect": display(cmd[1], frame!.results[cmd[1]], frame!.score.master); break;
      case "error": displayError(cmd[1], cmd[2]); break;
      case "unlock":
      case "start":
        try {
          if (cmd[0] === "unlock") player.unlock();
          else {
            const bus = player.play(current!.score.master);
            stage?.start(bus);
          }
        } catch (error) {
          return audioFailed(error);
        }
        break;
      case "stop":
        notes.reset();
        preview();
        stopMeters();
        player.stop();
        stage?.stop();
        queued = undefined;
        break;
      case "volume": player.setVolume(cmd[1]); break;
    }
  }
}

presets.onchange = () => dispatch("select", { requested: presets.value });
for (const id of ["run", "reset", "play-jam"]) {
  get(id).onclick = () => dispatch(id);
}
for (const id of ["play", "rewind", "prev", "next"]) {
  get(id).onclick = () => dispatch(id, { shown });
}
// While typing, let downbeats update the label behind the field. Leaving
// an untouched field must never jump back to the bar where editing began.
let edited = false;
seek.onfocus = () => {
  edited = false;
  seek.select();
};
seek.oninput = () => { edited = true; };
seek.onkeydown = event => {
  if (event.key !== "Escape" && event.key !== "Enter") return;
  event.preventDefault();
  event.stopPropagation();
  edited = event.key === "Enter";
  if (!edited || seek.reportValidity()) seek.blur();
};
seek.onblur = () => {
  const bar = seek.valueAsNumber;
  if (edited && seek.validity.valid) dispatch("seek", { bar });
  seek.valueAsNumber = shown.bar;
};
get("concert")?.addEventListener("click", () => {
  address.flush();
  location.assign("/concert#" + parameters());
});
const volume = get<HTMLInputElement>("volume");
const syncVolume = () => dispatch("volume", { level: volume.valueAsNumber });
volume.oninput = syncVolume;
syncVolume();
window.addEventListener("pagehide", () => {
  player.stopAudition();
  dispatch("stop", { shown });
});
document.addEventListener("keydown", event => {
  if (picker.open || event.target instanceof Element && event.target.closest(".debugger")) return;
  if (event.target === get("code") && event.key === "Enter" && !event.altKey) return;
  const index = rows.findIndex(row => row?.input === event.target);
  const action = workspace.call<string | undefined>("shortcut", {
    key: event.key, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, index,
  });
  if (!action) return;
  event.preventDefault();
  if (action === "stop") player.stopAudition();
  if (action === "block") runBlock(index);
  else dispatch(action, { shown });
});

function navigate() {
  address.cancel();
  // An edit may still be waiting for its URL update when Back is pressed.
  const previous = changed ? "#" + parameters() : undefined;
  changed = false;
  const params = new URLSearchParams(location.hash.slice(1));
  stage?.navigate(params);
  const supplied = Object.fromEntries([...params].filter(([key, value]) => key.startsWith("v.") && Number.isFinite(+value))
    .map(([key, value]) => [key.slice(2), Number(value)]));
  dispatch("navigate", {
    requested: params.get("preset") ?? "", params: Object.fromEntries(params), hash: location.hash, supplied,
    previous,
  });
}
window.addEventListener("hashchange", navigate);
navigate();
// The notebook is populated after the browser jumps to the fragment.
document.querySelector("#sources:target")?.scrollIntoView();
