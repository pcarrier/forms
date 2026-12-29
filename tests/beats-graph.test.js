import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { createWorkspace } from "../src/beats/session";
import { createSynth } from "../src/synth";

afterEach(() => vi.unstubAllGlobals());

async function graphAndAudio(edit = "") {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(readFileSync("src/beats/sound.stor", "utf8"));
  vm.recv(edit + " audio-graph");
  vm.advance();
  const [, status, , , error, , stack] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  const graph = stack[1].slice(1).map(row => row.slice(1).map(cell => cell[1]));
  const { audio, call } = createWorkspace((await runtime()).vm, readFileSync("src/beats/workspace.stor", "utf8"), [stork], {});
  return { graph, audio, call };
}

// Use the editable graph from the sound block and record calls at the Web Audio boundary.
async function play(edit = "", step, tap) {
  const { graph, audio } = await graphAndAudio(edit);
  const wires = [], controls = {}, starts = [];
  for (const kind of ["WaveShaper", "Convolver", "Oscillator", "BiquadFilter", "Gain", "StereoPanner", "AudioBufferSource"]) {
    vi.stubGlobal(kind + "Node", class {
      kind = kind;
      frequency = { setValueAtTime(value) { controls[kind] = value; }, exponentialRampToValueAtTime() {} };
      gain = { kind: "gain parameter", setValueAtTime() {}, linearRampToValueAtTime() {} };
      detune = { kind: "detune parameter" };
      connect(target) { wires.push([kind, target.kind]); }
      start(time) { starts.push(time); }
      stop() {}
    });
  }
  const ctx = {
    sampleRate: 44100, createBuffer: () => ({ getChannelData: () => new Float32Array(1) }),
  };
  const sound = createSynth(ctx, { kind: "speakers" }, {
    graph, transfer: [-1, 1], seconds: 1, reflections: [1, 0],
    noise: { seconds: 1, offsets: [0, 1, 2], tables: [[1]] },
  }, audio, tap);
  const curve = value => [{ mode: "set", seconds: 0, value }];
  sound(step ?? [[{
    wave: "sine", pitch: curve(220), filter: "lowpass", cutoff: curve(880),
    delay: 0, duration: 0.1, gain: curve(0), resonance: 0.7, route: ["filter", "gain", "out"],
  }]], 2);
  return { wires, controls, starts };
}

test("the editable graph controls bus order and the automation attached to a node", async () => {
  const dry = await play();
  expect(dry.wires).toEqual([
    ["WaveShaper", "speakers"], ["Convolver", "WaveShaper"], ["Oscillator", "BiquadFilter"],
    ["BiquadFilter", "Gain"], ["Gain", "WaveShaper"],
  ]);
  expect(dry.controls).toEqual({ Oscillator: 220, BiquadFilter: 880 });
  const wet = await play(`{ master-nodes [ [ 'clip 'shaper 'reverb ] [ 'reverb 'convolver 'speakers ] ] } enter
    layer-nodes #u8 2 [ 'filter 'biquad 'pitch ] set { } swap 'layer-nodes >sym swap set enter`);
  expect(wet.wires.slice(0, 2)).toEqual([["WaveShaper", "Convolver"], ["Convolver", "speakers"]]);
  expect(wet.controls).toEqual({ Oscillator: 220, BiquadFilter: 220 });
});

test("the workspace emits timed opcodes for a noise send, then resumes the dry signal", async () => {
  const { graph, audio } = await graphAndAudio();
  const layer = {
    wave: "noise", delay: 0.125, duration: 0.5, offset: 0.375, room: 0.4,
    gain: [{ mode: "set", seconds: 0, value: 0 }, { mode: "linear", seconds: 0.25, value: 0.3 }],
    route: ["gain", "room", "out"],
  };
  const batch = { graph, rate: 48000, "tape-seconds": 4, patches: [[layer]] };
  expect(audio("audio-step", batch)).toEqual([
    [0, "source", "buffer"], [0, "gain", "gain", 1],
    [2, "gain", "gain", "setValueAtTime", 0, 0.125],
    [2, "gain", "gain", "linearRampToValueAtTime", 0.3, 0.375],
    [1, "source", "gain"], [0, "room", "gain", 0.4],
    [1, "gain", "room"], [1, "room", "reverb"], [1, "gain", "clip"],
    [3, "source", 0.125, 1.5], [4, "source", 0.625],
  ]);
  expect(audio("audio-step", { ...batch, patches: [[{ ...layer, route: [] }]] })).toEqual([]);
});

const voice = {
  mode: "vocoder", from: [730, 1090, 2440], to: [270, 2290, 3010], glide: 0.25, hz: 125, phones: [], lyric: "",
  bands: Array.from({ length: 20 }, (_, i) => Math.round(120 * 1.24 ** i)),
};

test("three parallel formants glide with the note and only the shaped signal reaches the layer gain", async () => {
  const { graph, audio } = await graphAndAudio();
  const layer = { wave: "sawtooth", delay: 0.125, duration: 1, pitch: [], gain: [], route: ["gain", "out"] };
  const commands = audio("audio-step", {
    graph, rate: 48000, patches: [[layer], [layer, { ...layer, voice: { ...voice, mode: "formant" } }]],
  });
  const voiced = commands.slice(commands.findIndex(c => c[1] === "spoken"));
  expect(voiced.filter(c => c[0] === 2)).toEqual(voice.from.flatMap((hz, i) => [
    [2, "resonator", "frequency", "setValueAtTime", hz, 0.125],
    [2, "resonator", "frequency", "exponentialRampToValueAtTime", voice.to[i], 0.375],
  ]));
  expect(voiced.filter(c => c[0] === 1 && c[1] === "source")).toEqual(Array(3).fill([1, "source", "resonator"]));
  expect(voiced).toContainEqual([1, "spoken", "gain"]);
  expect(voiced).toContainEqual([0, "gain", "tap", "formant", 2048, -85, -15, 0.57]);
});

test("each vocoder channel follows the matching band of the synthetic modulator", async () => {
  const { graph, audio } = await graphAndAudio();
  const layer = { wave: "sawtooth", delay: 0.125, duration: 1, pitch: [], gain: [], route: ["gain", "out"], voice };
  const commands = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
  expect(commands).toContainEqual([0, "mod", "oscillator", "sawtooth"]);
  expect(commands).toContainEqual([3, "mod", 0.125]);
  expect(commands).toContainEqual([4, "mod", 1.125]);
  const centers = id => commands.filter(c => c[0] === 0 && c[1] === id).map(c => c[5]);
  expect(centers("analysis")).toEqual(voice.bands);
  expect(centers("carrier")).toEqual(voice.bands);
  expect(commands.filter(c => c[0] === 1 && c[3])).toEqual(voice.bands.map(() => [1, "envelope", "amplitude", "gain"]));
  expect(commands).toContainEqual([1, "mouth", "analysis"]);
  expect(commands).toContainEqual([1, "analysis", "rectify"]);
  expect(commands).toContainEqual([1, "rectify", "envelope"]);
  expect(commands).toContainEqual([0, "amplitude", "gain", 0]);
});

test("clarity restores pitch-matched formants without doubling consonants", async () => {
  const { graph, audio } = await graphAndAudio();
  const commands = clarity => audio("audio-step", { graph, rate: 48000, patches: [[{
    wave: "sawtooth", delay: 0, duration: 0.4, pitch: [], gain: [], route: ["gain", "out"],
    voice: { ...voice, phones: ["s", "V", "t"], clarity },
  }]] });
  const pure = commands(0), blend = commands(0.5);
  expect(pure).not.toContainEqual([1, "detail", "spoken"]);
  expect(blend).toContainEqual([0, "wet", "gain", 0.5]);
  expect(blend).toContainEqual([0, "detail", "gain", 0.35]);
  expect(blend).toContainEqual([1, "detail", "spoken"]);
  expect(blend.filter(c => c[0] === 1 && c[1] === "source" && c[2] === "resonator")).toHaveLength(3);
  const sweeps = batch => batch.filter(c => c[0] === 2 && c[1] === "resonator");
  expect(sweeps(blend)).toEqual([...sweeps(pure), ...sweeps(pure)]);
  expect(blend.filter(c => c[0] === 0 && c[1] === "frication")).toHaveLength(2);
});

test("the vowel glide fits between consonants and both voices shape the same syllable", async () => {
  const { graph, call, audio } = await graphAndAudio();
  const phones = ["s", "V", "n"], duration = 0.3, delay = 0.125;
  const [begin, end, slide, slot] = call("phones duration glide syllable", { phones, duration, glide: voice.glide });
  expect(slot).toBeCloseTo(0.081);
  expect(begin).toEqual(slot);
  expect(end + slot).toBeCloseTo(duration * 0.92);
  expect(slide).toBeCloseTo((end - begin) * 0.86);
  const [stop] = call("phones duration glide syllable", { phones: ["t", "V", "n"], duration, glide: voice.glide });
  expect(stop).toBeLessThan(begin);
  for (const mode of ["formant", "vocoder"]) {
    const layer = {
      wave: "sawtooth", delay, duration, pitch: [], gain: [], route: ["gain", "out"],
      voice: { ...voice, mode, phones, lyric: "sign" },
    };
    const commands = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
    expect(commands).toContainEqual([0, "air", "buffer"]);
    expect(commands).toContainEqual([1, "air", "frication"]);
    expect(commands).toContainEqual([1, "wind", "aspiration"]);
    expect(commands).toContainEqual([1, "airflow", "throat"]);
    expect(commands).toContainEqual([1, mode === "formant" ? "source" : "mod", "throat"]);
    expect(commands).toContainEqual([4, "wind", delay + duration]);
    expect(commands).toContainEqual([1, "breath", mode === "formant" ? "spoken" : "mouth"]);
    expect(commands).toContainEqual([3, "air", delay, 0]);
    expect(commands).toContainEqual([4, "air", delay + begin]);
    expect(commands).toContainEqual([2, "voicing", "gain", "setValueAtTime", 0, delay]);
    const ramps = commands.filter(c => c[0] === 2 && c[1] === "resonator");
    const at = seconds => ramps.filter(c => c[5] === delay + seconds).map(c => c[4]);
    expect(at(begin)).toEqual(voice.from);
    expect(at(begin + slide)).toEqual(voice.to);
    expect(at(end)).toEqual(voice.to);
    expect(ramps.filter(c => c[5] > delay + end).at(-1)[4]).not.toBe(voice.to[2]);
    if (mode === "formant") {
      const readout = elapsed => call("voice-frame", { voice: layer.voice, duration, elapsed })[1];
      expect(readout(0)).toEqual(at(0));
      expect(readout(begin)).toEqual(voice.from);
      expect(readout(begin + slide * 0.4)).toEqual(voice.from);
      expect(readout(begin + slide * 0.8)).not.toEqual(voice.from);
      expect(readout(duration)).toEqual(at(end + slot * .68));
    }
  }
});

test("the same connect command targets the vocoder gain and delayed vibrato depth", async () => {
  const step = [[{ wave: "sawtooth", delay: 0.125, duration: 1, pitch: [], gain: [], route: ["gain", "out"],
    voice: { ...voice, vibrato: 21 } }]];
  const tap = vi.fn();
  const { wires } = await play("", step);
  expect(wires.filter(w => w[1] === "gain parameter")).toHaveLength(voice.bands.length);
  expect(wires).toContainEqual(["Gain", "detune parameter"]);
  await play("", step, tap);
  expect(tap).toHaveBeenCalledWith("vocoder", expect.objectContaining({ kind: "Gain" }),
    { fftSize: 2048, minDecibels: -85, maxDecibels: -15, smoothingTimeConstant: 0.57 });
  const { graph, audio } = await graphAndAudio();
  const cmds = audio("audio-step", { graph, rate: 48000, patches: step });
  expect(cmds).toContainEqual([2, "depth", "gain", "setValueAtTime", 0, 0.225]);
  expect(cmds).toContainEqual([2, "depth", "gain", "linearRampToValueAtTime", 21, 0.445]);
  expect(cmds).toContainEqual([4, "lfo", 1.125]);
  step[0][0].duration = 0.09;
  expect(audio("audio-step", { graph, rate: 48000, patches: step }).some(c => c[1] === "lfo")).toBe(false);
});

test("a full step fits the workspace instruction budget and shares one onset across batches", async () => {
  const curve = value => Array.from({ length: 9 }, (_, i) => ({ mode: "set", seconds: i / 16, value }));
  const layer = {
    wave: "sine", pitch: curve(0.1), filter: "lowpass", cutoff: curve(48000), resonance: 1,
    delay: 0.25, duration: 0.5, gain: curve(0), pan: 0.2, room: 0.5,
    route: ["filter", "gain", "room", "pan", "out"],
  };
  const { starts, controls } = await play("", Array(16).fill(Array(6).fill(layer)));
  expect(starts).toEqual(Array(96).fill(2.25));
  expect(controls).toEqual({ Oscillator: 1, BiquadFilter: 44100 * 0.49 });
  const { graph, audio } = await graphAndAudio();
  const longest = { ...voice, clarity: 0.5, vibrato: 25, lyric: "strengths", phones: ["s", "t", "r", "V", "ng", "k", "th", "s"] };
  const patches = Array.from({ length: 8 }, (_, i) => [i < 6 ? { ...layer, voice: longest } : layer, ...Array(5).fill(layer)]);
  const batch = audio("audio-step", { graph, patches, rate: 44100 });
  expect(batch.filter(c => c[0] === 1 && c[3] === "gain")).toHaveLength(120);

  // Keep the six filter banks together in one patch, alongside 90 more unison layers.
  const unison = { ...layer, unison: 16 };
  const step = Array(16).fill(Array(6).fill(unison));
  step[0] = Array(6).fill({ ...unison, voice: longest });
  const tap = vi.fn();
  const { wires } = await play("", step, tap);
  expect(wires.filter(([from, to]) => from === "StereoPanner" && to === "Gain")).toHaveLength(96 * 5);
  expect(tap).toHaveBeenCalledTimes(6);
});

test("the entire unison bank feeds a single vocoder with no dry path", async () => {
  const { graph, audio } = await graphAndAudio();
  const layer = {
    wave: "sawtooth", unison: 16, delay: 0.125, duration: 0.35,
    pitch: [{ mode: "set", seconds: 0, value: 110 }], gain: [], route: ["gain", "out"],
    voice: { ...voice, vibrato: 16, clarity: 0 },
  };
  const batch = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
  const names = ["left-far", "left-near", "centre", "right-near", "right-far"];
  for (const [i, id] of names.entries()) {
    expect(batch).toContainEqual([0, id, "oscillator", "sawtooth"]);
    expect(batch).toContainEqual([1, id, "weight"]);
    expect(batch).toContainEqual([1, "depth", id, "detune"]);
    expect(batch.find(c => c[0] === 2 && c[1] === id)[4]).toBeCloseTo(110 * 2 ** ([-16, -7, 0, 7, 16][i] / 1200));
    expect(batch).toContainEqual([3, id, 0.125]);
    expect(batch).toContainEqual([4, id, 0.475]);
  }
  expect(batch.filter(c => c[0] === 1 && c[1] === "width")).toEqual(Array(5).fill([1, "width", "source"]));
  expect(batch.filter(c => c[0] === 1 && c[1] === "source")).toEqual(voice.bands.map(() => [1, "source", "carrier"]));
  expect(batch).toContainEqual([1, "spoken", "gain"]);
  expect(batch).not.toContainEqual([1, "detail", "spoken"]);
  expect(batch.filter(c => c[0] === 0 && c[1] === "mod")).toHaveLength(1);
});
