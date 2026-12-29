import { createOutput, type AudioCommands, type Master, type Tap } from "./beats/audio";
import type { Plot } from "./beats/score";
export type { AudioCommands, Master, Tap } from "./beats/audio";

export type Curve = { mode: "set" | "linear" | "exponential"; seconds: number; value: number }[];
export type Patch = {
  wave: OscillatorType | "noise";
  unison?: number;
  fm?: { ratio: number; index: number };
  mods?: { wave: OscillatorType; hz: number; amount: number; target: string }[];
  voice?: { meter: string; mode: "formant" | "vocoder" };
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

export function createSynth(context: BaseAudioContext, destination: AudioNode, master: Master, audio: AudioCommands,
    tap?: Tap, sources?: Set<AudioScheduledSourceNode>) {
  const { apply, noise } = createOutput(context, destination, master, tap, sources);
  const graph = master.graph;
  apply(audio("audio-buses", { graph }), 0);
  return (step: Patch[], onset: number) => {
    // Unison schedules five pitch curves per layer. Leave room in the VM
    // instruction budget for six simultaneous vocoders in the same patch.
    let batchSize = step.some(patch => patch.some(layer => layer.unison !== undefined)) ? 2 : 8;
    // Each of eight routes can drive the full bank and all its FM operators.
    if (step.some(patch => patch.some(layer => layer.mods?.length))) batchSize = 1;
    else if (step.some(patch => patch.some(layer => layer.fm))) batchSize /= 2;
    for (let i = 0; i < step.length; i += batchSize) {
      apply(audio("audio-step", {
        graph, patches: step.slice(i, i + batchSize), rate: context.sampleRate, "tape-seconds": noise.duration,
      }), onset);
    }
  };
}

// Render the same instrument and master chain as playback, with no audio output.
// Read the browser's FFT at render-quantum boundaries, centered on the note.
export async function spectrogram(plot: Plot, master: Master, color: string, audio: AudioCommands, peaks: Map<string, Uint8Array>) {
  const { low, high, rate, size, bins, bands } = plot.spectrum;
  const { frames, width, start, stride } = plot.scan;
  const height = bands.length - 1;
  const [{ getCompiler }, { bandReader }] = await Promise.all([import("./compiler"), import("./beats/band")]);
  const reader = bandReader(await getCompiler(), size / 2);
  const context = new OfflineAudioContext(1, frames, rate);
  const analyser = context.createAnalyser();
  analyser.fftSize = size;
  analyser.smoothingTimeConstant = 0;
  analyser.minDecibels = -160;
  analyser.maxDecibels = high;
  analyser.minDecibels = low;
  analyser.connect(context.destination);
  const meters = new Map<string, AnalyserNode>();
  createSynth(context, analyser, master, audio, (id, node) => {
    const meter = new AnalyserNode(context, { fftSize: size, smoothingTimeConstant: 0, minDecibels: low, maxDecibels: high });
    node.connect(meter);
    meters.set(id, meter);
    peaks.set(id, new Uint8Array(meter.frequencyBinCount));
  })([plot.patch], -plot.scan.offset);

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
    for (const [id, meter] of meters) {
      meter.getByteFrequencyData(spectrum);
      const peak = peaks.get(id)!;
      for (let k = 0; k < peak.length; k++) peak[k] = Math.max(peak[k], spectrum[k]);
    }
    analyser.getByteFrequencyData(spectrum);
    reader.update(spectrum);
    for (let y = 0; y < height; y++) {
      const { k, mix } = bands[y];
      const value = reader.level(k, mix, bins[y + 1]);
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
