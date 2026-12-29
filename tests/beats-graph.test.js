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
  const { audio } = createWorkspace((await runtime()).vm, readFileSync("src/beats/workspace.stor", "utf8"), [stork], {});
  return { graph, audio };
}

// Use the editable graph from the sound block and record calls at the Web Audio boundary.
async function play(edit = "", step) {
  const { graph, audio } = await graphAndAudio(edit);
  const wires = [], controls = {}, starts = [];
  for (const kind of ["WaveShaper", "Convolver", "Oscillator", "BiquadFilter", "Gain", "StereoPanner"]) {
    vi.stubGlobal(kind + "Node", class {
      kind = kind;
      frequency = { setValueAtTime(value) { controls[kind] = value; } };
      gain = { setValueAtTime() {} };
      connect(target) { wires.push([kind, target.kind]); }
      start(time) { starts.push(time); }
      stop() {}
    });
  }
  const ctx = { sampleRate: 44100, createBuffer: () => ({ getChannelData: () => new Float32Array(1) }) };
  const sound = createSynth(ctx, { kind: "speakers" }, {
    graph, transfer: [-1, 1], seconds: 1, reflections: [1, 0],
    noise: { seconds: 1, offsets: [0, 1, 2], tables: [[1]] },
  }, audio);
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
});
