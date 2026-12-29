import { createSynth } from "../synth";
import type { Score } from "./score";

export class Player {
  private ctx?: AudioContext;
  private master?: GainNode;
  private bus?: GainNode;
  private timer = 0;
  private volume = 1;

  private audio() {
    const ctx = this.ctx ??= new AudioContext();
    if (!this.master) {
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(ctx.destination);
    }
    void ctx.resume();
    return { ctx, master: this.master };
  }

  setVolume(level: number) {
    this.volume = level;
    if (this.master) this.master.gain.setTargetAtTime(level, this.master.context.currentTime, 0.01);
  }

  get playing() {
    return !!this.bus;
  }

  play(score: Score, nextBar: () => Score | undefined, highlight: (step: number) => void) {
    const { ctx, master } = this.audio();
    const bus = this.bus = ctx.createGain();
    bus.connect(master);
    let profile = JSON.stringify(score.master);
    let sound = createSynth(ctx, bus, score.master);
    let start = ctx.currentTime + score.clock.start;
    let step = 0;
    // STOR supplies the boundaries, including the end of the bar. If the
    // browser slept past the next step, move the whole bar forward together.
    const schedule = () => {
      start = Math.max(start, ctx.currentTime - score.clock.offsets[step]);
      while (start + score.clock.offsets[step] < ctx.currentTime + score.clock.ahead) {
        const at = start + score.clock.offsets[step];
        if (step === score.steps.length) {
          const ready = nextBar();
          if (!ready && at - ctx.currentTime > score.clock.repeat) break;
          start = at;
          score = ready ?? score;
          const next = JSON.stringify(score.master);
          if (profile !== next) {
            profile = next;
            sound = createSynth(ctx, bus, score.master);
          }
          step = 0;
        }
        for (const patch of score.steps[step]) sound(patch, at);
        const position = step++;
        window.setTimeout(() => {
          if (this.bus === bus) highlight(position);
        }, (at - ctx.currentTime) * 1000);
      }
    };
    schedule();
    this.timer = window.setInterval(schedule, 25);
  }

  stop() {
    clearInterval(this.timer);
    const bus = this.bus;
    this.bus = undefined;
    if (!bus) return;
    bus.gain.setTargetAtTime(0, bus.context.currentTime, 0.005);
    window.setTimeout(() => bus.disconnect(), 50);
  }
}
