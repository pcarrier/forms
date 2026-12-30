import "./sources";
import url from "../wasm/prism.wasm?url";
import { music } from "./prism/music";
import { renderer } from "./prism/renderer";

type Kernel = (...args: number[]) => number[];
type Prism = Record<"run" | "view" | "layout" | "gamepad" | "frame" | "transport", Kernel> & { memory: WebAssembly.Memory };
type Bindings = {
  keys: Record<string, (number | null)[]>;
  order: number[];
  personal: number[];
  commands: Record<string, number>;
};
type Send = (command: number, value?: number, targets?: number) => void;

type Rules = { duel: boolean; ghost: boolean; hold: boolean; preview: number; pieces: "shuffle" | "random" };

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const main = document.querySelector("main")!;
const play = byId<HTMLButtonElement>("play");
const startLevel = byId<HTMLSelectElement>("start-level");
const message = byId("message");
const jump = document.querySelector<HTMLElement>(".jump")!;
const help = byId<HTMLDialogElement>("instructions");
const challenge = byId<HTMLDialogElement>("challenge");
const form = byId<HTMLFormElement>("pause-menu");
const restart = byId<HTMLButtonElement>("restart");
const deal = byId<HTMLButtonElement>("deal");
const seed = byId<HTMLInputElement>("seed");
const soundtrackVolume = volumeControl("music"), effectsVolume = volumeControl("sfx");
const soundControls = [soundtrackVolume, effectsVolume];

function volumeControl(name: "music" | "sfx") {
  const slider = byId<HTMLInputElement>(name + "-volume");
  const state = byId(name + "-state");
  const buttons = document.querySelectorAll(`[data-command="${name}"]`);
  const key = "prism." + name + ".volume";
  // Keep the last nonzero level so mute is reversible, even after a reload.
  let volume = slider.valueAsNumber, enabled = true;
  try {
    const saved = Number(localStorage.getItem(key));
    if (saved > 0 && saved <= 100 && saved % Number(slider.step) === 0) volume = saved;
  } catch { /* Storage is optional. */ }
  function show(on: boolean) {
    enabled = on;
    const label = on ? volume + "%" : "Off";
    if (state.textContent === label) return;
    slider.valueAsNumber = on ? volume : 0;
    state.textContent = label;
    slider.setAttribute("aria-valuetext", label);
    for (const button of buttons) button.setAttribute("aria-pressed", String(on));
  }
  function bind(toggle: () => void) {
    slider.oninput = () => {
      const value = slider.valueAsNumber;
      if (value) {
        volume = value;
        try { localStorage.setItem(key, slider.value); } catch { /* Session only. */ }
      }
      if (!!value !== enabled) toggle();
      else show(enabled);
    };
  }
  return { name, slider, show, bind, gain: () => enabled ? volume / 100 : 0 };
}

function failed(error: unknown) {
  play.disabled = true;
  message.hidden = false;
  message.textContent = error instanceof Error ? error.message : String(error);
}

function makeOpponent() {
  const first = document.querySelector<HTMLElement>(".game")!;
  const second = first.cloneNode(true) as HTMLElement;
  second.querySelectorAll("#start-level, #message, #play").forEach(element => element.remove());
  for (const element of second.querySelectorAll("[id]")) element.id += "-2";
  second.querySelector(".identity strong")!.textContent = "Player 2";
  second.hidden = true;
  first.after(second);
  return [first, second];
}

function unpack(view: number[]) {
  const [refresh, mode, ready, playing, paused, ended, score, rows, level, initial,
    target, canLower, canRaise, empty, pending, attack, music, sfx, landing, cleared, roundSeed] = view;
  return { refresh, mode, ready, playing, paused, ended, score: score >>> 0, rows, level, initial,
    target, canLower, canRaise, empty, pending, attack, music, sfx, landing, cleared, roundSeed: roundSeed >>> 0 };
}
type View = ReturnType<typeof unpack>;

// Keep the Wasm calling convention and byte offsets here. Each vector starts
// with its length and four padding bytes. Only run needs scratch map entries.
function bind(wasm: Prism, root: HTMLElement) {
  const { buffer } = wasm.memory;
  const stateAt = 0, padAt = 640, rectsAt = 1024, scratch = 2048;
  const state = new Uint32Array(buffer, stateAt + 8, 112);
  const history = new Uint32Array(buffer, padAt + 8, 4);
  const rects = new Float64Array(buffer, rectsAt + 8, 32);
  const lengths = new DataView(buffer);
  for (const vector of [state, history, rects]) lengths.setUint32(vector.byteOffset - 8, vector.length, true);
  // Both renderers read the game state followed by eight vec4s from layout.
  const frame = new Float32Array(buffer, state.byteOffset, state.length + rects.length);
  const screen = frame.subarray(state.length);
  const stats = root.querySelectorAll<HTMLOutputElement>(".meters output");
  const incoming = root.querySelector<HTMLOutputElement>(".incoming")!;
  const device = root.querySelector<HTMLElement>(".identity span")!;
  const hold = root.querySelector<HTMLElement>(".held")!;
  const queue = root.querySelector<HTMLElement>(".queue")!;
  const preview = [...root.querySelectorAll<HTMLElement>(".preview > div")];
  const boxes = [root.querySelector(".well")!, ...preview, hold];
  let view: View;

  function configure(rules: Rules) {
    hold.closest("button")!.hidden = !rules.hold;
    queue.hidden = rules.preview === 0;
    queue.style.setProperty("--next", String(rules.preview));
    preview.forEach((box, i) => box.hidden = i >= rules.preview);
  }
  function display(next: View) {
    view = next;
    if (!view.refresh) return;
    const values = [view.score, view.rows, view.level];
    stats.forEach((output, i) => {
      const text = String(values[i]).padStart(i ? 2 : 6, "0");
      if (output.value !== text) output.value = text;
    });
    hold.classList.toggle("empty", !!view.empty);
    incoming.hidden = !view.pending;
    if (view.pending) incoming.value = "↑ " + view.pending;
  }

  function resize() {
    const canvas = document.querySelector("canvas")!;
    [canvas, ...boxes].forEach((element, i) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      rects.set([left, top, width, height], 4 * i);
    });
    screen.set(wasm.layout(0, 0, rectsAt, devicePixelRatio));
    if (canvas.width !== screen[0]) canvas.width = screen[0];
    if (canvas.height !== screen[1]) canvas.height = screen[1];
  }
  function step(command: number, value: number, rules: Rules, fixed?: number) {
    state.set(wasm.run(scratch, 128, stateAt, command, value, fixed ?? 0,
      Number(rules.ghost), rules.preview, Number(rules.pieces === "random"), Number(rules.hold)));
    const next = unpack(wasm.view(0, 0, stateAt, command));
    display(next);
    return next;
  }
  function poll(pad: Gamepad, mode: number, now: number) {
    const buttons = pad.buttons.reduce((bits, button, i) => button.pressed ? bits | 1 << i : bits, 0);
    const result = wasm.gamepad(0, 0, padAt, mode, buttons, pad.axes[0], pad.axes[1], now);
    const mask = result.pop()!;
    history.set(result);
    return mask;
  }
  return { frame, screen, root, device, state, resize, configure, display, step, poll,
    get view() { return view; }, resetPad: () => history.fill(0) };
}

function display(view: View, previous: number, duel: boolean) {
  const { mode, ready, playing, paused, ended, initial, target, canLower, canRaise, roundSeed } = view;
  if (mode !== previous) {
    startLevel.disabled = !ready;
    play.querySelector("span")!.textContent = ["Play", "Pause", "Resume", "Replay"][mode];
    play.classList.toggle("playing", !!playing);
    message.hidden = !ended;
  }
  jump.hidden = !!ended || (duel && !!paused);
  startLevel.value = String(initial);
  if (seed.defaultValue !== String(roundSeed)) {
    seed.defaultValue = String(roundSeed);
    deal.title = "Game options (O) · Seed " + seed.defaultValue;
  }
  if (paused || ready) {
    byId("resume-level").textContent = String(target).padStart(2, "0");
    byId<HTMLButtonElement>("lower").disabled = !canLower;
    byId<HTMLButtonElement>("higher").disabled = !canRaise;
  }
  for (const control of soundControls) control.show(!!view[control.name]);
}

function parseU32(text: string) {
  if (/^\d+$/.test(text) && Number(text) <= 0xffff_ffff) return Number(text);
}

function readRules(params: URLSearchParams | FormData): Rules {
  const count = parseU32(String(params.get("next") ?? ""));
  return {
    duel: params.get("players") === "2",
    ghost: params.get("ghost") !== "0",
    hold: params.get("hold") !== "0",
    preview: count != null && count <= 5 ? count : 5,
    pieces: params.get("pieces") === "random" ? "random" : "shuffle",
  };
}

function ruleParams(rules: Rules, seed?: number) {
  const params = new URLSearchParams();
  if (seed != null) {
    params.set("seed", String(seed));
    params.set("level", startLevel.value);
    if (rules.duel) params.set("players", "2");
  }
  if (!rules.ghost) params.set("ghost", "0");
  if (!rules.hold) params.set("hold", "0");
  if (rules.preview !== 5) params.set("next", String(rules.preview));
  if (rules.pieces === "random") params.set("pieces", rules.pieces);
  return params.toString();
}

function matchLink(rules: Rules, value?: number) {
  const url = new URL(location.href);
  url.hash = value != null ? ruleParams(rules, value) : rules.duel ? "players=2" : "";
  return url;
}

// Only the explicit preference survives a reload. An idle connected pad
// shouldn't hide the touch controls or change the rules in a shared link.
function keyBar(resize: () => void) {
  const bar = document.querySelector<HTMLElement>(".keys")!;
  const setting = form.elements.namedItem("keybar") as RadioNodeList;
  let auto = true, usingPad = false;
  try { auto = localStorage.getItem("prism.keybar") !== "off"; } catch { /* Session only. */ }
  function update(pad = usingPad) {
    usingPad = pad;
    const hidden = usingPad || !auto || main.classList.contains('duel');
    if (bar.hidden === hidden) return;
    bar.hidden = hidden;
    resize();
  }
  update(false);
  window.addEventListener("keydown", () => update(false));
  main.addEventListener("click", event => { if (event.isTrusted) update(false); });
  return {
    update,
    open() { setting.value = auto ? "auto" : "off"; },
    apply() {
      if (auto === (setting.value === "auto")) return;
      auto = setting.value === "auto";
      try { localStorage.setItem("prism.keybar", setting.value); } catch { /* Session only. */ }
      update(usingPad);
    },
  };
}

function optionsControls(
  send: Send, commands: Bindings["commands"],
  bar: ReturnType<typeof keyBar>,
  current: () => { rules: Rules; fixed?: number; hasPad: boolean },
  change: (rules: Rules, value: number | undefined, restart: boolean) => void,
) {
  const copy = byId<HTMLButtonElement>("copy");
  const random = byId<HTMLButtonElement>("random");
  const apply = byId<HTMLButtonElement>("apply");
  const group = (name: string) => form.elements.namedItem(name) as RadioNodeList;
  const selection = () => readRules(new FormData(form));
  let originalLevel: number;
  function validate() {
    const invalid = !!seed.value && parseU32(seed.value) == null;
    const pieces = group("pieces").value;
    const duel = group("players").value === "2";
    const { rules, hasPad } = current();
    const changed = !restart.hidden && (pieces !== rules.pieces || duel !== rules.duel);
    copy.disabled = invalid;
    copy.textContent = "Copy link";
    restart.classList.toggle("changed", changed);
    byId("piece-hint").textContent = changed
      ? "Restart to switch modes. Resume keeps this game."
      : duel && !hasPad ? "Connect a gamepad and press a button."
      : duel ? "Clear 2, 3 or 4 rows to send 1, 2 or 4."
      : pieces === "shuffle" ? "Each bag contains all seven shapes."
      : "Independent draws allow repeats.";
    apply.disabled = !restart.hidden && rules.duel && !hasPad;
    random.textContent = seed.value ? "Auto" : "Fix seed";
    byId("seed-hint").textContent = seed.readOnly ? "Restart to edit the seed."
      : seed.value ? "Replay keeps this seed." : "Auto picks a fresh seed each game.";
    seed.setCustomValidity(invalid ? "Enter a whole number from 0 to 4294967295." : "");
  }
  function open(paused: boolean) {
    const { rules, fixed } = current();
    originalLevel = Number(startLevel.value);
    byId("options-title").textContent = paused ? "Paused" : "Options";
    restart.hidden = !paused;
    apply.textContent = paused ? "Resume" : "Apply";
    group("players").value = rules.duel ? "2" : "1";
    group("ghost").value = String(Number(rules.ghost));
    group("hold").value = String(Number(rules.hold));
    group("next").value = String(rules.preview);
    group("pieces").value = rules.pieces;
    bar.open();
    random.hidden = seed.readOnly = startLevel.disabled;
    seed.value = seed.readOnly || fixed != null ? seed.defaultValue : "";
    seed.placeholder = seed.defaultValue;
    validate();
    challenge.showModal();
    (paused && !jump.hidden ? jump : form.querySelector<HTMLInputElement>(":checked")!).focus();
  }
  deal.onclick = () => {
    deal.blur();
    send(commands.suspend);
    if (!challenge.open) open(false);
  };
  form.oninput = validate;
  random.onclick = () => { seed.value = seed.value ? "" : seed.defaultValue; validate(); };
  function cancel() {
    challenge.close();
    if (!restart.hidden) send(commands.cancel);
    else if (!startLevel.disabled) send(commands["select-level"], originalLevel);
  }
  byId("cancel").onclick = cancel;
  challenge.oncancel = event => { event.preventDefault(); cancel(); };
  copy.onclick = async () => {
    const url = matchLink(selection(), parseU32(seed.value) ?? Number(seed.defaultValue)).href;
    try {
      await navigator.clipboard.writeText(url);
      copy.textContent = "Copied!";
    } catch { window.prompt("Copy this match link", url); }
  };
  restart.onclick = () => {
    bar.apply();
    change(selection(), current().fixed, true);
  };
  form.onsubmit = event => {
    if (apply.disabled) return event.preventDefault();
    bar.apply();
    const next = selection();
    // Resume must never discard a running game or change its piece sequence.
    if (!restart.hidden) {
      next.duel = current().rules.duel;
      next.pieces = current().rules.pieces;
    }
    change(next, seed.readOnly ? current().fixed : parseU32(seed.value), false);
    if (!restart.hidden) send(commands.toggle);
  };
  return { open, cancel, validate };
}

function inputs({ keys, commands }: Bindings, send: Send, resetPad: () => void, cancel: () => void) {
  let visible = true;
  const available = () => visible && !document.hidden && !help.open;
  const previous = commands["previous-setting"], next = commands["next-setting"];
  const shortcuts = new Set([commands.lower, commands.higher, commands.music, commands.sfx, previous, next]);
  for (const control of soundControls) control.bind(() => send(commands[control.name]));

  function adjust(command: number) {
    const rows = [...form.querySelectorAll<HTMLElement>('input[type="range"], .jump:not([hidden]), :checked')];
    const selected = rows.find(row => row === document.activeElement) ?? (jump.hidden ? rows[0] : jump);
    const offset = command === previous || command === commands.lower ? -1 : 1;
    if (command === previous || command === next) {
      rows[(rows.indexOf(selected) + offset + rows.length) % rows.length].focus();
    } else if (selected instanceof HTMLInputElement && selected.type === "range") {
      selected.stepUp(offset);
      selected.dispatchEvent(new Event("input"));
    } else if (selected instanceof HTMLInputElement) {
      const items = [...form.querySelectorAll<HTMLInputElement>(`[name="${selected.name}"]`)];
      const item = items[(items.indexOf(selected) + offset + items.length) % items.length];
      item.click();
      item.focus();
    } else send(command);
  }
  function press(command: number, targets = 0) {
    if (challenge.open) {
      if (command === commands.toggle || command === commands.options) form.requestSubmit();
      else if (command === commands.counterclockwise) cancel();
      else if (command === commands.restart && !restart.hidden) restart.click();
      else if (command === commands.music || command === commands.sfx) send(command);
      else if (shortcuts.has(command)) adjust(command);
    } else if (command === commands.options) deal.click();
    else send(command, 0, targets);
  }
  const keycaps = new Map<number, HTMLButtonElement>();
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-command]")) {
    const command = commands[button.dataset.command!];
    if (button.closest(".keys")) keycaps.set(command, button);
    button.onclick = () => {
      button.blur();
      send(command);
    };
  }
  startLevel.onchange = () => send(commands["select-level"], Number(startLevel.value));
  window.onkeydown = event => {
    const focus = document.activeElement;
    if (!available() || focus === seed || event.altKey || event.metaKey || event.ctrlKey ||
        focus?.closest(".sources, select")) return;
    const code = event.key.toLowerCase() === "m" ? "m" : event.code;
    const command = keys[code]?.[Number(event.repeat) + (challenge.open ? 2 : 0)];
    if (challenge.open && (command === commands.suspend || command === commands.counterclockwise)) return;
    if (command == null || (!shortcuts.has(command) && focus?.closest("header, button"))) return;
    event.preventDefault();
    if (!command) return;
    press(command);
    if (!challenge.open) keycaps.get(command)?.classList.add("pressed");
  };
  window.onkeyup = event => {
    const command = keys[event.code]?.[0];
    if (command) keycaps.get(command)?.classList.remove("pressed");
  };

  function pause() {
    send(commands.suspend);
    resetPad();
    for (const key of keycaps.values()) key.classList.remove("pressed");
  }
  window.onblur = pause;
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 0.5;
    if (!visible) pause();
  }, { threshold: 0.5 }).observe(main);
  const info = byId("info");
  info.onclick = () => {
    pause();
    info.blur();
    help.showModal();
  };
  return { visible: () => visible, available, press };
}

async function start() {
  const { module, instance } = await WebAssembly.instantiateStreaming(fetch(url));
  const wasm = instance.exports as Prism;
  const section = (name: string) => new TextDecoder().decode(WebAssembly.Module.customSections(module, "prism." + name)[0]);
  const bindings: Bindings = JSON.parse(section("controls"));
  const { order, commands } = bindings;
  const games = makeOpponent().map((root, i) => bind(i ? new WebAssembly.Instance(module).exports as Prism : wasm, root));
  const [first, second] = games;
  function resetPads() { for (const game of games) game.resetPad(); }
  let padIds: number[] = [];
  let rules: Rules, fixed: number | undefined;
  let preferences = "";
  try { preferences = localStorage.getItem("prism.options") ?? ""; } catch { /* Session only. */ }
  let mode = -1, dirty = true, initial = 1;

  function resize() {
    first.resize();
    if (rules?.duel) second.resize();
    dirty = true;
  }
  const bar = keyBar(resize);
  new ResizeObserver(resize).observe(main);
  resize();
  const draw = await renderer(games.map(game => game.frame), section, failed);
  const soundtrack = music(wasm.memory, wasm.transport, () => section("music"), error => {
    console.warn("Prism audio unavailable", error);
    send(commands.silence);
  });
  window.addEventListener("keydown", soundtrack.unlock);
  window.addEventListener("pointerup", soundtrack.unlock);
  window.addEventListener("touchend", soundtrack.unlock, { passive: true });

  function result() {
    const { ended: left, score: a } = first.view, { ended: right, score: b } = second.view;
    message.querySelector("h2")!.textContent = left && right ? "Draw" : left ? "Player 2 wins" : "Player 1 wins";
    const scores = message.querySelector<HTMLElement>(".result")!;
    scores.textContent = `P1  ${a}   ·   P2  ${b}`;
    scores.hidden = false;
    for (const game of games) if (!game.view.ended) game.step(commands.finish, 0, rules);
  }

  // The target bits select boards for piece actions. Timing, menu and audio
  // commands always apply to the whole match.
  function send(command: number, value = 0, targets = 0, dealSeed = fixed) {
    dirty = true;
    const personal = bindings.personal.includes(command);
    const fresh = command === commands.restart || (command === commands.toggle && mode === 3);
    if (rules.duel && !padIds.length && (command === commands.toggle || command === commands.cancel)) return;
    if (personal) {
      if (command === commands.hold && !rules.hold) return;
      // Only a single connected pad leaves a board for keyboard input.
      if (rules.duel && !targets && padIds.length !== 1) return;
      if (!targets) targets = 1;
      if (rules.duel && mode === 0) send(commands.toggle);
    }
    if (fresh && dealSeed == null) dealSeed = Math.random() * 2 ** 32;
    const a = !personal || targets & 1 ? first.step(command, value, rules, dealSeed) : undefined;
    let b: View | undefined;
    if (rules.duel) {
      if (fresh) {
        // Start from the same deal, including the chosen level and automatic seed.
        second.state.set(first.state);
        second.display(first.view);
      } else if (!personal || targets & 2) {
        b = second.step(command, value, rules);
      }
      if (mode === 1 && (first.view.ended || second.view.ended)) result();
      else {
        const net = (a?.attack ?? 0) - (b?.attack ?? 0);
        if (net) (net > 0 ? second : first).step(commands.garbage, Math.abs(net), rules);
      }
    }
    if (!a?.refresh && !b?.refresh) return;
    const update = first.view;
    display(update, mode, rules.duel);
    if (update.paused && !challenge.open) menu.open(true);
    else if (!update.paused && challenge.open && (mode !== update.mode || fresh)) challenge.close();
    mode = update.mode;
    if (fixed != null && initial !== update.initial) history.replaceState(history.state, "", matchLink(rules, fixed));
    initial = update.initial;
    if (command === commands.music || command === commands.sfx) {
      try {
        for (const { name } of soundControls) localStorage.setItem("prism." + name, update[name] ? "on" : "off");
      } catch { /* Session only. */ }
    }
    soundtrack.play(update.playing * soundtrackVolume.gain(), update.playing * effectsVolume.gain());
    for (const event of [a, b]) {
      if (event && (event.landing >= 0 || event.cleared)) soundtrack.land(event.landing, event.cleared);
    }
  }
  function configure(next: Rules, value?: number) {
    const switchMode = rules?.duel !== next.duel;
    const layout = switchMode || rules.preview !== next.preview || rules.hold !== next.hold;
    rules = next;
    fixed = value;
    deal.classList.toggle("fixed", fixed != null);
    if (switchMode) {
      main.classList.toggle("duel", next.duel);
      second.root.hidden = !next.duel;
      if (next.duel) byId("pad-prompt").after(play);
      else first.root.append(play);
      message.querySelector("h2")!.textContent = "Game over";
      message.querySelector<HTMLElement>(".result")!.hidden = true;
      showDevices();
      bar.update();
    }
    if (layout) {
      for (const game of games) game.configure(rules);
      resize();
    }
  }
  function loadMatch() {
    const params = new URLSearchParams(location.hash.slice(1));
    const value = parseU32(params.get("seed") ?? "");
    // A shared deal specifies all rules, including defaults omitted from its URL.
    const next = readRules(value == null ? new URLSearchParams(preferences) : params);
    next.duel = params.get("players") === "2";
    configure(next, value);
    send(commands.restart);
    if (fixed == null) return;
    const level = parseU32(params.get("level") ?? "");
    send(commands["select-level"], level && level <= startLevel.length ? level : 1);
  }
  const menu = optionsControls(send, commands, bar, () => ({ rules, fixed, hasPad: !!padIds.length }), (next, value, fresh) => {
    const redeal = value !== fixed || next.pieces !== rules.pieces || next.duel !== rules.duel;
    const params = ruleParams(next);
    if (params !== ruleParams(rules)) {
      preferences = params;
      try { localStorage.setItem("prism.options", preferences); } catch { /* Session only. */ }
    } else if (!redeal && !fresh) return;
    configure(next, value);
    // Keep an automatic deal reproducible when copying a new set of rules.
    if (redeal) send(commands.restart, 0, 0, value ?? Number(seed.defaultValue));
    else send(fresh ? commands.restart : commands.options);
    history.replaceState(history.state, "", matchLink(rules, fixed));
  });
  loadMatch();
  window.addEventListener("hashchange", () => {
    const params = new URLSearchParams(location.hash.slice(1));
    if (fixed != null || params.has("seed") || rules.duel !== (params.get("players") === "2")) loadMatch();
  });
  try {
    // The original mute switch covered both channels.
    const music = localStorage.getItem("prism.music");
    const sfx = localStorage.getItem("prism.sfx") ?? music;
    if (music === "off") send(sfx === "off" ? commands.silence : commands.music);
    else if (sfx === "off") send(commands.sfx);
  } catch { /* Storage is optional. */ }
  const input = inputs(bindings, send, resetPads, menu.cancel);
  play.disabled = false;

  function showDevices() {
    const waiting = rules.duel && !padIds.length;
    play.hidden = waiting;
    byId("pad-prompt").hidden = !waiting;
    first.device.textContent = padIds.length === 2 ? "Pad 1" : "Keyboard";
    second.device.textContent = waiting ? "Waiting…" : "Pad " + padIds.length;
    games.forEach((game, i) => {
      const button = game.root.querySelector<HTMLButtonElement>(".hold")!;
      const pad = rules.duel && (i === 1 || padIds.length === 2);
      button.disabled = pad;
      button.querySelector("kbd")!.textContent = pad ? "LT/RT" : "C";
      button.setAttribute("aria-label", pad ? "Hold piece, either trigger" : "Hold piece, C");
    });
    if (challenge.open) menu.validate();
  }
  function poll(time: number) {
    if (!input.available()) return;
    const pads = Array.from(navigator.getGamepads()).filter((pad): pad is Gamepad => !!pad)
      .slice(0, rules.duel ? 2 : 1);
    // Keep button history with the physical pad when switching to Versus.
    const single = rules.duel && pads.length === 1;
    const changed = padIds.some((id, i) => pads[i]?.index !== id) || pads.length !== padIds.length;
    const reassigned = changed && rules.duel && mode === 1 && padIds.length > 0;
    if (changed) {
      padIds = pads.map(pad => pad.index);
      showDevices();
      resize();
      resetPads();
      if (reassigned) send(commands.suspend);
      if (!pads.length) bar.update(false);
    }
    if (!pads.length) return;
    const inMenu = challenge.open;
    const state = inMenu ? 2 : mode;
    const one = first.poll(pads[0], state, time);
    const two = pads[1] ? second.poll(pads[1], state, time) : 0;
    if (reassigned || !(one | two)) return;
    bar.update(true);
    for (const command of order) {
      const bit = 1 << command;
      if (!((one | two) & bit)) continue;
      const targets = (one & bit ? 1 : 0) | (two & bit ? 2 : 0);
      input.press(command, single ? 2 : targets);
      if (challenge.open !== inMenu || mode === 3) break;
    }
  }

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let previous = 0, rendered = 0;
  function animate(now: number) {
    const time = Math.round(now);
    poll(time);
    const [elapsed, paint, seconds] = wasm.frame(0, 0, mode, time, previous, rendered, Number(dirty), Number(reduced.matches));
    if (input.visible() && paint) {
      if (elapsed >= 0) send(commands.pulse, elapsed);
      first.screen[2] = second.screen[2] = seconds;
      draw(rules.duel ? 2 : 1);
      rendered = time;
      dirty = false;
    }
    previous = time;
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

start().catch(failed);
