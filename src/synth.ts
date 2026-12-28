import { Type, type Sap } from "./sap";

const waves = ["sine", "triangle", "square", "sawtooth", "noise"] as const;
const filters = ["none", "lowpass", "highpass", "bandpass"] as const;

type Layer = {
  wave: typeof waves[number];
  filter: typeof filters[number];
  cutoff: number;
  pitch: number;
  start: number;
  sweep: number;
  level: number;
  attack: number;
  hold: number;
  duration: number;
  pan: number;
  room: number;
  delay: number;
  resonance: number;
  target: number;
  glide: number;
};
export type Patch = Layer[];

// STORM has already compiled the sound. Check each Web Audio command before
// scheduling anything, including programs loaded from a shared URL.
export function readPatch(data: Sap): Patch {
  if (data?.[0] !== Type.Vec || data.length > 7) throw Error("Expected up to six layers.");
  const [, ...layers] = data;
  return layers.map(layer => {
    if (layer[0] !== Type.Vec || layer.length !== 17) throw Error("Expected a sound layer.");
    const [, source, mode, ...args] = layer;
    const wave = waves.find(w => w === source[1]);
    const filter = filters.find(f => f === mode[1]);
    const values = args.map(value => Number(value[1]));
    const [cutoff, pitch, start, sweep, level, attack, hold, duration,
      pan, room, delay, resonance, target, glide] = values;
    if (!wave || !filter || !values.every(Number.isFinite) || cutoff <= 0 ||
        pitch <= 0 || start <= 0 || sweep <= 0 || sweep > 2 || level < 0 || level > 0.5 ||
        attack <= 0 || hold < 0 || duration <= attack + hold || duration > 4 ||
        Math.abs(pan) > 1 || room < 0 || room > 1 || delay < 0 || delay > 3 ||
        resonance < 0 || resonance > 20 || target <= 0 || glide <= 0 || glide > 4) {
      throw Error("Invalid Web Audio parameters.");
    }
    return { wave, filter, cutoff, pitch, start, sweep, level, attack, hold, duration,
      pan, room, delay, resonance, target, glide };
  });
}

export function createSynth(context: BaseAudioContext, destination: AudioNode) {
  // Several edited voices may peak together. Leave quiet signals untouched
  // and gently round the last quarter of the range before the master gain.
  const mix = context.createWaveShaper();
  mix.curve = Float32Array.from({ length: 257 }, (_, i) => {
    const x = i / 128 - 1;
    if (Math.abs(x) <= 0.75) return x;
    return Math.sign(x) * (0.75 + 0.25 * Math.tanh(4 * (Math.abs(x) - 0.75)));
  });
  mix.connect(destination);

  // Share one stereo reverb across the whole performance. Independent
  // decaying noise in the two channels spreads the reflections.
  const room = context.createConvolver();
  const impulse = context.createBuffer(2, context.sampleRate * 2, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = Math.floor(context.sampleRate * 0.015); i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
    }
  }
  room.buffer = impulse;
  room.connect(mix);

  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const frequency = (hz: number) => Math.min(context.sampleRate * 0.49, Math.max(1, hz));

  return (patch: Patch, onset: number) => {
    for (const layer of patch) {
      const { level, attack, hold, duration } = layer;
      if (level <= 0.0001) continue;
      const time = onset + layer.delay;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(level, time + attack);
      if (hold) gain.gain.setValueAtTime(level, time + attack + hold);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      if (layer.pan) {
        const stereo = context.createStereoPanner();
        stereo.pan.value = layer.pan;
        gain.connect(stereo).connect(mix);
      } else gain.connect(mix);
      if (layer.room) {
        const send = context.createGain();
        send.gain.value = layer.room;
        gain.connect(send).connect(room);
      }

      let input: AudioNode = gain;
      if (layer.filter !== "none") {
        const filter = context.createBiquadFilter();
        filter.type = layer.filter;
        filter.frequency.setValueAtTime(frequency(layer.cutoff), time);
        if (layer.target !== layer.cutoff) {
          filter.frequency.exponentialRampToValueAtTime(frequency(layer.target), time + layer.glide);
        }
        filter.Q.value = layer.resonance;
        filter.connect(gain);
        input = filter;
      }
      if (layer.wave === "noise") {
        const source = context.createBufferSource();
        source.buffer = noise;
        source.loop = true;
        source.connect(input);
        source.start(time, Math.random() * noise.duration);
        source.stop(time + duration);
      } else {
        const osc = context.createOscillator();
        osc.type = layer.wave;
        osc.frequency.setValueAtTime(frequency(layer.start), time);
        if (layer.start !== layer.pitch) {
          osc.frequency.exponentialRampToValueAtTime(frequency(layer.pitch), time + layer.sweep);
        }
        osc.connect(input);
        osc.start(time);
        osc.stop(time + duration);
      }
    }
  };
}
