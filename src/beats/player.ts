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
    [poll, smooth, fade, release]: [number, number, number, number], tap: Tap) {
  const display = barDisplay();
  let ctx: AudioContext, master: GainNode, bus: GainNode | undefined;
  let timer = 0, volume = 1;
  let sound: ReturnType<typeof createSynth>;
  let endAudition: (() => void) | undefined;
  const clock = () => tick(ctx.currentTime);
  function connect(plan: Master) {
    sound = createSynth(ctx, bus!, plan, audio, tap);
  }
  function openBus() {
    if (!ctx) {
      ctx = new AudioContext();
      master = new GainNode(ctx, { gain: volume });
      master.connect(ctx.destination);
    }
    void ctx.resume();
    const output = ctx.createGain();
    output.connect(master);
    return output;
  }
  function fadeOut(output: GainNode) {
    output.gain.setTargetAtTime(0, ctx.currentTime, fade);
    window.setTimeout(() => output.disconnect(), release);
  }
  return {
    connect, display,
    setVolume(level: number) {
      volume = level;
      master?.gain.setTargetAtTime(level, ctx.currentTime, smooth);
    },
    // Auditions share the volume control, but bypass the transport and live meters.
    audition(plan: Master, patch: Patch, ended: () => void) {
      endAudition?.();
      const output = openBus();
      try {
        createSynth(ctx, output, plan, audio)([patch], ctx.currentTime + smooth);
      } catch (error) {
        output.disconnect();
        throw error;
      }
      const duration = Math.max(...patch.map(layer => layer.delay + layer.duration +
        (layer.route.includes("room") ? plan.seconds : 0)));
      const timeout = window.setTimeout(stop, (smooth + duration) * 1000);
      function stop() {
        if (endAudition !== stop) return;
        endAudition = undefined;
        clearTimeout(timeout);
        fadeOut(output);
        ended();
      }
      endAudition = stop;
      return stop;
    },
    stopAudition() { endAudition?.(); },
    play(plan: Master) {
      bus = openBus();
      connect(plan);
      clock();
      timer = window.setInterval(clock, poll);
      return bus;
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
