import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { createController } from "../src/evaluate";
import { prepare, run } from "../src/studio-run";
import { raster } from "./raster";
import { compile } from "../src/picture/gpu";

const read = path => readFileSync("src/" + path + ".stor", "utf8").trim();
const library = [stork, read("picture/library")].join("\n");
const compiler = [library, read("picture/pack")].join("\n");
const setup = [compiler, read("plot/sliders"), read("picture/controls")].join("\n");

async function studio(page) {
  const { vm } = await runtime();
  const controller = createController(vm, stork, read(page + "/examples") + "\n" + read("studio"));
  const files = Object.fromEntries(readdirSync("src/" + page).filter(name => name.endsWith(".stor"))
    .map(name => [name.slice(0, -5), read(page + "/" + name.slice(0, -5))]));
  const [, choices] = controller("init", files);
  const worker = (await runtime()).vm;
  const picture = request => prepare(worker, setup, request);
  const render = ([, , time, , source], frame = {}) => page === "picture"
    ? raster(picture(source)).draw(frame.width ?? 16, frame.height ?? 12, frame.time ?? time)
    : run(worker, { program: stork + "\n" + source });
  return { controller, choices, render, picture };
}

test.each(["text", "yourself", "picture"])("%s compiles each gallery program and restores drafts", async page => {
  const { controller, choices, render } = await studio(page);
  const examples = readdirSync("src/" + page)
    .filter(name => name.endsWith(".stor") && !["pack.stor", "controls.stor", "viewer.stor", "library.stor", "examples.stor"].includes(name));
  expect(choices.map(([key]) => key + ".stor").sort()).toEqual(examples.sort());
  const first = controller("navigate", { preset: "missing" });
  expect(first[0]).toBe(choices[0][0]);
  for (const [key] of choices) {
    const view = controller("choose", { key });
    expect(view[1]).toBe(read(page + "/" + key));
    expect(render(view).length).toBeGreaterThan(0);
    if (page === "picture") expect(view[4]).toBe(controller("sample", { key }));
  }
  const key = first[0];
  controller("choose", { key });
  const code = first[1] + " ";
  controller("edit", { code });
  controller("choose", { key: choices[1][0] });
  expect(controller("choose", { key })[1]).toBe(code);
  expect(Object.fromEntries(controller("share"))).toEqual({ preset: key, code });
  expect(controller("reset")).toEqual(first);
  expect(controller("edit", { code: "é".repeat(4097) })[4]).toBe("");
});

test("Form text preserves the exact seed and wraps at the end of the U32 range", async () => {
  const { controller, render } = await studio("text");
  const code = "seed >str";
  expect(render(controller("navigate", { value: 4294967295, code }))).toBe("4294967295");
  expect(render(controller("next"))).toBe("0");
  expect(Object.fromEntries(controller("share"))).toEqual({ preset: "night", seed: "0", code });
});

test("Form yourself compares generations and restores the actual previous program", async () => {
  const { controller, render } = await studio("yourself");
  const quine = render(controller("navigate"));
  expect(controller("compare", { output: quine })).toEqual(["Exact copy", "33 bytes"]);
  const tick = controller("choose", { key: "clock" });
  const tock = controller("next", { output: render(tick) });
  expect(controller("compare", { output: render(tock) })[0]).toBe("Two-step cycle");
  expect(controller("back")).toEqual(tick);
});

test("the WebAssembly renderer completes a 160 px frame with repeated rotations", async () => {
  const { controller, render } = await studio("picture");
  const mirrors = controller("navigate", { preset: "mirrors" });
  expect(render(mirrors, { width: 160, height: 120 })).toHaveLength(160 * 120 * 4);
});

test("HypnoToad matches the original GLSL at pixel centers across times and aspect ratios", async () => {
  const { controller, render } = await studio("picture");
  const first = controller("navigate");
  expect(first[0]).toBe("hypnotoad");
  for (const [width, height, time] of [[16, 12, 0], [24, 10, 750], [8, 14, 3200], [20, 12, 6283]]) {
    const expected = new Uint8ClampedArray(width * height * 4);
    const t = Math.cos(time / 1000), t2 = Math.cos(1.5 * time / 1000);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // GLSL counts rows from the bottom. The canvas reads them from the top.
        const px = ((x + 0.5) / width * 2 - 1) * width / height;
        const py = (height - y - 0.5) / height * 2 - 1;
        const r = Math.hypot(px, py), theta = Math.atan2(py, px);
        expected.set([
          255 * Math.cos(12 * (theta + t) + 10 * r * t + t2),
          255 * Math.cos(11 * (theta + t2) + 9 * r * t + 3 * t),
          255 * Math.cos(10 * (theta + t2) + 8 * r * t + 5 * t2),
          255,
        ], (y * width + x) * 4);
      }
    }
    expect(render(first, { width, height, time })).toEqual(expected);
  }
});

test("a shared picture restores the time and slider overrides without copying the preset", async () => {
  const { controller, picture, render } = await studio("picture");
  const original = controller("navigate", { value: 1234 });
  controller("accept", picture(original[4]).controls);
  const changed = picture(controller("adjust", { "red-arms": 13 }));
  controller("accept", changed.controls);
  const params = Object.fromEntries(controller("share"));
  expect(params).toEqual({ preset: "hypnotoad", time: "1234", "v.red-arms": "13" });
  controller("choose", { key: "tunnel" });
  const back = controller("choose", { key: "hypnotoad" });
  expect(render(back)).not.toEqual(render(original));
  const other = await studio("picture");
  const restored = other.controller("navigate", {
    preset: params.preset, value: +params.time, values: { "red-arms": +params["v.red-arms"] },
  });
  expect(other.picture(restored[4])).toEqual(changed);
  expect(other.render(restored)).toEqual(render(back));
  controller("reset");
  expect(Object.fromEntries(controller("share"))).toEqual({ preset: "hypnotoad" });
});

test("editing one slider invalidates just its own saved value, including unit changes", async () => {
  const { controller, picture } = await studio("picture");
  const code = `[ red 0 1 0.1 "%" ] #f64 0.3 slider
    [ blue 0 1 0.1 ] #f64 0.6 slider
    x #f64 0 < [ red ] [ blue ] if #f64 0 blue`;
  function accept(request) {
    const { controls } = picture(request);
    controller("accept", controls);
    return controls;
  }
  const first = accept(controller("navigate", { code })[4]);
  expect(first).toEqual([
    ["red", 0, 1, 0.1, "%", 0.3, expect.any(String)],
    ["blue", 0, 1, 0.1, "", 0.6, expect.any(String)],
  ]);
  const adjusted = accept(controller("adjust", { red: 0.7, blue: 0.9 }));
  expect(adjusted.map(row => row[5])).toEqual([0.7, 0.9]);
  const edit = code.replace("%", "°");
  const revised = accept(controller("edit", { code: edit })[4]);
  expect(revised[0][6]).not.toBe(first[0][6]);
  expect(revised[1][6]).toBe(first[1][6]);
  expect(revised.map(row => row[5])).toEqual([0.3, 0.9]);
  expect(Object.fromEntries(controller("share"))).toEqual({ preset: "hypnotoad", code: edit, "v.blue": "0.9" });
});

test("invalid slider drafts fail before shading, then valid edits and shared values recover", async () => {
  const { controller, picture, render } = await studio("picture");
  controller("navigate");
  for (const [header, error] of [
    ["[ a 1 0 1 ] #f64 1 slider", /increasing bounds/],
    ["[ a 0 1 0 ] #f64 0 slider", /positive step/],
    ["[ a 0 1 0.2 ] #f64 0.1 slider", /on a step/],
    ["[ a 0 1 1 ] #f64 1 slider [ a 0 1 1 ] #f64 0 slider", /Duplicate slider/],
    ["[ broken", /unclosed vector/],
  ]) {
    const view = controller("edit", { code: header + "\nx y t" });
    expect(() => picture(view[4])).toThrow(error);
  }
  const code = "[ a 0 1 0.2 ] #f64 0.6 slider\na a a";
  for (const a of [-1, 0.3, 2]) {
    const view = controller("navigate", { code, values: { a, unknown: 1 } });
    expect(picture(view[4]).controls[0][5]).toBe(0.6);
    expect([...render(view).slice(0, 4)]).toEqual([153, 153, 153, 255]);
  }
});

test("shader validation accounts for every pop, push, rotation and stack limit", async () => {
  const { vm } = await runtime();
  for (const code of ["x y t", "x y t rot", "x y over swap", "x #f64 2 * cos sea"]) {
    expect(compile(vm, compiler, code), code).toBeDefined();
  }
  for (const code of ["", "x y", "x y t x", "x over y", "x y rot x", "x swap y t", "dup x y",
    "drop x y t x", "x + x y t", "sin x y t", "x eval y t", "x ".repeat(17) + "drop ".repeat(14),
    "x y t " + "abs ".repeat(158)]) {
    expect(compile(vm, compiler, code), code).toBeUndefined();
  }
  expect(compile(vm, compiler, "#f64 1e55 x y")).toBeUndefined();
});

test("the shader can evaluate and reuse quotations without executing the other branch", async () => {
  const { vm } = await runtime();
  for (const code of [
    "x y < [ x ] [ y ] if y t",
    "x [ dup ] eval t",
    "[ x ] dup eval swap eval t",
    "[ x ] #t [ dup ] [ dup ] if eval swap eval t",
    "#t #f = [ x ] dup if y t",
    "x y <= [ x t >= [ x ] [ y ] if ] [ t ] if y t",
    "x y t #t #f | [ swap ] when",
    "x y t #t [ ] [ ] if",
    "#f [ #f64 -1 sqrt ] [ x ] if y t",
  ]) {
    expect(compile(vm, compiler, code), code).toBeDefined();
    expect(raster({ code }).draw(5, 3)).toHaveLength(60);
  }
  for (const code of [
    "x y t if", "x y t #f [ drop ] when", "x y = [ x ] [ #t ] if y t",
    "x y t #t [ ] [ drop drop drop drop ] if", "[ dup eval ] dup eval",
    "#t [ [ x ] ] [ [ x ] ] if eval y t",
    "x y t [ ] [ ] = [ ] when",
    "x y t #t [ " + "x ".repeat(15) + "drop ".repeat(15) + " ] when",
    "x #f y", "x y < sin x y", "x y & x t", "x y t halt",
  ]) expect(compile(vm, compiler, code), code).toBeUndefined();
});

test("a worker resets between bad drafts and valid pictures", async () => {
  const { vm } = await runtime();
  const draw = code => raster({ code }).draw(4, 3);
  expect(() => draw("x x y t")).toThrow(/three/);
  expect(() => draw("x y #f64 0 #f64 0 /")).toThrow();
  // Pixel centers span ±1 horizontally and ±2/3 vertically at 4 × 3.
  const pixels = draw("x y t");
  expect([...pixels.slice(12, 16)]).toEqual([255, 170, 0, 255]);
  expect([...pixels.slice(-4)]).toEqual([255, 0, 0, 255]);
  expect(() => run(vm, { program: stork + '\n"a" "b"' })).toThrow(/one string/);
});
