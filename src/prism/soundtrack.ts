import createVM, { HALT } from "../../wat/runtime.js";
import { barStepLimit, createReader } from "../beats/score.ts";
import { blocks, createWorkspace, prelude } from "../beats/workspace.ts";
import type { Patch, Master } from "../synth";

// Only the instruments that Five Colours and its effects use. A noise
// source carries its tape offset in place of an oscillator frequency.
type Note = {
  shape: [wave: number, sweep: number, filter: number, cutoff: number, target: number, glide: number,
    gain: number, attack: number, hold: number, end: number, room: number, pan: number, delay: number];
  tone: [pitch: number, bend: number] | [offset: number];
};
const waves = ["noise", "triangle", "square", "sawtooth"];
const filters = ["none", "lowpass", "highpass", "bandpass"];
const parts = ["kick", "snare", "hat", "bass", "pluck", "chord", "air"];
const accents = ["hat", "bass", "pluck", "chord"];
type Bar = Note[][][]; // sixteenth, voice, layer
export type Soundtrack = { tick: number; swing: number; bars: Bar[]; effects: Bar };
type Curves = { room: (...args: number[]) => number[]; noise: (...args: number[]) => number };

function note(layer: Patch[number], tape: number): Note {
  const { wave, offset, pitch, filter, cutoff, gain, delay, duration, room, pan } = layer;
  const envelope = gain.length === 4 ? gain[2] : undefined;
  const release = gain[gain.length - 1];
  const simple = (curve: typeof pitch) => curve[0].mode === "set" && !curve[0].seconds &&
    (curve.length === 1 || (curve.length === 2 && curve[1].mode === "exponential"));
  const route = [filter !== "none" && "filter", "gain", room && "room", pan && "pan", "out"].filter(Boolean);
  if (layer.mods || layer.voice || layer.fm || layer.unison || layer.resonance !== 0.7 ||
      route.join() !== layer.route.join() || !simple(pitch) || !simple(cutoff) ||
      gain.length < 3 || gain.length > 4 || gain[0].value || gain[0].seconds || gain[1].mode !== "linear" ||
      (envelope && (envelope.mode !== "set" || envelope.value !== gain[1].value)) ||
      release.mode !== "exponential" || release.value !== 0.0001 || release.seconds !== duration) {
    throw Error("Unsupported Prism instrument: " + JSON.stringify(layer));
  }
  const oscillator = waves.indexOf(wave), kind = filters.indexOf(filter);
  if (oscillator < 0 || kind < 0) throw Error("Unknown Prism oscillator or filter");
  return {
    shape: [oscillator, ms(pitch[1]?.seconds ?? 0), kind, kind ? cutoff[0].value : 0,
      cutoff[1]?.value ?? 0, ms(cutoff[1]?.seconds ?? 0), gain[1].value, ms(gain[1].seconds),
      ms(envelope?.seconds ?? 0), ms(duration), room, pan, ms(delay)],
    tone: wave === "noise" ? [offset * tape] : [pitch[0].value, pitch[1]?.value ?? 0],
  };
}

function checkMaster(master: Master, kernels: Curves) {
  const { noise, reflections, transfer } = master;
  if (master.seconds !== 2 || noise.seconds !== 4 || noise.tables.map(t => t.length).join() !== "43,47,53,59" ||
      noise.offsets.join() !== "0,2097152,4194304" ||
      reflections.length !== 129 || transfer.length !== 129 || reflections.some((value, i) => {
        const [reflection, sample] = kernels.room(0, 0, i);
        return reflection !== value || Math.fround(sample) !== Math.fround(transfer[i]);
      }) || noise.tables.some(t => t.some((value, i) => kernels.noise(0, 0, t.length, i) !== value))) {
    throw Error("Prism's room or noise generator differs from Beats");
  }
}

export async function soundtrack(wasm: BufferSource, read: (path: string) => string, kernels: Curves): Promise<Soundtrack> {
  const beats = (name: string) => read("beats/" + name + ".stor");
  const stork = read("stork.stor");
  const setup = prelude(stork, read("plot/sliders.stor"), beats("notebook"), beats("library"),
    beats("sound"), beats("perform"), beats("plots"), beats("lyrics"));
  const notebook = (name: string) => [...setup, ...blocks(read("prism/" + name + ".stor"))];
  const music = notebook("music");
  const overdub = [...music, ...blocks(read("prism/accents.stor"))];
  const { call } = createWorkspace(await createVM(wasm), beats("workspace"), setup, {});
  const frame = createReader(await createVM(wasm), stork, beats("score"));
  const vm = await createVM(wasm);

  function compileBar(lines: string[], bar: number) {
    vm.init();
    vm.recv(0, 0, call("compile", { lines, bar, inspecting: false }));
    vm.advance(0, barStepLimit);
    if (vm.status() !== HALT) throw Error(`Prism music, bar ${bar}: ${vm.error() || "instruction limit"}`);
    return frame(vm.result(0)!, lines.length).score;
  }

  let score = compileBar(music, 0);
  const tick = ms(score.clock.offsets[2]) / 2;
  const swing = ms(score.clock.offsets[1]) - tick;
  const bars: Bar[] = [];

  // Use Beats' own cue order so simultaneous attacks mix in the same order.
  function bar({ steps, cues, master }: typeof score, order = parts): Bar {
    checkMaster(master, kernels);
    return steps.map((step, i) => {
      const voices = Array.from({ length: order.length }, (): Note[] => []);
      let last = -1;
      step.forEach((patch, j) => {
        const part = order.indexOf(cues[i][j][0]);
        if (part <= last) throw Error("Unexpected Prism voice or order");
        voices[part] = patch.map(layer => note(layer, master.noise.seconds));
        last = part;
      });
      return voices;
    });
  }

  for (;;) {
    if (bars.length >= 128) throw Error("Prism music must loop within 128 bars");
    if (score.steps.length !== 16 || score.clock.offsets.some((time, i) => ms(time) !== tick * i + swing * (i % 2))) {
      throw Error("Prism requires a regular swung sixteenth-note clock");
    }
    const extra = bar(compileBar(overdub, bars.length), accents);
    bars.push(bar(score).map((step, i) => step.concat(extra[i])));
    if (!score.next) break;
    score = compileBar(music, score.next);
  }
  const effects = bar(compileBar(notebook("effects"), 0));
  return { tick, swing, bars, effects };
}

function ms(seconds: number) {
  const value = Math.round(seconds * 1000);
  if (Math.abs(value / 1000 - seconds) > 1e-10) throw Error("Sub-millisecond Prism event");
  return value;
}

// A voice combines up to three layers. The same envelope can play many
// pitches, and the same tuning can be shared by different instruments.
function bank() {
  const rows: number[][] = [];
  const ids = new Map<string, number>();
  function add(row: number[]) {
    const key = row.join();
    if (!ids.has(key)) {
      if (rows.length === 255) throw Error("Prism instrument bank full");
      ids.set(key, rows.push(row)); // 0 is silent
    }
    return ids.get(key)!;
  }
  return { rows, add };
}

export function encode({ tick, swing, bars, effects }: Soundtrack) {
  if (effects.length !== 6 || !bars.length || !Number.isInteger(tick) || tick <= Math.abs(swing)) {
    throw Error("Invalid Prism clock or effects");
  }
  const instruments = bank(), tunings = bank();
  // Bar zero is addressed directly by the game. The transport loops over
  // bars 1..N. Each part selects its rhythm and melody independently.
  const arrangement = [effects, ...bars];
  const voices = parts.length + accents.length;
  const words = [bars.length, tick, swing, 0, 0, voices];
  const directory = words.length;
  words.length += arrangement.length * voices;
  const patterns = new Map<string, number>();
  function pattern(values: number[]) {
    const key = values.join();
    if (!patterns.has(key)) {
      patterns.set(key, words.length);
      words.push(...values);
    }
    return patterns.get(key)!;
  }

  for (let part = 0; part < voices; part++) {
    for (const [i, bar] of arrangement.entries()) {
      const rhythm = Array(16).fill(0), melody: number[] = [];
      bar.forEach((step, beat) => {
        const layers = step[part];
        if (!layers?.length) return;
        if (layers.length > 3) throw Error("Prism supports three layers per voice");
        let hit = melody.length << 24, pitches = 0;
        layers.forEach(({ shape, tone }, j) => {
          hit |= instruments.add(shape) << (8 * j);
          pitches |= tunings.add(tone) << (8 * j);
        });
        rhythm[beat] = hit;
        melody.push(pitches);
      });
      words[directory + part * arrangement.length + i] = pattern(rhythm) | (pattern(melody) << 16);
    }
  }

  // A Form u32[] followed by the two Web Audio banks. Addresses are byte
  // offsets within this segment, biased for the one-based layer indices.
  const shapes = 8 + 4 * words.length, tones = shapes + instruments.rows.length * 52;
  words[3] = shapes - 52;
  words[4] = tones - 8;
  const data = new Uint8Array(tones + tunings.rows.length * 8);
  if (data.length > 24576) throw Error("Prism score exceeds the 24 KiB music region");
  const view = new DataView(data.buffer);
  view.setUint32(0, words.length, true);
  words.forEach((word, i) => view.setUint32(8 + i * 4, word, true));
  instruments.rows.flat().forEach((value, i) => view.setFloat32(shapes + 4 * i, value, true));
  tunings.rows.forEach(([pitch, bend], i) => {
    const pos = tones + i * 8;
    // Noise keeps its exact tape position in place of two F32 frequencies.
    if (bend === undefined) view.setFloat64(pos, pitch, true);
    else {
      view.setFloat32(pos, pitch, true);
      view.setFloat32(pos + 4, bend, true);
    }
  });
  return data;
}
