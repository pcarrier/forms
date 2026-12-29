import type { Plot } from "./beats/score";

export type Curve = { mode: "set" | "linear" | "exponential"; seconds: number; value: number }[];
export type Patch = {
  wave: OscillatorType | "noise";
  offset: number;
  filter: BiquadFilterType | "none";
  pan: number;
  room: number;
  delay: number;
  duration: number;
  route: ("filter" | "gain" | "room" | "pan" | "out")[];
  resonance: number;
  gain: Curve;
  pitch: Curve;
  cutoff: Curve;
}[];
export type Master = {
  transfer: number[]; seconds: number; reflections: number[];
  noise: { seconds: number; offsets: number[]; tables: number[][] };
};

// All offline previews of one score can read the same pair of buffers.
const tapes = new WeakMap<Master, { noise: AudioBuffer; impulse: AudioBuffer }>();
function buffers(context: BaseAudioContext, master: Master) {
  const { sampleRate } = context;
  const cached = tapes.get(master);
  if (cached?.noise.sampleRate === sampleRate) return cached;

  // Expand the STOR tables at device rate and apply the room envelope.
  const noise = context.createBuffer(1, sampleRate * master.noise.seconds, sampleRate);
  const impulse = context.createBuffer(2, sampleRate * master.seconds, sampleRate);
  const channels = [noise.getChannelData(0), impulse.getChannelData(0), impulse.getChannelData(1)];
  for (const [channel, data] of channels.entries()) {
    const offset = master.noise.offsets[channel];
    const curve = channel ? master.reflections : [1];
    for (let i = 0; i < data.length; i++) {
      let sample = 0;
      for (const table of master.noise.tables) sample ^= table[(offset + i) % table.length];
      data[i] = sample / 32768 * curve[Math.floor(i * curve.length / data.length)];
    }
  }
  tapes.set(master, { noise, impulse });
  return { noise, impulse };
}

export function createSynth(context: BaseAudioContext, destination: AudioNode, master: Master) {
  const mix = context.createWaveShaper();
  mix.curve = Float32Array.from(master.transfer);
  mix.connect(destination);
  const { noise, impulse } = buffers(context, master);
  const room = context.createConvolver();
  room.buffer = impulse;
  room.connect(mix);

  const frequency = (hz: number) => Math.min(context.sampleRate * 0.49, Math.max(1, hz));

  function automate(param: AudioParam, curve: Curve, start: number, hz = false) {
    for (const { mode, seconds, value } of curve) {
      const t = start + seconds;
      const v = hz ? frequency(value) : value;
      if (mode === "set") param.setValueAtTime(v, t);
      else if (mode === "linear") param.linearRampToValueAtTime(v, t);
      else param.exponentialRampToValueAtTime(v, t);
    }
  }

  // Inserts replace the current signal. Sends tap it at this point in the route.
  function connect(signal: AudioNode, layer: Patch[number], time: number) {
    for (const stage of layer.route) {
      switch (stage) {
        case "filter": {
          const filter = context.createBiquadFilter();
          filter.type = layer.filter as BiquadFilterType;
          automate(filter.frequency, layer.cutoff, time, true);
          filter.Q.value = layer.resonance;
          signal = signal.connect(filter);
          break;
        }
        case "gain": {
          const gain = context.createGain();
          automate(gain.gain, layer.gain, time);
          signal = signal.connect(gain);
          break;
        }
        case "pan": {
          const stereo = context.createStereoPanner();
          stereo.pan.value = layer.pan;
          signal = signal.connect(stereo);
          break;
        }
        case "room": {
          const send = context.createGain();
          send.gain.value = layer.room;
          signal.connect(send).connect(room);
          break;
        }
        case "out":
          signal.connect(mix);
      }
    }
  }

  return (patch: Patch, onset: number) => {
    for (const layer of patch) {
      if (!layer.route.length) continue;
      const time = onset + layer.delay;
      const end = time + layer.duration;
      if (layer.wave === "noise") {
        const source = context.createBufferSource();
        source.buffer = noise;
        source.loop = true;
        connect(source, layer, time);
        source.start(time, layer.offset * noise.duration);
        source.stop(end);
      } else {
        const osc = context.createOscillator();
        osc.type = layer.wave;
        automate(osc.frequency, layer.pitch, time, true);
        connect(osc, layer, time);
        osc.start(time);
        osc.stop(end);
      }
    }
  };
}

// Render the same instrument and master chain as playback, with no audio output.
// Read the browser's FFT at render-quantum boundaries, centered on the note.
export async function spectrogram(plot: Plot, master: Master, color: string) {
  const { low, high, rate, size, bins, bands } = plot.spectrum;
  const { frames, width, start, stride } = plot.scan;
  const height = bands.length - 1;
  const context = new OfflineAudioContext(1, frames, rate);
  const analyser = context.createAnalyser();
  analyser.fftSize = size;
  analyser.smoothingTimeConstant = 0;
  analyser.minDecibels = -160;
  analyser.maxDecibels = high;
  analyser.minDecibels = low;
  analyser.connect(context.destination);
  createSynth(context, analyser, master)(plot.patch, 0);

  const palette = document.createElement("canvas").getContext("2d")!;
  const gradient = palette.createLinearGradient(0, 0, 256, 0);
  for (const [at, ink] of plot.spectrum.palette) gradient.addColorStop(at, ink === "voice" ? color : ink);
  palette.fillStyle = gradient;
  palette.fillRect(0, 0, 256, 1);
  const colors = new Uint32Array(palette.getImageData(0, 0, 256, 1).data.buffer);
  const result = new ImageData(width, height);
  const pixels = new Uint32Array(result.data.buffer);
  const spectrum = new Uint8Array(analyser.frequencyBinCount);

  function column(x: number) {
    analyser.getByteFrequencyData(spectrum);
    for (let y = 0; y < height; y++) {
      const { k, mix } = bands[y];
      // Interpolate narrow bands in the bass and keep peaks in wider bands.
      let value = spectrum[k] + mix * ((spectrum[k + 1] ?? spectrum[k]) - spectrum[k]);
      for (let i = k + 1; i < bins[y + 1]; i++) value = Math.max(value, spectrum[i]);
      pixels[(height - 1 - y) * width + x] = colors[Math.round(value)];
    }
  }
  const pauses = Array.from({ length: width }, (_, x) =>
    context.suspend(start + x * stride).then(() => {
      column(x);
      return context.resume();
    })
  );
  await Promise.all([context.startRendering(), ...pauses]);
  return result;
}
