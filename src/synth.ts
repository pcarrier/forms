import type { Plot } from "./beats/score";

export type Curve = { mode: "set" | "linear" | "exponential"; seconds: number; value: number }[];
export type Patch = {
  wave: OscillatorType | "noise";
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
export type Master = { transfer: number[]; seconds: number; reflections: number[] };

export function createSynth(context: BaseAudioContext, destination: AudioNode, master: Master) {
  const mix = context.createWaveShaper();
  mix.curve = Float32Array.from(master.transfer);
  mix.connect(destination);

  // Expand the STORM response to the device sample rate with independent
  // noise in the two channels. All instruments share the convolver.
  const room = context.createConvolver();
  const impulse = context.createBuffer(2, context.sampleRate * master.seconds, context.sampleRate);
  const curve = master.reflections;
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * curve[Math.floor(i * curve.length / data.length)];
    }
  }
  room.buffer = impulse;
  room.connect(mix);

  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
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
        source.start(time, Math.random() * noise.duration);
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

const rate = 44100, size = 2048;

// Map the first and last CSS pixels to the exact limits. Hit testing can
// include a fraction of a pixel outside the canvas on either side.
export function spectrogramCursor(plot: Plot, x: number, y: number, width: number, height: number) {
  const fraction = (p: number, span: number) => p < 1 ? 0 : p >= span - 1 ? 1 : p / span;
  const { bins } = plot.spectrum;
  const row = Math.round((1 - fraction(y, height)) * (bins.length - 1));
  const ms = Math.round(fraction(x, width) * plot.duration * 1000);
  return ms + " ms · " + Math.round(bins[row] * rate / size) + " Hz";
}

// Render the same instrument and master chain as playback, with no audio output.
// Read the browser's FFT at render-quantum boundaries, centered on the note.
export async function spectrogram(plot: Plot, master: Master, color: string) {
  const { low, high, bins } = plot.spectrum;
  const frames = Math.max(1, Math.ceil(plot.duration * rate));
  const hop = 128 * Math.ceil(frames / (128 * 320));
  const width = Math.ceil(frames / hop), height = bins.length - 1;
  const context = new OfflineAudioContext(1, frames + size, rate);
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
  gradient.addColorStop(0, "#101013");
  gradient.addColorStop(0.25, "#28233e");
  gradient.addColorStop(0.75, color);
  gradient.addColorStop(1, "#fff");
  palette.fillStyle = gradient;
  palette.fillRect(0, 0, 256, 1);
  const colors = new Uint32Array(palette.getImageData(0, 0, 256, 1).data.buffer);
  const result = new ImageData(width, height);
  const pixels = new Uint32Array(result.data.buffer);
  const spectrum = new Uint8Array(analyser.frequencyBinCount);

  function column(x: number) {
    analyser.getByteFrequencyData(spectrum);
    for (let y = 0; y < height; y++) {
      const start = bins[y], end = bins[y + 1];
      // Interpolate narrow bands in the bass and keep peaks in wider bands.
      const k = Math.floor(start);
      let value = spectrum[k] + (start - k) * ((spectrum[k + 1] ?? spectrum[k]) - spectrum[k]);
      for (let i = k + 1; i < end; i++) value = Math.max(value, spectrum[i]);
      pixels[(height - 1 - y) * width + x] = colors[Math.round(value)];
    }
  }
  // Avoid rounding down into the previous quantum when converting to seconds.
  const pauses = Array.from({ length: width }, (_, x) =>
    context.suspend((size / 2 + x * hop + 0.5) / rate).then(() => {
      column(x);
      return context.resume();
    })
  );
  await Promise.all([context.startRendering(), ...pauses]);
  return result;
}
