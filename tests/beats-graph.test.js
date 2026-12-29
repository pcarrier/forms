import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { HALT } from "../wat/runtime.js";
import { createWorkspace } from "../src/beats/session";
import { barStepLimit, createReader } from "../src/beats/score";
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
  const wires = [], controls = {}, starts = [], stops = [], sources = new Set();
  for (const kind of ["WaveShaper", "Convolver", "Oscillator", "BiquadFilter", "Gain", "StereoPanner", "AudioBufferSource"]) {
    vi.stubGlobal(kind + "Node", class {
      kind = kind;
      constructor(_ctx, options) { this.options = options; }
      frequency = { kind: "frequency parameter", setValueAtTime(value) { controls[kind] = value; }, exponentialRampToValueAtTime() {} };
      gain = { kind: "gain parameter", setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
      detune = { kind: "detune parameter" };
      pan = { kind: "pan parameter" };
      Q = { kind: "Q parameter" };
      connect(target) { wires.push([kind, target.kind]); }
      start(time) { starts.push(time); }
      stop(time) { stops.push(time); }
    });
  }
  const ctx = {
    sampleRate: 44100, createBuffer: () => ({ duration: 1, getChannelData: () => new Float32Array(1) }),
  };
  const sound = createSynth(ctx, { kind: "speakers" }, {
    graph, transfer: [-1, 1], seconds: 1, reflections: [1, 0],
    noise: { seconds: 1, offsets: [0, 1, 2], tables: [[1]] },
  }, audio, tap, sources);
  const curve = value => [{ mode: "set", seconds: 0, value }];
  sound(step ?? [[{
    wave: "sine", pitch: curve(220), filter: "lowpass", cutoff: curve(880),
    delay: 0, duration: 0.1, gain: curve(0), resonance: 0.7, route: ["filter", "gain", "out"],
  }]], 2);
  return { wires, controls, starts, stops, sources };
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
  expect(cmds).toContainEqual([4, "osc", 1.125]);
  step[0][0].duration = 0.09;
  expect(audio("audio-step", { graph, rate: 48000, patches: step }).some(c => c[1] === "osc")).toBe(false);
});

async function layerCompiler() {
  const { call } = await graphAndAudio();
  const vm = await runtime();
  const source = name => readFileSync("src/beats/" + name + ".stor", "utf8");
  const read = createReader((await runtime()).vm, stork, source("score"));
  return (layer, envelope = "#u32 250 ms") => {
    const lines = [stork, source("../plot/sliders") + "\n" + source("notebook"),
      ...["library", "sound", "perform", "plots", "lyrics"].map(source),
      `A minor "1.......5......." pluck
        layers ${layer} #f64 0.1 gain ${envelope} mix 'pluck patch!`];
    vm.vm.init();
    vm.recv(call("compile", { lines, bar: 0, inspecting: false }));
    vm.advance(barStepLimit);
    if (vm.vm.status() !== HALT) throw Error(JSON.parse(vm.vm.result(0))[1][1]);
    return read(vm.vm.result(0), lines.length).score.steps.flat().map(patch => patch[0]);
  };
}

test("long vocal glides, filter and pitch sweeps reach the audio clock with their full delay", async () => {
  const compile = await layerCompiler();
  const [layer] = compile(`saw ah oo #u32 7500 vocode
      #f64 2 bend #u32 9500 sweep #u32 800 lowpass #u32 1500 toward #u32 5900 glide
      #u32 32 behind`, "#u32 16000 ms");
  expect([layer.delay, layer.duration, layer.voice.glide]).toEqual([4, 16, 7.5]);
  const { graph, audio } = await graphAndAudio();
  const commands = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
  expect(commands).toContainEqual([2, "source", "frequency", "exponentialRampToValueAtTime", 440, 13.5]);
  expect(commands).toContainEqual([2, "filter", "frequency", "exponentialRampToValueAtTime", 1500, 9.9]);
  expect(commands).toContainEqual([2, "resonator", "frequency", "exponentialRampToValueAtTime", 300, 11.5]);
  expect(commands).toContainEqual([4, "source", 20]);
  expect(commands).toContainEqual([4, "mod", 20]);
});

test("a long note loops the bounded noise buffer and drops its source on natural completion", async () => {
  const compile = await layerCompiler();
  const [noise] = compile("noise #f64 0.25 noise-at", "#u32 30000 ms");
  const { starts, stops, sources } = await play("", [[noise]]);
  expect(starts).toEqual([2]);
  expect(stops).toEqual([32]);
  const [source] = sources;
  expect(source.options).toMatchObject({ buffer: { duration: 1 }, loop: true });
  source.onended();
  expect(sources.size).toBe(0);
});

test("osc fixes carrier Hz and independent modulation routes follow their own controls", async () => {
  const compile = await layerCompiler();
  const [a, b] = compile(`sine #u32 444 osc #f64 2.01 [ #f64 1.5 #f64 0 ] per-hit fm
      triangle [ #f64 0.3 #f64 1 #f64 880 ] per-step osc [ #f64 9 #f64 -15 ] per-hit 'pitch mod
      square #f64 0.01 osc #i32 -5 'pitch mod`);
  expect([a.pitch[0].value, b.pitch[0].value]).toEqual([444, 444]);
  expect(a.fm).toEqual({ ratio: 2.01, index: 1.5 });
  expect(a.unison).toBeUndefined();
  expect(b.fm.index).toBe(0);
  const pulse = { wave: "square", hz: 0.01, amount: -5, target: "pitch" };
  expect(a.mods).toEqual([{ wave: "triangle", hz: 0.3, amount: 9, target: "pitch" }, pulse]);
  expect(b.mods).toEqual([{ wave: "triangle", hz: 880, amount: -15, target: "pitch" }, pulse]);
  const { graph, audio } = await graphAndAudio();
  const commands = audio("audio-step", { graph, rate: 48000, patches: [[b]] });
  expect(commands.filter(c => c[0] === 0 && c[1] === "depth").map(c => c[3])).toEqual([-15, -5]);
  expect(commands.filter(c => c[0] === 1 && c[1] === "depth"))
    .toEqual(Array(2).fill([1, "depth", "source", "detune"]));
  expect(compile("supersaw sine #f64 0.01 osc zero 'pitch mod")[0].unison).toBe(16);
  expect(compile("sine #f64 64 #f64 32 fm")[0].mods).toBeUndefined();
  expect(compile("triangle five #f64 0.25 tremolo two #f64 -0.5 autopan")[0].mods)
    .toEqual(compile("triangle sine five osc #f64 0.25 'gain mod sine two osc #f64 -0.5 'pan mod")[0].mods);
});

test("the score rejects unsupported oscillators, targets, missing stages and excessive depth", async () => {
  const compile = await layerCompiler();
  expect(() => compile("noise one one fm")).toThrow("pitched oscillator");
  expect(() => compile("sine #f64 0 #f64 1 fm")).toThrow("0.01");
  expect(() => compile("sine #f64 1 #f64 33 fm")).toThrow("0 to 32");
  expect(() => compile("sine zero osc")).toThrow("positive finite");
  expect(() => compile("noise one osc")).toThrow("pitched oscillator");
  expect(() => compile("sine saw one 'pitch mod")).toThrow("oscillator");
  expect(() => compile("sine saw #f64 inf osc one 'pitch mod")).toThrow("positive finite");
  expect(() => compile("sine saw one osc one 'bogus mod")).toThrow(/target|one of/);
  expect(() => compile("noise saw one osc one 'frequency mod")).toThrow(/frequency|pitched/);
  expect(() => compile("saw sine one osc one 'cutoff mod")).toThrow("filter");
  expect(() => compile("saw #u32 800 lowpass sine one osc one 'resonance mod [ 'gain 'out ] route")).toThrow("filter");
  expect(() => compile("saw sine one osc one 'index mod")).toThrow("fm");
  expect(() => compile("saw" + " sine one osc one 'pitch mod".repeat(9))).toThrow("8 modulations");
  const limits = { pitch: 1200, frequency: 96000, cutoff: 96000, resonance: 20, pan: 1, room: 1, gain: 1, index: 32 };
  const withDepth = (target, amount) =>
    `saw one one fm #u32 800 lowpass sine one osc #f64 ${amount} '${target} mod`;
  for (const [target, limit] of Object.entries(limits)) {
    expect(() => compile(withDepth(target, -limit - 1))).toThrow(String(limit));
    expect(() => compile(withDepth(target, limit + 1))).toThrow(String(limit));
  }
});

test("all eight modulation targets reach the correct audio parameters without bypassing the envelope", async () => {
  const compile = await layerCompiler();
  const [layer] = compile(`saw #u32 900 lowpass two zero fm
    sine #f64 0.2 osc #u32 700 'cutoff mod
    triangle #f64 1.5 osc #i32 -2 'resonance mod
    square #u32 12 osc #f64 0.25 'room mod
    saw #f64 0.5 osc #f64 -0.75 'pan mod
    sine #u32 7 osc #f64 0.8 'gain mod
    sine #u32 440 osc #i32 -10 'frequency mod
    triangle #u32 6 osc #u32 12 'pitch mod
    square #u32 11 osc #f64 1.5 'index mod`);
  expect(layer.route).toEqual(expect.arrayContaining(["filter", "pan", "room", "gain"]));
  const { graph, audio } = await graphAndAudio();
  const commands = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
  expect(commands.filter(c => c[0] === 0 && c[1] === "osc").map(c => c[3]))
    .toEqual(["sine", "triangle", "square", "sawtooth", "sine", "sine", "triangle", "square"]);
  expect(commands.filter(c => c[0] === 1 && c[1] === "depth").map(c => c.slice(2))).toEqual([
    ["filter", "frequency"], ["filter", "Q"], ["room", "gain"], ["pan", "pan"],
    ["tremolo", "gain"], ["source", "frequency"], ["source", "detune"], ["source-fm", "detune"],
    ["source-index", "gain"],
  ]);
  expect(commands).toContainEqual([0, "source-index", "gain", 0]);
  expect(commands).toContainEqual([1, "source-fm", "source-index"]);
  expect(commands).toContainEqual([1, "source-index", "deviation"]);
  expect(commands).toContainEqual([2, "deviation", "gain", "setValueAtTime", 880, 0]);
  expect(commands).toContainEqual([0, "tremolo", "gain", 1]);
  expect(commands).toContainEqual([1, "filter", "tremolo"]);
  expect(commands).toContainEqual([1, "tremolo", "gain"]);
  expect(commands).not.toContainEqual([1, "filter", "gain"]);
  expect(commands.filter(c => c[0] === 4 && c[1] === "osc")).toEqual(Array(8).fill([4, "osc", 0.25]));
  const { wires } = await play("", [[layer]]);
  expect(wires).toContainEqual(["Gain", "Q parameter"]);
  expect(wires).toContainEqual(["Gain", "pan parameter"]);
});

test("pitch modulation detunes the noise tape", async () => {
  const compile = await layerCompiler();
  const [layer] = compile("noise triangle #f64 1.5 osc #i32 -320 'pitch mod");
  const { wires } = await play("", [[layer]]);
  expect(wires).toContainEqual(["Gain", "detune parameter"]);
});

test("FM follows the pitch bend in Hz and the pitch oscillator bends both oscillators in cents", async () => {
  const { graph, audio } = await graphAndAudio();
  const layer = {
    wave: "sine", delay: 0.125, duration: 0.5, gain: [], route: ["gain", "out"],
    pitch: [{ mode: "set", seconds: 0, value: 440 }, { mode: "exponential", seconds: 0.25, value: 220 }],
    fm: { ratio: 2, index: 1.5 }, mods: [{ wave: "sine", hz: 0.3, amount: 9, target: "pitch" }],
  };
  const commands = audio("audio-step", { graph, rate: 48000, patches: [[layer]] });
  for (const [mode, hz, time] of [["setValueAtTime", 880, 0.125], ["exponentialRampToValueAtTime", 440, 0.375]]) {
    expect(commands).toContainEqual([2, "source-fm", "frequency", mode, hz, time]);
    expect(commands).toContainEqual([2, "deviation", "gain", mode, 1.5 * hz, time]);
  }
  expect(commands).toContainEqual([1, "source-fm", "deviation"]);
  expect(commands).toContainEqual([1, "deviation", "source", "frequency"]);
  expect(commands).toContainEqual([2, "osc", "frequency", "setValueAtTime", 0.3, 0.125]);
  expect(commands).toContainEqual([0, "depth", "gain", 9]);
  for (const [hz, scheduled] of [[0.003, 0.003], [880, 880], [32000, 23520]]) {
    const modulated = { ...layer, mods: [{ ...layer.mods[0], hz, amount: 30 }] };
    expect(audio("audio-step", { graph, rate: 48000, patches: [[modulated]] }))
      .toContainEqual([2, "osc", "frequency", "setValueAtTime", scheduled, 0.125]);
  }
  for (const id of ["source", "source-fm"]) expect(commands).toContainEqual([1, "depth", id, "detune"]);
  for (const id of ["source", "source-fm", "osc"]) {
    expect(commands).toContainEqual([3, id, 0.125]);
    expect(commands).toContainEqual([4, id, 0.625]);
  }
  const { wires } = await play("", [[layer]]);
  expect(wires).toContainEqual(["Gain", "frequency parameter"]);
  const bank = audio("audio-step", { graph, rate: 48000, patches: [[{ ...layer, unison: 16 }]] });
  for (const id of ["left-far", "left-near", "centre", "right-near", "right-far"]) {
    const rates = name => bank.filter(c => c[0] === 2 && c[1] === name).map(c => c[4]);
    expect(rates(id + "-fm")).toEqual(rates(id).map(hz => hz * 2));
    expect(bank).toContainEqual([1, "deviation", id, "frequency"]);
  }
  Object.assign(layer, { fm: { ratio: 2, index: 0 }, mods: [{ ...layer.mods[0], amount: 0 }] });
  expect(audio("audio-step", { graph, rate: 48000, patches: [[layer]] }).filter(c => c[0] === 3))
    .toEqual([[3, "source", 0.125]]);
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
  expect(controls).toEqual({ Oscillator: 0.1, BiquadFilter: 44100 * 0.49 });
  const { graph, audio } = await graphAndAudio();
  const longest = { ...voice, clarity: 0.5, vibrato: 25, lyric: "strengths", phones: ["s", "t", "r", "V", "ng", "k", "th", "s"] };
  const patches = Array.from({ length: 8 }, (_, i) => [i < 6 ? { ...layer, voice: longest } : layer, ...Array(5).fill(layer)]);
  const batch = audio("audio-step", { graph, patches, rate: 44100 });
  expect(batch.filter(c => c[0] === 1 && c[3] === "gain")).toHaveLength(120);

  // Keep the six filter banks together in one patch, alongside 90 more layers.
  for (const [oscillators, fm, routes] of [
    [1, true, 0], [5, false, 0], [5, true, 0],
    [1, true, 8], [5, false, 8], [5, true, 8],
  ]) {
    // Each pitch route addresses every carrier and its FM oscillator.
    const modulated = { ...layer };
    if (routes) modulated.mods = Array.from({ length: routes }, (_, i) =>
      ({ wave: "sine", hz: i + 1, amount: 15, target: "pitch" }));
    if (fm) modulated.fm = { ratio: 2, index: 1 };
    if (oscillators === 5) modulated.unison = 16;
    const step = Array(16).fill(Array(6).fill(modulated));
    step[0] = Array(6).fill({ ...modulated, voice: longest });
    const tap = vi.fn();
    const { wires } = await play("", step, tap);
    if (oscillators === 5) {
      expect(wires.filter(([from, to]) => from === "StereoPanner" && to === "Gain")).toHaveLength(96 * 5);
    }
    expect(wires.filter(([, to]) => to === "frequency parameter")).toHaveLength(fm ? 96 * oscillators : 0);
    expect(wires.filter(([, to]) => to === "detune parameter"))
      .toHaveLength((96 * routes + 6) * (fm ? 2 : 1) * oscillators);
    expect(tap).toHaveBeenCalledTimes(6);
  }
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
