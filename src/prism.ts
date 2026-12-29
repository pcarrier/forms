import "./sources";
import url from "../wasm/prism.wasm?url";
import { music } from "./prism/music";
import { renderer } from "./prism/renderer";

type Kernel = (...args: number[]) => number[];
type Prism = Record<"run" | "view" | "layout" | "gamepad" | "frame" | "transport", Kernel> & { memory: WebAssembly.Memory };
type Bindings = {
  keys: Record<string, (number | null)[]>;
  order: number[];
  commands: Record<string, number>;
};
type Send = (command: number, value?: number) => void;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const main = document.querySelector("main")!;
const play = byId<HTMLButtonElement>("play");
const startLevel = byId<HTMLSelectElement>("start-level");
const message = byId("message");
const pauseMenu = byId("pause-menu");
const hold = byId("hold");
const help = document.querySelector("dialog")!;
const stats = document.querySelectorAll<HTMLOutputElement>(".meters output");
const musicButtons = document.querySelectorAll('[data-command="music"]');

function failed(error: unknown) {
  play.disabled = true;
  message.hidden = false;
  message.textContent = error instanceof Error ? error.message : String(error);
}

// Keep the Wasm calling convention and byte offsets here. Each vector starts
// with its length and four padding bytes. Only run needs scratch map entries.
function bind(wasm: Prism) {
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
  const boxes = [byId("board"), ...document.querySelectorAll("#preview > div"), hold];

  function resize() {
    const canvas = document.querySelector("canvas")!;
    [canvas, ...boxes].forEach((element, i) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      rects.set([left, top, width, height], 4 * i);
    });
    screen.set(wasm.layout(0, 0, rectsAt, devicePixelRatio));
    canvas.width = screen[0];
    canvas.height = screen[1];
  }
  function step(command: number, value: number) {
    state.set(wasm.run(scratch, 128, stateAt, command, value, performance.now() * 1000));
    return wasm.view(0, 0, stateAt, command);
  }
  function poll(pad: Gamepad, mode: number, now: number) {
    const buttons = pad.buttons.reduce((bits, button, i) => button.pressed ? bits | 1 << i : bits, 0);
    const result = wasm.gamepad(0, 0, padAt, mode, buttons, pad.axes[0], pad.axes[1], now);
    const mask = result.pop()!;
    history.set(result);
    return mask;
  }
  return { frame, screen, resize, step, poll, resetPad: () => history.fill(0) };
}

function display(view: number[], previous: number) {
  const [refresh, mode, ready, playing, paused, ended, score, rows, level, initial,
    target, canLower, canRaise, empty, enabled, sound] = view;
  if (!refresh) return;
  if (mode !== previous) {
    startLevel.disabled = !ready;
    play.querySelector("span")!.textContent = ["Play", "Pause", "Resume", "Replay"][mode];
    play.classList.toggle("playing", !!playing);
    message.hidden = !(paused || ended);
    message.querySelector("h2")!.textContent = ended ? "Game over" : "Paused";
    pauseMenu.hidden = !paused;
  }
  startLevel.value = String(initial);
  const values = [score >>> 0, rows, level];
  stats.forEach((output, i) => {
    const text = String(values[i]).padStart(i ? 2 : 6, "0");
    if (output.value !== text) output.value = text;
  });
  hold.classList.toggle("empty", !!empty);
  if (paused) {
    byId("resume-level").textContent = String(target).padStart(2, "0");
    byId<HTMLButtonElement>("lower").disabled = !canLower;
    byId<HTMLButtonElement>("higher").disabled = !canRaise;
  }
  byId("music-state").textContent = enabled ? "On" : "Off";
  for (const button of musicButtons) button.setAttribute("aria-pressed", String(!!enabled));
  return { mode, enabled, sound };
}

function inputs({ keys, commands }: Bindings, send: Send, resetPad: () => void) {
  let visible = true;
  const shortcuts = new Set([commands.lower, commands.higher, commands.music]);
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
    if (!visible || event.altKey || event.metaKey || event.ctrlKey || help.open ||
        focus?.closest(".sources, select")) return;
    const command = keys[event.code]?.[Number(event.repeat) + (pauseMenu.hidden ? 0 : 2)];
    if (command == null || (!shortcuts.has(command) && focus?.closest("header, button"))) return;
    event.preventDefault();
    if (!command) return;
    send(command);
    keycaps.get(command)?.classList.add("pressed");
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
  return () => visible;
}

async function start() {
  const { module, instance } = await WebAssembly.instantiateStreaming(fetch(url));
  const wasm = instance.exports as Prism;
  const section = (name: string) => new TextDecoder().decode(WebAssembly.Module.customSections(module, "prism." + name)[0]);
  const bindings: Bindings = JSON.parse(section("controls"));
  const { order, commands } = bindings;
  const game = bind(wasm);
  let mode = -1, audible = 0, dirty = true;

  game.resize();
  new ResizeObserver(() => { game.resize(); dirty = true; }).observe(main);
  const draw = await renderer(game.frame, section, failed);
  const soundtrack = music(wasm.memory, wasm.transport, () => section("music"), error => {
    console.warn("Prism music unavailable", error);
    send(commands.silence);
  });
  window.addEventListener("keydown", soundtrack.unlock);
  window.addEventListener("pointerup", soundtrack.unlock);

  function send(command: number, value = 0) {
    dirty = true;
    const update = display(game.step(command, value), mode);
    if (!update) return;
    mode = update.mode;
    if (command === commands.music) {
      try { localStorage.setItem("prism.music", update.enabled ? "on" : "off"); } catch { /* Session only. */ }
    }
    if (audible !== update.sound) {
      audible = update.sound;
      soundtrack.play(!!audible);
    }
  }
  send(commands.restart);
  try { if (localStorage.getItem("prism.music") === "off") send(commands.silence); } catch { /* Storage is optional. */ }
  const isVisible = inputs(bindings, send, game.resetPad);
  play.disabled = false;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let previous = 0, rendered = 0;
  function animate(now: number) {
    const time = Math.round(now);
    const visible = isVisible();
    const pad = visible && !document.hidden && !help.open && Array.from(navigator.getGamepads()).find(Boolean);
    if (pad) {
      const mask = game.poll(pad, mode, time);
      for (const command of order) if (mask & 1 << command) send(command);
    } else game.resetPad();

    const [elapsed, paint, clock] = wasm.frame(0, 0, mode, time, previous, rendered, Number(dirty), Number(reduced.matches));
    if (visible && paint) {
      if (elapsed >= 0) send(commands.pulse, elapsed);
      game.screen[2] = clock >>> 0;
      draw();
      rendered = time;
      dirty = false;
    }
    previous = time;
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

start().catch(failed);
