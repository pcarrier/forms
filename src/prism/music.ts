import { createOutput } from "../beats/audio";
import type { Soundtrack } from "./soundtrack";

type Transport = (...args: number[]) => number[];

export function music(memory: WebAssembly.Memory, transport: Transport, score: () => string, failed: (error: unknown) => void) {
  let device: AudioContext | undefined;
  let mix: ReturnType<typeof loop> | undefined;
  let playing = false, timer = 0, pauseTimer = 0;

  function stop(error: unknown) {
    playing = false;
    clearTimeout(timer);
    clearTimeout(pauseTimer);
    if (device) {
      device.onstatechange = null;
      device.close().catch(() => {});
    }
    device = undefined;
    mix = undefined;
    failed(error);
  }

  function loop(context: AudioContext) {
    const { master, buses, duration, steps, notes, offsets, effects }: Soundtrack = JSON.parse(score());
    // The second 16 KiB of the game module holds the read-only F64 offsets.
    const table = 16384;
    new Float64Array(memory.buffer, table + 8, offsets.length).set(offsets);
    new DataView(memory.buffer).setUint32(table, offsets.length, true);
    const output = context.createGain();
    output.gain.value = 0.5;
    output.connect(context.destination);
    const { apply } = createOutput(context, output, master);
    apply(buses, 0);
    function trigger(ids: number[], at: number) {
      for (const id of ids) apply(notes[id], at);
    }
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
          trigger(steps[step], at);
        }
        timer = window.setTimeout(schedule, 100);
      } catch (error) { stop(error); }
    }
    context.onstatechange = schedule;
    return {
      schedule,
      fade(target: number, seconds: number) {
        const now = context.currentTime, gain = output.gain;
        // Reverse a pending fade from the instantaneous gain.
        const current = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(current, now);
        gain.linearRampToValueAtTime(target, now + seconds);
      },
      land(rows: number) {
        const now = context.currentTime;
        trigger(effects[0], now);
        if (rows) trigger(effects[rows], now);
      },
    };
  }

  function play(active: boolean) {
    playing = active;
    clearTimeout(pauseTimer);
    try {
      if (!active) {
        if (!device || !mix) return;
        // Freeze the audio clock and queued notes only after the fade.
        mix.fade(0, 0.16);
        pauseTimer = window.setTimeout(() => device?.suspend().catch(stop), 180);
        return;
      }
      if (!device || device.state === "closed") {
        device = new AudioContext();
        mix = loop(device);
        mix.schedule();
      } else mix?.fade(0.5, 0.24);
      device?.resume().catch(stop);
    } catch (error) { stop(error); }
  }

  return {
    play,
    land(rows: number) {
      try { mix?.land(rows); } catch (error) { stop(error); }
    },
    // A gamepad may start play before the first sound gesture.
    unlock() { if (playing && device?.state === "suspended") play(true); },
  };
}
