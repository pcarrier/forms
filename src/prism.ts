import "./sources";
import init from "../wasm/prism.wasm?init";
import { music } from "./prism/music";

const main = document.querySelector("main")!;
let canvas = document.querySelector("canvas")!;
const play = document.querySelector<HTMLButtonElement>("#play")!;
const startLevel = document.querySelector<HTMLSelectElement>("#start-level")!;
const message = document.querySelector<HTMLElement>("#message")!;
const pauseMenu = document.querySelector<HTMLElement>("#pause-menu")!;
const resumeLevel = document.querySelector<HTMLElement>("#resume-level")!;
const lower = document.querySelector<HTMLButtonElement>("#lower")!;
const higher = document.querySelector<HTMLButtonElement>("#higher")!;
const hold = document.querySelector<HTMLElement>("#hold")!;
const previews = [...document.querySelectorAll<HTMLElement>("#preview > div"), hold];
const help = document.querySelector("dialog")!;
const keys: Record<string, number> = {
  KeyJ: 1, KeyK: 2, KeyD: 3, KeyL: 4, Space: 5,
  Enter: 6, KeyP: 6, Escape: 8, KeyR: 7, KeyF: 9, KeyC: 10,
};
const padCommands = [
  [0, 3], [1, 9], [4, 9], [5, 3], // A, B and bumpers rotate
  [3, 10], [6, 10], [7, 10],      // Y and both triggers hold
  [8, 7], [9, 6],                 // Back and Start
] as const;

function resize(frame: Float32Array) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio, 2, Math.sqrt(2_400_000 / (rect.width * rect.height)));
  frame[112] = canvas.width = Math.round(rect.width * scale);
  frame[113] = canvas.height = Math.round(rect.height * scale);
  function place(element: HTMLElement, offset: number, columns: number, rows: number) {
    const box = element.getBoundingClientRect();
    frame[offset] = (box.left + box.width / 2 - rect.left) * scale;
    frame[offset + 1] = (rect.bottom - box.bottom + box.height / 2) * scale;
    frame[offset + 2] = Math.min(box.width / columns, box.height / rows) * scale;
  }
  place(document.getElementById("board")!, 116, 11.5, 21.1);
  previews.forEach((element, i) => place(element, 120 + 4 * i, 4.5, 3));
}

function failed(error: Error) {
  play.disabled = true;
  message.hidden = false;
  message.textContent = error.message;
}

async function start() {
  const soundtrack = music();
  const { memory, run } = (await init()).exports as {
    memory: WebAssembly.Memory;
    run: (...args: number[]) => number[];
  };
  // The input vector starts at byte 0. Its second half is a rollback buffer.
  const state = new Uint32Array(memory.buffer, 8, 224);
  new Uint32Array(memory.buffer)[0] = state.length;
  // One uniform upload: 112 public words, clock, board and six preview boxes.
  // Keep the rollback half of the game state out of this GPU-only buffer.
  const frame = new Float32Array(144);
  // Packed rows and sprites are integer bits, even in the float uniform buffer.
  const words = new Uint32Array(frame.buffer, 0, 112);
  let dirty = true;
  resize(frame);
  new ResizeObserver(() => {
    resize(frame);
    dirty = true;
  }).observe(main);
  let draw: (() => void) | undefined;
  async function fallback() {
    // A canvas cannot switch context types after WebGPU device loss.
    const next = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(next);
    canvas = next;
    draw = (await import("./prism/webgl")).webgl(canvas, frame);
    dirty = true;
  }
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (adapter) {
      const { webgpu } = await import("./prism/webgpu");
      draw = await webgpu(adapter, canvas, frame, () => {
        draw = undefined;
        fallback().catch(failed);
      });
    }
  } catch (error) {
    console.warn("Falling back to WebGL.", error);
  }
  if (!draw) await fallback();
  let visible = true;
  const stats = document.querySelectorAll<HTMLOutputElement>(".meters output");
  let target = 1;
  function chooseLevel(level: number) {
    target = Math.max(state[80], Math.min(19, level));
    resumeLevel.textContent = String(target).padStart(2, "0");
    lower.disabled = target <= state[80];
    higher.disabled = target >= 19;
  }
  lower.onclick = () => { lower.blur(); chooseLevel(target - 1); };
  higher.onclick = () => { higher.blur(); chooseLevel(target + 1); };
  const send = (command: number, elapsed = 0) => {
    const status = state[77], score = state[78], held = state[92];
    if (command === 6 && status === 2 && target > state[80]) {
      state.set(run(2048, 1000, 0, 11, target, 0));
    }
    // Replay uses the same starting level as a restart.
    if (command === 7 || command === 6 && status === 3) {
      state.set(run(2048, 1000, 0, 7, 0, performance.now() * 1000));
      state.set(run(2048, 1000, 0, 11, Number(startLevel.value), 0));
    }
    if (command !== 7) state.set(run(2048, 1000, 0, command, elapsed, performance.now() * 1000));
    words.set(state.subarray(0, words.length));
    dirty = true;
    const mode = state[77];
    if (score !== state[78] || command === 7 || command === 11 || status !== mode) {
      stats.forEach((value, i) => value.value = String(state[78 + i]).padStart(i ? 2 : 6, "0"));
    }
    if (held !== state[92] || command === 7) hold.classList.toggle("empty", !state[92]);
    if (status !== mode || command === 7) {
      startLevel.disabled = mode !== 0;
      play.querySelector("span")!.textContent = ["Play", "Pause", "Resume", "Replay"][mode];
      play.classList.toggle("playing", mode === 1);
      message.hidden = mode < 2;
      message.querySelector("h2")!.textContent = mode === 3 ? "Game over" : "Paused";
      pauseMenu.hidden = mode !== 2;
      if (mode === 2) chooseLevel(state[80]);
      soundtrack.play(mode === 1);
    }
  };
  send(7);
  startLevel.onchange = () => send(11, Number(startLevel.value));
  play.disabled = false;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-command]")) {
    button.onclick = () => {
      button.blur();
      send(Number(button.dataset.command));
    };
  }
  window.onkeydown = event => {
    if (!visible || event.altKey || event.metaKey || event.ctrlKey || help.open ||
        document.activeElement?.closest(".sources, select")) return;
    if (event.code === "KeyM") {
      if (!event.repeat) soundtrack.toggle();
      return;
    }
    if (state[77] === 2 && (event.code === "ArrowLeft" || event.code === "ArrowRight")) {
      event.preventDefault();
      chooseLevel(target + (event.code === "ArrowRight" ? 1 : -1));
      return;
    }
    const command = keys[event.code];
    if (!command || document.activeElement?.closest("header, button")) return;
    event.preventDefault();
    if (event.repeat && command !== 1 && command !== 2 && command !== 4) return;
    send(command);
    document.querySelector(`.keys [data-command="${command}"]`)?.classList.add("pressed");
  };
  window.onkeyup = event => {
    document.querySelector(`.keys [data-command="${keys[event.code]}"]`)?.classList.remove("pressed");
  };
  const previousButtons: boolean[] = [];
  let previousUp = false;
  let previousHorizontal = 0;
  let adjustingLevel = false;
  const repeating = new Map<number, number>();
  function pollGamepads(now: number) {
    const pad = Array.from(navigator.getGamepads()).find(Boolean);
    if (!pad || !visible || document.hidden || help.open) {
      previousButtons.length = 0;
      previousUp = false;
      previousHorizontal = 0;
      adjustingLevel = false;
      repeating.clear();
      return;
    }
    const down = (index: number) => pad.buttons[index]?.pressed ?? false;
    const up = down(12) || pad.axes[1] < -0.5;
    const horizontal = Number(down(15) || pad.axes[0] > 0.5) - Number(down(14) || pad.axes[0] < -0.5);
    // Let go of the level selector before moving the falling piece.
    adjustingLevel = !!horizontal && (state[77] === 2 || adjustingLevel);
    if (state[77] === 0) {
      for (const [button, amount] of [[12, -1], [13, 1]] as const) {
        if (down(button) && !previousButtons[button]) {
          startLevel.value = String(Math.max(1, Math.min(15, Number(startLevel.value) + amount)));
          send(11, Number(startLevel.value));
        }
      }
    } else if (state[77] === 1 && up && !previousUp) {
      send(5);
    } else if (state[77] === 2 && horizontal && horizontal !== previousHorizontal) {
      chooseLevel(target + horizontal);
    }
    // Holding Up through Start or a piece lock must not drop the next piece.
    previousUp = up;
    previousHorizontal = horizontal;
    if (down(2) && !previousButtons[2]) soundtrack.toggle();
    previousButtons[2] = down(2);
    previousButtons[12] = down(12);
    previousButtons[13] = down(13);
    for (const [button, command] of padCommands) {
      if (down(button) && !previousButtons[button]) send(command);
      previousButtons[button] = down(button);
    }
    if (state[77] === 2) {
      repeating.clear();
      return;
    }
    const active = new Map<number, boolean>([
      [1, !adjustingLevel && horizontal < 0], [2, !adjustingLevel && horizontal > 0],
      [4, state[77] !== 0 && (down(13) || pad.axes[1] > 0.5)],
    ]);
    for (const [command, pressed] of active) {
      const next = repeating.get(command);
      if (pressed && next === undefined) {
        send(command);
        repeating.set(command, now + 250);
      } else if (pressed && now >= next!) {
        send(command);
        repeating.set(command, now + 80);
      } else if (!pressed) repeating.delete(command);
    }
  }
  const pause = () => {
    send(8);
    previousButtons.length = 0;
    repeating.clear();
    document.querySelectorAll(".pressed").forEach(key => key.classList.remove("pressed"));
  };
  window.onblur = pause;
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  const info = document.querySelector<HTMLButtonElement>("#info")!;
  info.onclick = () => {
    pause();
    info.blur();
    help.showModal();
  };

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let previous = 0, rendered = 0;
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= 0.5;
    if (!visible) pause();
  }, { threshold: 0.5 }).observe(main);
  function animate(now: number) {
    const time = Math.round(now);
    pollGamepads(now);
    // Keep the idle scene at 30 Hz. Pause and game over need only one frame.
    const idle = state[77] === 0 && !reduced.matches && time - rendered >= 32;
    if (visible && draw && (dirty || idle || state[77] === 1)) {
      if (state[77] === 1) send(0, Math.min(250, time - previous));
      frame[114] = reduced.matches ? 0 : now / 1000;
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
