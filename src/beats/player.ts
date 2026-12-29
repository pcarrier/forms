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
    let at = ctx.currentTime + 0.025;
    let step = 0;
    // The audio clock sets the beat. Timers only feed the next few notes
    // and align the visual playhead with their scheduled start times.
    const schedule = () => {
      if (at < ctx.currentTime) at = ctx.currentTime;
      while (at < ctx.currentTime + 0.09) {
        if (step === score.steps.length) {
          const ready = nextBar();
          // Give the worker another 25 ms tick if there's time. Otherwise
          // repeat this bar on the beat while the next one finishes.
          if (!ready && at - ctx.currentTime > 0.035) break;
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
        at += score.seconds[position];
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
