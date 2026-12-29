import { createSynth, type AudioCommands, type Master, type Patch, type Tap } from "../synth";
import { tickKey } from "./pulse";
import type { Score } from "./score";

// The audio scheduler can already be in the next bar while the previous
// bar's last step is still audible. Keep its strips and source together.
// A worker may also finish the following preview before the downbeat.
export function barDisplay() {
  let waiting: (() => void)[] | undefined;
  return {
    defer() { waiting = []; },
    show(draw: () => void) { if (waiting) waiting.push(draw); else draw(); },
    cancel() {
      if (waiting) waiting.length = 0;
      waiting = undefined;
    },
    downbeat() {
      const batch = waiting;
      if (batch) return () => {
        if (waiting === batch) waiting = undefined;
        for (const draw of batch.splice(0)) draw();
      };
    },
  };
}

// The workspace owns the cursor, deadlines and score changes. This adapter
// holds the browser objects that survive between clock ticks.
export function player(audio: AudioCommands, tick: (now: number) => void, highlight: (step: number) => Set<number>,
    [poll, smooth, fade, release]: [number, number, number, number], tap: Tap, failed: (error: unknown) => void) {
  const display = barDisplay();
  type Bus = { output: GainNode; sources: Set<AudioScheduledSourceNode> };
  let ctx: AudioContext, master: GainNode, bus: Bus | undefined;
  let timer = 0, volume = 1;
  let sound: ReturnType<typeof createSynth>;
  let endAudition: (() => void) | undefined;
  let waking: Promise<void> | undefined;
  let watchdog = 0;
  function cancelWake() {
    clearTimeout(watchdog);
    waking = undefined;
  }
  function wake() {
    if (ctx.state === "running") return cancelWake();
    if (waking) return;
    const attempt = ctx.resume();
    waking = attempt;
    function check(error?: unknown) {
      if (waking !== attempt) return;
      cancelWake();
      if ((bus || endAudition) && ctx.state !== "running") {
        failed(error ?? new Error("Allow sound and press play again."));
      }
    }
    // A browser waiting for permission can leave resume() pending indefinitely.
    watchdog = window.setTimeout(check, 3000);
    attempt.then(() => check(), check);
  }
  // Open the device in the user gesture, even if a worker is still rendering
  // the bar. A closed context cannot be resumed or share nodes with a new one.
  function unlock() {
    if (!ctx || ctx.state === "closed") {
      cancelWake();
      const device = new AudioContext();
      master = new GainNode(device, { gain: volume });
      master.connect(device.destination);
      ctx = device;
      device.onstatechange = () => {
        if (ctx !== device || !(bus || endAudition)) return;
        if (device.state === "closed") {
          failed(new Error("Device closed. Press play to reconnect."));
        } else wake();
      };
    }
    wake();
  }
  function clock() {
    if (ctx.state !== "running") return;
    tick(ctx.currentTime);
  }
  function connect(plan: Master) {
    sound = createSynth(ctx, bus!.output, plan, audio, tap, bus!.sources);
  }
  function openBus() {
    unlock();
    const output = ctx.createGain();
    output.connect(master);
    return { output, sources: new Set<AudioScheduledSourceNode>() };
  }
  // Retire sustained and delayed voices too, including those started
  // before the master graph changed. A disconnected source can keep running.
  function disconnect({ output, sources }: Bus) {
    output.disconnect();
    for (const source of sources) source.stop();
    sources.clear();
  }
  function fadeOut(old: Bus) {
    if (!bus && !endAudition) cancelWake();
    if (ctx.state !== "running") return disconnect(old);
    old.output.gain.setTargetAtTime(0, ctx.currentTime, fade);
    window.setTimeout(() => disconnect(old), release);
  }
  return {
    connect, display, unlock,
    setVolume(level: number) {
      volume = level;
      master?.gain.setTargetAtTime(level, ctx.currentTime, smooth);
    },
    // Auditions share the volume control, but bypass the transport and live meters.
    audition(plan: Master, patch: Patch, ended: () => void) {
      endAudition?.();
      const preview = openBus();
      let at: number;
      try {
        const play = createSynth(ctx, preview.output, plan, audio, undefined, preview.sources);
        at = ctx.currentTime + smooth;
        play([patch], at);
      } catch (error) {
        disconnect(preview);
        throw error;
      }
      const duration = Math.max(0, ...patch.map(layer => layer.delay + layer.duration +
        (layer.route.includes("room") ? plan.seconds : 0)));
      let timeout: number;
      function wait() {
        const remaining = at + duration - ctx.currentTime;
        if (remaining <= 0) return stop();
        // The audio clock can pause, and browser timers take signed 32-bit milliseconds.
        timeout = window.setTimeout(wait, Math.min(0x7fff_ffff, Math.ceil(remaining * 1000)));
      }
      function stop() {
        if (endAudition !== stop) return;
        endAudition = undefined;
        clearTimeout(timeout);
        fadeOut(preview);
        ended();
      }
      endAudition = stop;
      wait();
      return stop;
    },
    stopAudition() { endAudition?.(); },
    play(plan: Master) {
      bus = openBus();
      connect(plan);
      clock();
      timer = window.setInterval(() => {
        try { clock(); }
        catch (error) { failed(error); }
      }, poll);
      return bus.output;
    },
    hit(score: Score, step: number, at: number) {
      const session = bus;
      const reveal = step === 0 ? display.downbeat() : undefined;
      sound(score.steps[step], at);
      // Only open editors need extra ticks for written rests between hits.
      // Anchor all markers to the audio clock, including swung subdivisions.
      window.setTimeout(() => {
        if (bus !== session) return;
        reveal?.();
        const positions = highlight(step);
        const duration = score.seconds[step];
        for (const [, offset] of score.cues[step] ?? []) {
          const position = tickKey(step + offset / duration);
          if (position > step && position < step + 1) positions.add(position);
        }
        for (const position of positions) {
          const time = at + (position - step) * duration;
          window.setTimeout(() => { if (bus === session) highlight(position); }, (time - ctx.currentTime) * 1000);
        }
      }, (at - ctx.currentTime) * 1000);
    },
    stop() {
      display.cancel();
      clearInterval(timer);
      const old = bus;
      bus = undefined;
      if (!old) return;
      fadeOut(old);
      highlight(-1);
    },
  };
}
