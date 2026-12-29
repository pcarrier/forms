import { createOutput } from "../beats/audio";
import type { Soundtrack } from "./soundtrack";

type Transport = (...args: number[]) => number[];

export function music(memory: WebAssembly.Memory, transport: Transport, score: () => string, failed: (error: unknown) => void) {
  let device: AudioContext | undefined;
  let mix: ReturnType<typeof loop> | undefined;
  let musicGain = 0, sfxGain = 0, timer = 0, pauseTimer = 0;

  function stop(error: unknown) {
    musicGain = sfxGain = 0;
    clearTimeout(timer);
    clearTimeout(pauseTimer);
    if (device) {
      device.onstatechange = null;
      device.close().catch(() => {});
    }
    session(false);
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
    // Independent buses keep queued notes and reverb on their own mute
    // switches. Both share the audio clock and Beats' sample buffers.
    function channel(level: number) {
      const output = context.createGain();
      const { gain } = output;
      gain.value = level;
      output.connect(context.destination);
      const { apply } = createOutput(context, output, master);
      apply(buses, 0);
      return {
        trigger(ids: number[], at: number) {
          for (const id of ids) apply(notes[id], at);
        },
        fade(level: number, seconds: number) {
          // Reverse a pending fade from the instantaneous gain.
          const now = context.currentTime, current = gain.value;
          gain.cancelScheduledValues(now);
          gain.setValueAtTime(current, now);
          gain.linearRampToValueAtTime(level, now + seconds);
        },
      };
    }
    const song = channel(musicGain), sfx = channel(sfxGain);
    let start = -1, index = 0;
    function schedule() {
      clearTimeout(timer);
      timer = 0;
      if (!musicGain || context.state !== "running") return;
      try {
        const now = context.currentTime;
        for (;;) {
          let step: number, at: number;
          [start, index, step, at] = transport(0, 0, table, duration, now, start, index);
          if (at < 0) break;
          song.trigger(steps[step], at);
        }
        timer = window.setTimeout(schedule, 100);
      } catch (error) { stop(error); }
    }
    context.onstatechange = schedule;
    return {
      song, sfx, schedule,
      land(landing: number, rows: number) {
        const now = context.currentTime;
        if (landing >= 0) sfx.trigger(effects[landing], now);
        if (rows) sfx.trigger(effects[1 + rows], now);
      },
    };
  }

  // Ask for media playback while Prism is audible, and release the session
  // on pause. Some browsers expose only the standard AudioContext.
  let ownedSession: { type: string } | undefined;
  function session(active: boolean) {
    try {
      const current = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (active && current?.type === "auto") {
        current.type = "playback";
        ownedSession = current;
      } else if (!active && ownedSession) {
        if (ownedSession.type === "playback") ownedSession.type = "auto";
        ownedSession = undefined;
      }
    } catch { /* Audio session selection is optional. */ }
  }

  function wake(context: AudioContext) {
    // Start a source inside the gesture even if the music clock is still
    // suspended. One silent frame also works when only SFX are enabled.
    const attempt = context.resume();
    if (context.state !== "running") {
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 1, context.sampleRate);
      source.connect(context.destination);
      source.start();
    }
    // Safari can report an interrupted context. A successful resume need
    // not deliver another state event, so make sure the scheduler is awake.
    attempt.then(() => {
      if (context === device && musicGain && !timer) mix?.schedule();
    }, error => {
      if (context === device && error?.name !== "NotAllowedError" && error?.name !== "AbortError") stop(error);
    });
  }

  function play(song: number, sfx: number) {
    const changeSong = song !== musicGain, changeSfx = sfx !== sfxGain;
    if (!changeSong && !changeSfx) return;
    musicGain = song;
    sfxGain = sfx;
    clearTimeout(pauseTimer);
    try {
      if (song || sfx) session(true);
      if (!device || device.state === "closed") {
        if (!song && !sfx) return;
        // Request the smallest output buffer the device supports.
        device = new AudioContext({ latencyHint: 0 });
        wake(device);
        mix = loop(device);
      } else {
        if (song || sfx) wake(device);
        if (changeSong) mix?.song.fade(song, song ? 0.24 : 0.16);
        if (changeSfx) mix?.sfx.fade(sfx, 0.015);
      }
      if (changeSong) mix?.schedule();
      if (!song && !sfx) {
        // Freeze the clock only after both channels are quiet.
        pauseTimer = window.setTimeout(() => {
          device?.suspend().catch(stop);
          session(false);
        }, 180);
      }
    } catch (error) { stop(error); }
  }

  return {
    play,
    land(landing: number, rows: number) {
      try { mix?.land(landing, rows); } catch (error) { stop(error); }
    },
    // A gamepad may start play before the first sound gesture.
    unlock() {
      if ((musicGain || sfxGain) && device && device.state !== "running" && device.state !== "closed") wake(device);
    },
  };
}
