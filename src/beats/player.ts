import { createSynth, type AudioCommands, type Master, type Patch, type Tap } from "../synth";

// The workspace owns the cursor, deadlines and score changes. This adapter
// holds the browser objects that survive between clock ticks.
export function player(audio: AudioCommands, tick: (now: number) => void, highlight: (step: number) => void,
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
    },
    hit(patches: Patch[], step: number, at: number) {
      const session = bus;
      sound(patches, at);
      window.setTimeout(() => { if (bus === session) highlight(step); }, (at - ctx.currentTime) * 1000);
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
