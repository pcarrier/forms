import { createSynth } from "../synth";
import type { Score } from "./score";

type Cursor = [start: number, step: number];
type Batch = [hits: [step: number, at: number][], resume: Cursor, boundary: Cursor | null, repeat: boolean];

export class Player {
  private ctx?: AudioContext;
  private master?: GainNode;
  private bus?: GainNode;
  private timer = 0;
  private volume = 1;
  private readonly settings;

  constructor(
    private readonly schedule: (data: object) => Batch,
    [poll, smooth, fade, release]: [number, number, number, number],
  ) {
    this.settings = { poll, smooth, fade, release };
  }

  setVolume(level: number) {
    this.volume = level;
    if (this.master) this.master.gain.setTargetAtTime(level, this.master.context.currentTime, this.settings.smooth);
  }

  get playing() {
    return !!this.bus;
  }

  play(score: Score, nextBar: () => Score | undefined, highlight: (step: number) => void) {
    const ctx = this.ctx ??= new AudioContext();
    if (!this.master) {
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(ctx.destination);
    }
    void ctx.resume();
    const bus = this.bus = ctx.createGain();
    bus.connect(this.master);
    let profile = JSON.stringify(score.master);
    let sound = createSynth(ctx, bus, score.master);
    let cursor: Cursor | null = null;
    const poll = () => {
      const now = ctx.currentTime;
      while (true) {
        const [hits, resume, boundary, repeat] = this.schedule({ ...score.clock, cursor, now });
        cursor = resume;
        for (const [step, at] of hits) {
          for (const patch of score.steps[step]) sound(patch, at);
          window.setTimeout(() => {
            if (this.bus === bus) highlight(step);
          }, (at - ctx.currentTime) * 1000);
        }
        if (!boundary) return;
        const ready = nextBar();
        if (!ready && !repeat) return;
        cursor = boundary;
        if (!ready) continue;
        score = ready;
        const next = JSON.stringify(score.master);
        if (profile !== next) {
          profile = next;
          sound = createSynth(ctx, bus, score.master);
        }
      }
    };
    poll();
    this.timer = window.setInterval(poll, this.settings.poll);
  }

  stop() {
    clearInterval(this.timer);
    const bus = this.bus;
    this.bus = undefined;
    if (!bus) return;
    bus.gain.setTargetAtTime(0, bus.context.currentTime, this.settings.fade);
    window.setTimeout(() => bus.disconnect(), this.settings.release);
  }
}
