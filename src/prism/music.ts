import { createOutput } from "../beats/audio";
import scoreURL from "../../wasm/prism-music.json?url";
import type { Soundtrack } from "./soundtrack";

// Schedule on the audio clock so a slow frame can't delay the next beat.
// Suspending the device also freezes its clock and any notes in flight.
async function loop(context: AudioContext, failed: (error: unknown) => void) {
  const response = await fetch(scoreURL);
  if (!response.ok) throw Error("Could not load Prism music");
  const { master, buses, duration, steps, notes }: Soundtrack = await response.json();
  if (context.state === "closed") return;
  const output = context.createGain();
  output.gain.value = 0.6;
  output.connect(context.destination);
  const { apply } = createOutput(context, output, master);
  apply(buses, 0);
  let start = context.currentTime + 0.03, index = 0, timer = 0;
  function schedule() {
    clearTimeout(timer);
    if (context.state !== "running") return;
    try {
      const now = context.currentTime;
      while (start + steps[index][0] < now + 0.3) {
        const [offset, voices] = steps[index++];
        const at = start + offset;
        if (at >= now) for (const id of voices) apply(notes[id], at);
        if (index === steps.length) {
          index = 0;
          start += duration;
        }
      }
      timer = window.setTimeout(schedule, 100);
    } catch (error) { failed(error); }
  }
  context.onstatechange = schedule;
  schedule();
}

export function music() {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-music]");
  const label = document.querySelector<HTMLElement>("#music-state")!;
  let enabled = true, playing = false;
  let device: AudioContext | undefined;
  try { enabled = localStorage.getItem("prism.music") !== "off"; } catch { /* Storage is optional. */ }

  function failed(error: unknown) {
    console.warn("Prism music unavailable", error);
    device?.close().catch(() => {});
    device = undefined;
    enabled = false;
    update();
  }

  function update() {
    label.textContent = enabled ? "On" : "Off";
    for (const button of buttons) button.setAttribute("aria-pressed", String(enabled));
    try {
      if (!playing || !enabled) {
        device?.suspend().catch(failed);
        return;
      }
      // Open the device in the same gesture as Play, before fetching the score.
      if (!device || device.state === "closed") {
        device = new AudioContext();
        loop(device, failed).catch(failed);
      }
      device.resume().catch(failed);
    } catch (error) { failed(error); }
  }
  // A gamepad can start play before the browser accepts a sound gesture.
  function unlock() {
    if (playing && enabled && device?.state === "suspended") device.resume().catch(failed);
  }
  window.addEventListener("keydown", unlock);
  window.addEventListener("pointerup", unlock);

  function toggle() {
    enabled = !enabled;
    try { localStorage.setItem("prism.music", enabled ? "on" : "off"); } catch { /* Session only. */ }
    update();
  }
  for (const button of buttons) button.onclick = () => {
    button.blur();
    toggle();
  };
  update();
  return {
    toggle,
    play(active: boolean) {
      playing = active;
      update();
    },
  };
}
