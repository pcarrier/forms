import type { Plot } from "./beats/score";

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
export type Master = {
  graph: string[][];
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

type Ramp = "setValueAtTime" | "linearRampToValueAtTime" | "exponentialRampToValueAtTime";
type Parameter = "gain" | "detune" | "frequency" | "pan" | "Q";
type AudioCommand =
  | [0, string, "shaper" | "convolver" | "buffer"] | [0, string, "curve", number[]]
  | [0, string, "oscillator", OscillatorType] | [0, string, "biquad", BiquadFilterType, number, number?]
  | [0, string, "stereo" | "gain", number] | [0, string, "tap", string, number, number, number, number]
  | [1, string, string, Parameter?]
  | [2, string, "frequency" | "gain", Ramp, number, number]
  | [3, string, number, number?] | [4, string, number];
export type Tap = (id: string, node: AudioNode, options: AnalyserOptions) => void;
export type AudioCommands = (word: string, input: object) => AudioCommand[];

export function createSynth(context: BaseAudioContext, destination: AudioNode, master: Master, audio: AudioCommands,
    tap?: Tap, sources?: Set<AudioScheduledSourceNode>) {
  const { noise, impulse } = buffers(context, master);
  const nodes: Record<string, AudioNode> = { speakers: destination };
  const graph = master.graph;
  // The trusted workspace emits commands in binding order. Node names can
  // be reused once each source has been connected and scheduled.
  function apply(commands: AudioCommand[], at: number) {
    for (const cmd of commands) {
      const id = cmd[1];
      switch (cmd[0]) {
        case 0:
          switch (cmd[2]) {
            case "shaper": nodes[id] = new WaveShaperNode(context, { curve: master.transfer }); break;
            case "curve": nodes[id] = new WaveShaperNode(context, { curve: cmd[3] }); break;
            case "convolver": nodes[id] = new ConvolverNode(context, { buffer: impulse }); break;
            case "buffer": nodes[id] = new AudioBufferSourceNode(context, { buffer: noise, loop: true }); break;
            case "oscillator": nodes[id] = new OscillatorNode(context, { type: cmd[3] }); break;
            case "biquad": nodes[id] = new BiquadFilterNode(context, { type: cmd[3], Q: cmd[4], frequency: cmd[5] }); break;
            case "tap": tap?.(cmd[3], nodes[id], {
              fftSize: cmd[4], minDecibels: cmd[5], maxDecibels: cmd[6], smoothingTimeConstant: cmd[7],
            }); break;
            case "stereo": nodes[id] = new StereoPannerNode(context, { pan: cmd[3] }); break;
            case "gain": nodes[id] = new GainNode(context, { gain: cmd[3] }); break;
          }
          break;
        case 1: {
          const target = nodes[cmd[2]];
          if (cmd[3]) nodes[id].connect((target as AudioNode & Record<Parameter, AudioParam>)[cmd[3]]);
          else nodes[id].connect(target);
          break;
        }
        case 2: (nodes[id] as GainNode & OscillatorNode)[cmd[2]][cmd[3]](cmd[4], at + cmd[5]); break;
        case 3: {
          const source = nodes[id] as AudioBufferSourceNode | OscillatorNode;
          source.start(at + cmd[2], cmd[3]);
          if (sources) {
            sources.add(source);
            source.onended = () => sources.delete(source);
          }
          break;
        }
        case 4: (nodes[id] as AudioScheduledSourceNode).stop(at + cmd[2]); break;
      }
    }
  }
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
