import { createSynth, type AudioCommands, type Master, type Tap } from "../synth";
import { tickKey } from "./pulse";
import type { Score } from "./score";

// The workspace owns the cursor, deadlines and score changes. This adapter
// holds the browser objects that survive between clock ticks.
export function player(audio: AudioCommands, tick: (now: number) => void, highlight: (step: number) => Set<number>,
    [poll, smooth, fade, release]: [number, number, number, number], tap: Tap) {
  let ctx: AudioContext, master: GainNode, bus: GainNode | undefined;
  let timer = 0, volume = 1;
  let sound: ReturnType<typeof createSynth>;
  const clock = () => tick(ctx.currentTime);
  function connect(plan: Master) {
    sound = createSynth(ctx, bus!, plan, audio, tap);
  }
  return {
    connect,
    setVolume(level: number) {
      volume = level;
      master?.gain.setTargetAtTime(level, ctx.currentTime, smooth);
    },
    play(plan: Master) {
      if (!ctx) {
        ctx = new AudioContext();
        master = new GainNode(ctx, { gain: volume });
        master.connect(ctx.destination);
      }
      void ctx.resume();
      bus = ctx.createGain();
      bus.connect(master);
      connect(plan);
      clock();
      timer = window.setInterval(clock, poll);
      return bus;
    },
    hit(score: Score, step: number, at: number) {
      const session = bus;
      sound(score.steps[step], at);
      // Only open editors need extra ticks for written rests between hits.
      // Anchor all markers to the audio clock, including swung subdivisions.
      window.setTimeout(() => {
        if (bus !== session) return;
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
      clearInterval(timer);
      const old = bus;
      bus = undefined;
      if (!old) return;
      old.gain.setTargetAtTime(0, ctx.currentTime, fade);
      window.setTimeout(() => old.disconnect(), release);
      highlight(-1);
    },
  };
}
