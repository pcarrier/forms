export type Curve = { mode: "set" | "linear" | "exponential"; seconds: number; value: number }[];
export type Patch = {
  wave: OscillatorType | "noise";
  filter: BiquadFilterType | "none";
  pan: number;
  room: number;
  delay: number;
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

  return (patch: Patch, onset: number) => {
    for (const layer of patch) {
      if (layer.gain.every(point => point.value === 0)) continue;
      const time = onset + layer.delay;
      const end = time + layer.gain[layer.gain.length - 1].seconds;
      const gain = context.createGain();
      automate(gain.gain, layer.gain, time);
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
        automate(filter.frequency, layer.cutoff, time, true);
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
        source.stop(end);
      } else {
        const osc = context.createOscillator();
        osc.type = layer.wave;
        automate(osc.frequency, layer.pitch, time, true);
        osc.connect(input);
        osc.start(time);
        osc.stop(end);
      }
    }
  };
}
