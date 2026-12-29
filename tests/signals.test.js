import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { compile } from "../src/picture/gpu";
import { signalCount, signalNames } from "../src/picture/signals";
import { prepare, run } from "../src/studio-run";

const source = name => readFileSync(`src/${name}.stor`, "utf8");
const library = stork + "\n" + source("picture/library");
const compiler = library + "\n" + source("picture/pack");
const setup = [compiler, source("plot/sliders"), source("picture/controls")].join("\n");

test("concert uniforms and CPU host words agree for every signal", async () => {
  const { vm } = await runtime();
  const signals = signalNames.map((_, i) => (i + 1) / 16);
  for (let first = 0; first < signalNames.length; first += 3) {
    const code = signalNames.slice(first, first + 3).join(" ");
    const program = library + "\ndef shade ( " + code + " ) raster";
    const pixels = run(vm, { program, width: 1, height: 1, signals });
    expect(Array.from(pixels)).toEqual([...signals.slice(first, first + 3).map(v => Math.round(v * 255)), 255]);
    for (const wgsl of [false, true]) {
      const shader = compile(vm, compiler, code, undefined, wgsl, true);
      expect(shader?.ops).toEqual([[139 + first, 0], [140 + first, 0], [141 + first, 0]]);
      for (let i = 0; i < 3; i++) {
        const input = first + i;
        expect(shader.source).toContain(`s${i} = music[${Math.floor(input / 4)}][${input % 4}];`);
      }
    }
  }
});

test("signals follow the slider scope and stay out of ordinary pictures", async () => {
  const { vm } = await runtime();
  const code = "kick beat high";
  const program = library + "\ndef shade ( " + code + " ) raster";
  expect(() => run(vm, { program, width: 1, height: 1 })).toThrow();
  for (const wgsl of [false, true]) {
    expect(compile(vm, compiler, code, undefined, wgsl)).toBeUndefined();
    const slider = compile(vm, compiler, code, "{ kick #f64 0.25 }", wgsl, true);
    expect(slider?.ops).toEqual([[-48, 0.25], [140, 0], [150, 0]]);
    expect(compile(vm, compiler, "x y t", undefined, wgsl).source).not.toContain("music");
  }
});

test.each(["bloom", "scope", "tide", "prism", "orbit", "flare", "wormhole", "liquid", "spectrum"])(
  "%s compiles for both GPUs and responds independently to time and sound", async name => {
    const { vm } = await runtime();
    const draft = source("concert/" + name);
    const { code, program, vars, controls } = prepare(vm, setup, `{ 'code ${JSON.stringify(draft)} } prepare`);
    expect(controls.map(row => row[0])).toContain("speed");
    const gl = compile(vm, compiler, code, vars, false, true);
    const gpu = compile(vm, compiler, code, vars, true, true);
    expect(gl.source).toContain(" = music[");
    expect(gpu.ops).toEqual(gl.ops);
    const frame = (level, time, source = program) => run(vm, {
      program: library + "\n" + source, width: 48, height: 30, time,
      signals: Array.from({ length: signalCount }, (_, i) => i < 2 ? 0 : level),
    });
    const lit = frame(0.65, 750);
    expect(lit).not.toEqual(frame(0, 750));
    expect(lit).not.toEqual(frame(0.65, 1200));

    const still = prepare(vm, setup, `{ 'code ${JSON.stringify(draft)} 'values { 'speed #f64 0 } } prepare`);
    expect(frame(0.65, 750, still.program)).toEqual(frame(0.65, 1200, still.program));
    expect(frame(0.65, 750, still.program)).not.toEqual(frame(0, 750, still.program));
  });
