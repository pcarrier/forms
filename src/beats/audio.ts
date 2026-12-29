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
export type AudioCommand =
  | [0, string, "shaper" | "convolver" | "buffer"] | [0, string, "curve", number[]]
  | [0, string, "oscillator", OscillatorType] | [0, string, "biquad", BiquadFilterType, number, number?]
  | [0, string, "stereo" | "gain", number] | [0, string, "tap", string, number, number, number, number]
  | [1, string, string, Parameter?]
  | [2, string, "frequency" | "gain", Ramp, number, number]
  | [3, string, number, number?] | [4, string, number];
export type Tap = (id: string, node: AudioNode, options: AnalyserOptions) => void;
export type AudioCommands = (word: string, input: object) => AudioCommand[];

export function createOutput(context: BaseAudioContext, destination: AudioNode, master: Master,
    tap?: Tap, sources?: Set<AudioScheduledSourceNode>) {
  const { noise, impulse } = buffers(context, master);
  const nodes: Record<string, AudioNode> = { speakers: destination };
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
  return { apply, noise };
}
