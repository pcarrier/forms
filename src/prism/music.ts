type Kernel = (...args: number[]) => number[];
type AudioModule = {
  memory: WebAssembly.Memory;
  transport: Kernel;
  sequence: Kernel;
  mixer: Kernel;
  room: Kernel;
  noise: (...args: number[]) => number;
};

// The score is a Form vector in shared memory. Its first six words
// describe the clock, locate the banks and give the number of parts.
const score = 8192;
const waves: OscillatorType[] = ["sine", "triangle", "square", "sawtooth"];
const filters: BiquadFilterType[] = ["allpass", "lowpass", "highpass", "bandpass"];

export function instruments(context: BaseAudioContext, { room, noise, memory, sequence }: AudioModule) {
  const { buffer } = memory;
  const [shapes, tones, parts] = new Uint32Array(buffer, score + 20, 3);
  const data = new DataView(buffer);
  const curves = Array.from({ length: 129 }, (_, i) => room(0, 0, i));
  const curve = curves.map(point => point[1]);
  const tables = [43, 47, 53, 59].map(n => Array.from({ length: n }, (_, i) => noise(0, 0, n, i)));
  const tape = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  const impulse = context.createBuffer(2, context.sampleRate * 2, context.sampleRate);
  [tape.getChannelData(0), impulse.getChannelData(0), impulse.getChannelData(1)].forEach((data, c) => {
    for (let i = 0; i < data.length; i++) {
      let sample = 0;
      for (const t of tables) sample ^= t[(c * 2097152 + i) % t.length];
      data[i] = sample / 32768 * (c ? curves[Math.floor(129 * i / data.length)][0] : 1);
    }
  });

  // Independent buses let a mute stop just the notes and reverb on that bus.
  return (output: AudioNode) => {
    const clip = new WaveShaperNode(context, { curve });
    const reverb = new ConvolverNode(context, { buffer: impulse });
    reverb.connect(clip).connect(output);
    function play(shape: number, tone: number, at: number) {
      const [wave, sweep, filter, cutoff, target, glide, peak, attack, hold, end, room, pan, delay] =
        new Float32Array(buffer, score + shapes + 52 * shape, 13);
      const pos = score + tones + 8 * tone;
      const [hz, bend] = new Float32Array(buffer, pos, 2);
      const start = at + delay / 1000;
      function pitch<T extends OscillatorNode | BiquadFilterNode>(node: T, from: number, to: number, ms: number) {
        node.frequency.setValueAtTime(from, start);
        if (to) node.frequency.exponentialRampToValueAtTime(to, start + ms / 1000);
        return node;
      }
      const source = wave ? pitch(new OscillatorNode(context, { type: waves[wave] }), hz, bend, sweep)
        : new AudioBufferSourceNode(context, { buffer: tape, loop: true });
      const node = filter ? source.connect(pitch(new BiquadFilterNode(context,
        { type: filters[filter], Q: 0.7 }), cutoff, target, glide)) : source;
      const level = new GainNode(context);
      node.connect(level);
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(peak, start + attack / 1000);
      if (hold) level.gain.setValueAtTime(peak, start + hold / 1000);
      level.gain.exponentialRampToValueAtTime(0.0001, start + end / 1000);
      if (room) level.connect(new GainNode(context, { gain: room })).connect(reverb);
      (pan ? level.connect(new StereoPannerNode(context, { pan })) : level).connect(clip);
      source.start(start, wave ? 0 : data.getFloat64(pos, true));
      source.stop(start + end / 1000);
    }
    return (step: number, at: number, level = 1, danger = false) => {
      for (let part = 0; part < parts; part++) {
        let [layers, pitches] = sequence(0, 0, score, step, part, level, +danger);
        while (layers) {
          play(layers & 255, pitches & 255, at);
          layers >>>= 8;
          pitches >>>= 8;
        }
      }
    };
  };
}

export function music(wasm: AudioModule, failed: (error: unknown) => void) {
  const { mixer, transport } = wasm;
  let device: AudioContext | undefined;
  let mix: ReturnType<typeof loop> | undefined;
  let speed = 1, danger = false;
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
    const bus = instruments(context, wasm);
    function channel(level: number) {
      const output = context.createGain();
      const { gain } = output;
      gain.value = level;
      output.connect(context.destination);
      return {
        trigger: bus(output),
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
          [start, index, step, at] = transport(0, 0, score, now, start, index);
          if (at < 0) break;
          song.trigger(16 + step, at, speed, danger);
        }
        timer = window.setTimeout(schedule, 100);
      } catch (error) { stop(error); }
    }
    context.onstatechange = schedule;
    return {
      song, sfx, schedule,
      land(first: number, second: number) {
        const now = context.currentTime;
        if (first >= 0) sfx.trigger(first, now);
        if (second >= 0) sfx.trigger(second, now);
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
    const [changeSong, changeSfx, audible, fadeSong, fadeSfx, suspendDelay] = mixer(0, 0, musicGain, sfxGain, song, sfx);
    if (!changeSong && !changeSfx) return;
    musicGain = song;
    sfxGain = sfx;
    clearTimeout(pauseTimer);
    try {
      if (audible) session(true);
      if (!device || device.state === "closed") {
        if (!audible) return;
        // Request the smallest output buffer the device supports.
        device = new AudioContext({ latencyHint: 0 });
        wake(device);
        mix = loop(device);
      } else {
        if (audible) wake(device);
        if (changeSong) mix?.song.fade(song, fadeSong);
        if (changeSfx) mix?.sfx.fade(sfx, fadeSfx);
      }
      if (changeSong) mix?.schedule();
      if (suspendDelay) {
        pauseTimer = window.setTimeout(() => {
          device?.suspend().catch(stop);
          session(false);
        }, suspendDelay);
      }
    } catch (error) { stop(error); }
  }

  return {
    play,
    intensity(level: number, high: boolean) {
      speed = level;
      danger = high;
    },
    land(first: number, second: number) {
      try { mix?.land(first, second); } catch (error) { stop(error); }
    },
    // A gamepad may start play before the first sound gesture.
    unlock() {
      if ((musicGain || sfxGain) && device && device.state !== "running" && device.state !== "closed") wake(device);
    },
  };
}
