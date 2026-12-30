import url from "../wasm/prism.wasm?url";
import { music } from "./prism/music";
import { renderer } from "./prism/renderer";

type Kernel = (...args: number[]) => number[];
type Prism = Parameters<typeof music>[0] & Record<"gamepad" | "buttons" | "devices" | "dispatch" | "events" | "frame" |
  "layout" | "viewport" | "view" | "menu" | "panel" | "settings" | "link" | "decimal" | "volume", Kernel>;
type Controls = {
  keys: Record<string, (number | null)[]>;
  commands: Record<string, number>;
  shortcuts: number[];
  fields: [string, number, string[]][];
  labels: Record<string, string[]>;
};

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => byId<HTMLButtonElement>(id);
const main = document.querySelector("main")!;
const play = button("play"), deal = button("deal"), restart = button("restart"), copy = button("copy");
const level = byId<HTMLSelectElement>("start-level"), seed = byId<HTMLInputElement>("seed");
const message = byId("message"), jump = document.querySelector<HTMLElement>(".jump")!;
const help = byId<HTMLDialogElement>("instructions"), dialog = byId<HTMLDialogElement>("challenge");
const form = byId<HTMLFormElement>("pause-menu");

function failed(error: unknown) {
  play.disabled = true;
  message.hidden = false;
  message.textContent = error instanceof Error ? error.message : String(error);
}

function preference(name: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem("prism." + name);
    localStorage.setItem("prism." + name, value);
  } catch { /* Storage is optional. */ }
}

async function start() {
  const { module, instance } = await WebAssembly.instantiateStreaming(fetch(url));
  const wasm = instance.exports as Prism;
  const section = (name: string) => new TextDecoder().decode(WebAssembly.Module.customSections(module, "prism." + name)[0]);
  const { commands: cmd, keys, fields, labels, shortcuts }: Controls = JSON.parse(section("controls"));
  const { buffer } = wasm.memory;
  // Typed vectors start with a length and four bytes of padding. Each board
  // has a 1 KiB slot. Scratch maps, the song table and text live beyond them.
  function words(address: number, length: number) {
    new DataView(buffer).setUint32(address, length, true);
    return new Uint32Array(buffer, address + 8, length);
  }
  const rectangles = 2048, active = 2560, proposed = 2624, digits = 32768;
  const rects = new Float64Array(buffer, rectangles + 8, 32);
  new DataView(buffer).setUint32(rectangles, rects.length, true);
  const rules = words(active, 8), draft = words(proposed, 9);
  const entropy = () => Math.random() * 2 ** 32;
  const unpad = (text: string) => text.replace(/^0+(?=\d)/, "");
  function decimal(text: string) {
    // Keep pasted text inside the reserved half-page, even for long URLs.
    const limit = (buffer.byteLength - digits - 8) / 4;
    if (text.length > limit) text = unpad(text);
    if (text.length > limit) text = "\0";
    const units = words(digits, text.length);
    for (let i = 0; i < units.length; i++) units[i] = text.charCodeAt(i);
    return wasm.decimal(0, 0, digits);
  }
  const first = document.querySelector<HTMLElement>(".game")!;
  const second = first.cloneNode(true) as HTMLElement;
  second.querySelectorAll("#start-level, #message, #play").forEach(element => element.remove());
  for (const element of second.querySelectorAll("[id]")) element.id += "-2";
  second.querySelector(".identity strong")!.textContent = "Player 2";
  second.hidden = true;
  first.after(second);

  const boards = [first, second].map((root, index) => {
    const address = index * 1024, pad = address + 640;
    const state = words(address, 112), history = words(pad, 4);
    const frame = new Float32Array(buffer, state.byteOffset, state.length + rects.length);
    const screen = frame.subarray(state.length);
    const hold = root.querySelector<HTMLButtonElement>(".hold")!, held = root.querySelector<HTMLElement>(".held")!;
    const queue = root.querySelector<HTMLElement>(".queue")!;
    const preview = [...root.querySelectorAll<HTMLElement>(".preview > div")];
    const stats = root.querySelectorAll<HTMLOutputElement>(".meters output");
    const incoming = root.querySelector<HTMLOutputElement>(".incoming")!;
    const boxes = [root.querySelector(".well")!, ...preview, held];
    function resize() {
      const canvas = document.querySelector("canvas")!;
      [canvas, ...boxes].forEach((box, i) => {
        const { left, top, width, height } = box.getBoundingClientRect();
        rects.set([left, top, width, height], 4 * i);
      });
      screen.set(wasm.layout(0, 0, rectangles, devicePixelRatio));
      if (canvas.width !== screen[0]) canvas.width = screen[0];
      if (canvas.height !== screen[1]) canvas.height = screen[1];
    }
    function configure(device: number) {
      root.querySelector(".identity span")!.textContent = labels.pad[device];
      hold.disabled = !!device;
      hold.querySelector("kbd")!.textContent = labels.hold[+!!device];
      hold.setAttribute("aria-label", labels.holdLabel[+!!device]);
      hold.hidden = !rules[2];
      queue.hidden = !rules[3];
      queue.style.setProperty("--next", String(rules[3]));
      preview.forEach((box, i) => box.hidden = i >= rules[3]);
    }
    function display(view: number[]) {
      stats.forEach((output, i) => {
        const text = String(view[6 + i] >>> 0).padStart(i ? 2 : 6, "0");
        if (output.value !== text) output.value = text;
      });
      held.classList.toggle("empty", !!view[13]);
      incoming.hidden = !view[16];
      if (view[16]) incoming.value = "↑ " + view[16];
    }
    function poll(device: Gamepad, mode: number, now: number) {
      const bits = device.buttons.reduce((n, b, i) => b.pressed ? n | 1 << i : n, 0);
      const result = wasm.gamepad(0, 0, pad, mode, bits, device.axes[0], device.axes[1], now);
      const mask = result.pop()!;
      history.set(result);
      return mask;
    }
    return { address, history, frame, screen, resize, configure, display, poll };
  });
  const [a, b] = boards;
  let mode = -1, pads = 0, players = 1, dirty = true, usingPad = false;
  function resize() {
    a.resize();
    if (!second.hidden) b.resize();
    dirty = true;
  }
  new ResizeObserver(resize).observe(main);
  resize();
  const draw = await renderer(boards.map(board => board.frame), section, failed, wasm.viewport);
  const sound = music(wasm, () => section("music"), error => {
    console.warn("Prism audio unavailable", error);
    send(cmd.silence);
  });
  window.addEventListener("keydown", sound.unlock);
  window.addEventListener("pointerup", sound.unlock);
  window.addEventListener("touchend", sound.unlock, { passive: true });

  const channels = ["music", "sfx"].map(name => {
    const slider = byId<HTMLInputElement>(name + "-volume"), state = byId(name + "-state");
    const buttons = document.querySelectorAll(`[data-command="${name}"]`);
    const key = name + ".volume";
    let [volume] = wasm.volume(0, 0, slider.valueAsNumber, decimal(preference(key) ?? "")[1], 1, 1);
    let enabled = 1;
    slider.oninput = () => {
      const [remember, , toggle] = wasm.volume(0, 0, volume, slider.valueAsNumber, enabled, 0);
      if (remember !== volume) preference(key, String(remember));
      volume = remember;
      if (toggle) send(cmd[name]);
      else show(enabled);
    };
    function show(on: number) {
      enabled = on;
      const label = on ? volume + "%" : "Off";
      if (state.textContent !== label) {
        slider.valueAsNumber = on * volume;
        state.textContent = label;
        slider.setAttribute("aria-valuetext", label);
        for (const button of buttons) button.setAttribute("aria-pressed", String(!!on));
      }
      return on * volume / 100;
    }
    return { name, show };
  });

  // One dispatch applies both inputs and resolves simultaneous locks in Wasm.
  let published = 1, cancelCommand = cmd.cancel;
  function send(command: number, value = 0, targets = 0, dealSeed = entropy()) {
    const [left, right, winner] = wasm.dispatch(a.address, b.address, active, command, value, targets, pads, dealSeed);
    const view = wasm.view(0, 0, a.address, left);
    const other = players === 2 ? wasm.view(0, 0, b.address, right) : undefined;
    if (!view[0] && !other?.[0]) return;
    a.display(view);
    if (other) b.display(other);
    dirty = true;
    const [open, close, publish, persist, cancel] = wasm.events(0, 0, active, a.address, command, mode, published, +dialog.open);
    const [, status, ready, playing, , ended, , , , initial, target, lower, higher] = view;
    if (mode !== status) {
      mode = status;
      level.disabled = !ready;
      play.querySelector("span")!.textContent = labels.play[mode];
      play.classList.toggle("playing", !!playing);
      message.hidden = !ended;
      message.querySelector("h2")!.textContent = labels.result[winner];
      const result = message.querySelector<HTMLElement>(".result")!;
      result.hidden = !winner;
      if (winner) result.textContent = `P1 ${byId("score").textContent} · P2 ${byId("score-2").textContent}`;
    }
    published = initial;
    level.value = String(initial);
    if (publish) updateLink();
    const round = String(view[22] >>> 0);
    if (seed.defaultValue !== round) {
      seed.defaultValue = round;
      deal.title = "Game options (O) · Seed " + round;
    }
    byId("resume-level").textContent = String(target).padStart(2, "0");
    button("lower").disabled = !lower;
    button("higher").disabled = !higher;
    if (close) dialog.close();
    if (open) {
      cancelCommand = cancel;
      openMenu();
    }
    const [song, sfx] = channels.map(({ name, show }, i) => {
      const on = view[18 + i];
      if (persist) preference(name, on ? "on" : "off");
      return show(on);
    });
    sound.play(playing * song, playing * sfx);
    for (const event of [view, other]) if (event && event[14] >= 0) sound.land(event[14], event[15]);
  }

  // The field vocabulary and defaults travel in the module. The browser
  // translates strings at the form, URL and storage boundaries.
  function read(into: Uint32Array, data: FormData | URLSearchParams) {
    fields.forEach(([name, fallback, items], i) => {
      const raw = String(data.get(name));
      const value = items.indexOf(name === "next" ? unpad(raw) : raw);
      into[i] = value < 0 ? fallback : value;
    });
  }
  function params(address: number, action: number) {
    const [pinned, seed, initial, ...values] = wasm.link(0, 0, address, a.address, action);
    const result = new URLSearchParams();
    if (pinned) {
      result.set("seed", String(seed >>> 0));
      result.set("level", String(initial));
    }
    values.forEach((value, i) => {
      const [name, fallback, items] = fields[i];
      if (value >= 0 && value !== fallback) result.set(name, items[value]);
    });
    return result;
  }
  function updateLink() {
    const url = new URL(location.href);
    url.hash = params(active, cmd.address).toString();
    history.replaceState(history.state, "", url);
  }
  let saved = new URLSearchParams(preference("options") ?? "");
  saved.set("keybar", preference("keybar") ?? "");
  function load() {
    const hash = new URLSearchParams(location.hash.slice(1));
    read(rules, saved);
    read(draft, hash);
    draft.set(decimal(hash.get("seed") ?? ""), 6);
    draft[8] = decimal(hash.get("level") ?? "")[1];
    commit(cmd["load-match"]);
  }
  function commit(action: number) {
    const result = wasm.settings(0, 0, active, proposed, a.address, action, entropy());
    rules.set(result.slice(0, rules.length));
    const [command, selected, start, save] = result.slice(rules.length);
    dialog.close();
    project(true);
    send(command, 0, 0, selected);
    if (start) send(cmd["select-level"], start);
    if (action === cmd["load-match"]) return;
    const bar = fields[5][2][rules[5]];
    if (bar !== saved.get("keybar")) preference("keybar", bar);
    if (save) {
      saved = params(active, cmd["save-rules"]);
      preference("options", saved.toString());
    }
    saved.set("keybar", bar);
    if (save || command === cmd.restart) updateLink();
  }

  const keyBar = document.querySelector<HTMLElement>(".keys")!;
  function project(layout = false, opening = false) {
    const [count, waiting, hideKeys, device1, device2, hideLevel, paused, locked, disabled,
      changed, invalid, seeded, hint, pieces, showSeed] = wasm.panel(0, 0, active, proposed, a.address, pads, +usingPad);
    if (layout) {
      if (players !== count) {
        players = count;
        second.hidden = players === 1;
        main.classList.toggle("duel", !second.hidden);
        if (second.hidden) first.append(play);
        else byId("pad-prompt").after(play);
      }
      play.hidden = !!waiting;
      byId("pad-prompt").hidden = !waiting;
      a.configure(device1);
      b.configure(device2);
    }
    if (layout || keyBar.hidden !== !!hideKeys) {
      keyBar.hidden = !!hideKeys;
      resize();
    }
    if (opening) {
      fields.forEach(([name, , items], i) => (form.elements.namedItem(name) as RadioNodeList).value = items[rules[i]]);
      seed.value = showSeed ? seed.defaultValue : "";
      seed.placeholder = seed.defaultValue;
      byId("options-title").textContent = labels.title[paused];
      button("apply").textContent = labels.apply[paused];
      restart.hidden = !paused;
      jump.hidden = !!hideLevel;
      button("random").hidden = seed.readOnly = !!locked;
      dialog.showModal();
      (paused && !jump.hidden ? jump : form.querySelector<HTMLInputElement>(":checked")!).focus();
    }
    if (dialog.open) {
      button("apply").disabled = !!disabled;
      copy.disabled = !!invalid;
      copy.textContent = "Copy link";
      restart.classList.toggle("changed", !!changed);
      byId("piece-hint").textContent = labels.pieces[pieces];
      button("random").textContent = labels.random[seeded];
      byId("seed-hint").textContent = labels.seed[hint];
      seed.setCustomValidity(labels.invalid[invalid]);
    }
    deal.classList.toggle("fixed", !!rules[6]);
  }
  let originalLevel = 1;
  function openMenu() {
    originalLevel = Number(level.value);
    draft.set(rules);
    project(false, true);
  }
  function closeMenu() {
    dialog.close();
    send(cancelCommand, originalLevel);
  }
  function edit() {
    read(draft, new FormData(form));
    draft.set(decimal(seed.value), 6);
    project();
  }
  form.oninput = edit;
  form.onsubmit = event => {
    event.preventDefault();
    if (!button("apply").disabled) commit(cmd.apply);
  };
  restart.onclick = () => commit(cmd.restart);
  button("cancel").onclick = closeMenu;
  dialog.oncancel = event => { event.preventDefault(); closeMenu(); };
  button("random").onclick = () => { seed.value = seed.value ? "" : seed.defaultValue; edit(); };
  copy.onclick = async () => {
    const url = new URL(location.href);
    url.hash = params(proposed, cmd["share-link"]).toString();
    try { await navigator.clipboard.writeText(url.href); copy.textContent = "Copied!"; }
    catch { window.prompt("Copy this match link", url.href); }
  };

  let visible = true;
  const available = () => visible && !document.hidden && !help.open;
  function press(key: number, targets = 0) {
    if (!dialog.open) return send(key, 0, targets);
    const rows = [...form.querySelectorAll<HTMLElement>('input[type="range"], .jump:not([hidden]), :checked')];
    const row = rows.find(item => item === document.activeElement) ?? (jump.hidden ? rows[0] : jump);
    const choices = row instanceof HTMLInputElement && row.name
      ? [...form.querySelectorAll<HTMLInputElement>(`[name="${row.name}"]`)] : [];
    const [command, index, item, step] = wasm.menu(0, 0, key, mode, rows.indexOf(row), rows.length,
      choices.indexOf(row as HTMLInputElement), row === jump ? 1 : choices.length);
    if (command === cmd.apply) form.requestSubmit();
    else if (command === cmd.cancel) closeMenu();
    else if (command === cmd.restart) restart.click();
    else if (command === cmd.navigate) {
      if (!step) rows[index].focus();
      else if (choices.length) { choices[item].click(); choices[item].focus(); }
      else { (row as HTMLInputElement).stepUp(step); row.dispatchEvent(new Event("input", { bubbles: true })); }
    } else if (command !== cmd.skip) send(command);
  }
  deal.onclick = () => {
    deal.blur();
    send(cmd.options);
  };
  level.onchange = () => send(cmd["select-level"], Number(level.value));
  const caps = new Map<number, HTMLButtonElement>();
  for (const element of document.querySelectorAll<HTMLButtonElement>("[data-command]")) {
    const command = cmd[element.dataset.command!];
    if (element.closest(".keys")) caps.set(command, element);
    element.onclick = () => { element.blur(); send(command); };
  }
  function controller(active: boolean) {
    if (usingPad === active) return;
    usingPad = active;
    project();
  }
  main.addEventListener("click", event => { if (event.isTrusted) controller(false); });
  window.onkeydown = event => {
    controller(false);
    const focus = document.activeElement;
    if (!available() || focus === seed || event.altKey || event.metaKey || event.ctrlKey ||
        focus?.closest("select")) return;
    const code = event.key.toLowerCase() === "m" ? "m" : event.code;
    const command = keys[code]?.[+event.repeat + 2 * +dialog.open];
    if (command == null || (!shortcuts.includes(command) && focus?.closest("header, button"))) return;
    event.preventDefault();
    if (!command) return;
    press(command);
    if (!dialog.open) caps.get(command)?.classList.add("pressed");
  };
  window.onkeyup = event => caps.get(keys[event.code]?.[0] ?? 0)?.classList.remove("pressed");
  function reset() { for (const board of boards) board.history.fill(0); }
  function pause() {
    send(cmd.suspend);
    reset();
    for (const cap of caps.values()) cap.classList.remove("pressed");
  }
  window.onblur = pause;
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 0.5;
    if (!visible) pause();
  }, { threshold: 0.5 }).observe(main);
  button("info").onclick = () => { pause(); button("info").blur(); help.showModal(); };

  load();
  window.addEventListener("hashchange", () => {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (rules[6] || hash.has("seed") || !!rules[0] !== (hash.get("players") === "2")) load();
  });
  // Read both before a toggle writes them back. Older saves have a single switch.
  const song = preference("music"), effects = preference("sfx") ?? song;
  if (song === "off") send(effects === "off" ? cmd.silence : cmd.music);
  else if (effects === "off") send(cmd.sfx);
  play.disabled = false;
  let pad1 = 0, pad2 = 0;
  function poll(time: number) {
    if (!available()) return;
    const devices = Array.from(navigator.getGamepads()).filter((pad): pad is Gamepad => !!pad);
    const opened = +dialog.open;
    const [one, two, count, changed, suspend, polling] = wasm.devices(0, 0, pad1, pad2,
      (devices[0]?.index ?? -1) + 1, (devices[1]?.index ?? -1) + 1, rules[0], mode, opened);
    if (changed) {
      pad1 = one; pad2 = two; pads = count;
      reset();
      if (!pads) usingPad = false;
      project(true);
      if (suspend) send(cmd.suspend);
    }
    if (!pads) return;
    const left = a.poll(devices[0], polling, time);
    const right = two ? b.poll(devices[1], polling, time) : 0;
    if (suspend || !(left | right)) return;
    controller(true);
    let previous = 0;
    for (;;) {
      const [command, targets] = wasm.buttons(0, 0, left, right, previous, mode, opened, +dialog.open);
      if (!command) break;
      press(command, targets);
      previous = command;
    }
  }

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let previous = 0, rendered = 0;
  function animate(now: number) {
    const time = Math.round(now);
    poll(time);
    const [elapsed, paint, seconds] = wasm.frame(0, 0, mode, time, previous, rendered, +dirty, +reduced.matches);
    if (visible && paint) {
      if (elapsed >= 0) send(cmd.pulse, elapsed);
      a.screen[2] = b.screen[2] = seconds;
      draw(players);
      rendered = time;
      dirty = false;
    }
    previous = time;
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

start().catch(failed);
