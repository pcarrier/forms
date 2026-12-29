import { createOutput } from "../beats/audio";
import type { Soundtrack } from "./soundtrack";

type Transport = (...args: number[]) => number[];

export function music(memory: WebAssembly.Memory, transport: Transport, score: () => string, failed: (error: unknown) => void) {
  let device: AudioContext | undefined;
  let playing = false, timer = 0;

  function stop(error: unknown) {
    playing = false;
    clearTimeout(timer);
    if (device) {
      device.onstatechange = null;
      device.close().catch(() => {});
    }
    device = undefined;
    failed(error);
  }

  function loop(context: AudioContext) {
    const { master, buses, duration, steps, notes, offsets }: Soundtrack = JSON.parse(score());
    // The second 16 KiB of the game module holds the read-only F64 offsets.
    const table = 16384;
    new Float64Array(memory.buffer, table + 8, offsets.length).set(offsets);
    new DataView(memory.buffer).setUint32(table, offsets.length, true);
    const output = context.createGain();
    output.gain.value = 0.5;
    output.connect(context.destination);
    const { apply } = createOutput(context, output, master);
    apply(buses, 0);
    let start = -1, index = 0;
    function schedule() {
      clearTimeout(timer);
      if (context.state !== "running") return;
      try {
        const now = context.currentTime;
        for (;;) {
          let step: number, at: number;
          [start, index, step, at] = transport(0, 0, table, duration, now, start, index);
          if (at < 0) break;
          for (const id of steps[step]) apply(notes[id], at);
        }
        timer = window.setTimeout(schedule, 100);
      } catch (error) { stop(error); }
    }
    context.onstatechange = schedule;
    schedule();
  }

  function play(active: boolean) {
    playing = active;
    try {
      if (!active) {
        // Suspending freezes the audio clock and all scheduled voices.
        device?.suspend().catch(stop);
        return;
      }
      if (!device || device.state === "closed") {
        device = new AudioContext();
        loop(device);
      }
      device?.resume().catch(stop);
    } catch (error) { stop(error); }
  }

  return {
    play,
    // A gamepad may start play before the first sound gesture.
    unlock() { if (playing && device?.state === "suspended") play(true); },
  };
}
