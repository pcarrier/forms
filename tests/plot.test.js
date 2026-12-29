import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createController, unpack } from "../src/evaluate";
import { drawing } from "../src/plot/drawing";
import { penPrelude } from "../src/plot/series";
import { createCompiler } from "../compiler/index.mjs";
import { runtime, stork } from "../wat/harness.mjs";

const source = name => readFileSync("src/plot/" + name + ".stor", "utf8").trim();
const lines = {
  vortex: [280, 50000], bloom: [45 * 16, 500 * 96], shell: [145 * 4, 12000 * 4],
  orbit: [55 * 24, 2000 * 24], canopy: [1023, 2 ** 16 - 1], dragon: [1024, 2 ** 17],
  koch: [3 * 4 ** 4, 3 * 4 ** 7], hilbert: [4 ** 5 - 1, 4 ** 8 - 1],
  levy: [2 ** 11, 2 ** 17], gasket: [3 ** 7, 3 ** 11], gosper: [7 ** 4, 7 ** 6],
  carpet: [2344, 149800], fern: [2242, 128840], crystal: [6 * 7 ** 3, 6 * 7 ** 5],
};
const files = Object.fromEntries([...Object.keys(lines), "pen", "sliders"].map(name => [name, source(name)]));
const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const loadPen = penPrelude(compile, stork, source("series"));
const command = (commands, name) => commands.find(([type]) => type === name)?.slice(1);

async function editor() {
  const { vm } = await runtime();
  const run = createController(vm, stork, source("workspace"));
  const gallery = run("init", files);
  const send = (event, data = {}) => run("handle", { event, ...data });
  async function draw(event, data) {
    const [id, program] = command(send(event, data), "render");
    const stack = await plot(program);
    expect(stack).toHaveLength(4);
    const [path, pen, controls, words] = stack;
    const reply = send("resolved", { id, error: "", length: path.length, controls, words });
    expect(command(reply, "words")).toEqual([words]);
    if (event === "navigate" || event === "edit") expect(command(reply, "sliders")).toEqual([controls]);
    return { path, pen, controls, words };
  }
  function share() {
    const params = run("share");
    return params && Object.fromEntries(params);
  }
  return { gallery, send, draw, share, fit: box => run("fit", box) };
}

async function plot(program, compiled = true) {
  const vm = await runtime();
  loadPen(vm.vm, compiled);
  vm.recv(program);
  vm.advance(0x7fffffff);
  const [, status, , , error, , stack] = vm.snapshot();
  if (status[1] !== "HALT") throw Error(error[1] || "instruction limit");
  return unpack(stack);
}

test("jump leaves no mark and nested branches restore position and heading, preserving ink", async () => {
  const [path, [x, y, angle]] = await plot(`${files.pen}
    #u32 2 jump
    [ #f64 90 turn #u32 3 forward
      [ #f64 -180 turn #u32 2 forward ] branch
      #u32 1 forward ] branch
    #u32 4 forward`);
  expect(path).toEqual(["M0 -20000L30000 -20000", "M30000 -20000L10000 -20000",
    "M30000 -20000L40000 -20000", "M0 -20000L0 -60000"]);
  expect([x, angle]).toEqual([0, 0]);
  expect(y).toBeCloseTo(-6, 7);
});

test("fractional moves keep full precision through multiple revolutions", async () => {
  for (const angle of [-756.3, -120, 0, 90, 225, 1087.5]) {
    const [, [x, y]] = await plot(`${files.pen}
      #f64 ${angle} turn #u32 100 [ #f64 0.01 forward ] repeat`);
    const radians = angle * Math.PI / 180;
    expect(x).toBeCloseTo(Math.sin(radians), 8);
    expect(y).toBeCloseTo(-Math.cos(radians), 8);
  }
});

test("the compiled sine agrees with the Form definition at quadrant boundaries and fractional angles", async () => {
  const angles = ["-0", "0", "-360", "-270", "-180", "-90", "90", "180", "270", "360",
    "89.99999", "90.00001", "-1314.25", "768.5", "1087.25"];
  const program = files.pen + "\n" + angles.map(x => `#f64 ${x} sine`).join(" ");
  expect(await plot(program)).toEqual(await plot(program, false));
});

test("the plot worker reuses its compiler and replays the Form sine for debugging", async () => {
  const replies = [];
  let downloads = 0;
  vi.stubGlobal("fetch", async url => {
    const name = String(url).includes("compiler") ? "compiler" : "storm";
    if (name === "compiler" && ++downloads === 1) return new Response(null, { status: 503 });
    return new Response(readFileSync("wasm/" + name + ".wasm"));
  });
  vi.stubGlobal("self", { postMessage: reply => replies.push(reply) });
  vi.stubGlobal("onmessage", null);
  try {
    await import("../src/worker");
    const send = data => onmessage({ data });
    // A sketch may shadow an operator used inside the compiled helper.
    const program = files.pen + ' { < ( "shadowed" fault ) } enter #f64 37 turn #u8 2 forward [ ] [ ]';
    const draw = id => send({ id, mode: "plot", program });
    send({ plot: [stork, source("series")] });
    draw(1);
    draw(2);
    send({ debug: "open" });
    send({ debug: "step" });
    send({ debug: "run" });
    send({ debug: "close" });
    draw(3);
    await vi.waitFor(() => expect(replies).toHaveLength(6), { interval: 5 });
    const [error, first, opened, step, run, last] = replies;
    expect(error.error).toContain("compiler");
    expect(downloads).toBe(2);
    expect(first.drawing.path).toBe(last.drawing.path);
    expect(opened.debug[1][1]).toBe("HALT");
    expect(opened.debug[6][1][1][1]).toBe(first.drawing.path);
    const scope = opened.debug[5].find(c => c[1]?.[1] === "~series~");
    expect(scope[2][2][0]).toBe(11); // Quotation, visible down to each operation.
    expect(Number(step.debug[2][1])).toBe(1);
    expect(run.debug[6]).toEqual(opened.debug[6]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("every gallery sample and its largest setting draw within the worker budget", async () => {
  const { gallery, draw } = await editor();
  const samples = gallery.filter(([type]) => type === "sample");
  expect(samples.map(([, key]) => key).sort()).toEqual(Object.keys(lines).sort());
  for (const [, preset, , , program] of samples) {
    const result = await plot(program);
    expect(result, preset).toEqual(await plot(program, false));
    const [sample, , controls, words] = result;
    expect(words).toEqual([]);
    const values = Object.fromEntries(controls.map(([key, , max]) => [key, String(max)]));
    const { path, controls: largest } = await draw("navigate", { preset, values });
    for (const [key, , max, , , value] of largest) expect(value, preset + "." + key).toBe(max);
    expect([sample.length, path.length], preset).toEqual(lines[preset]);
    expect(path.every(line => /^M-?\d+ -?\d+L-?\d+ -?\d+$/.test(line))).toBe(true);
  }
}, 60000);

test("suggestions follow live sketch bindings even when the sketch shadows STORK", async () => {
  const { draw } = await editor();
  const code = `[ copies 1 4 1 ] #u32 2 slider
    def petal ( copies forward )
    petal
    copies #u32 2 = [ { pair #t } enter ] when
    { temporary #t } enter leave
    #t enter
    { 'label #f each #u8 1 drop #f <contexts #u8 0 } enter`;
  const { words, path } = await draw("navigate", { code });
  expect(path).toEqual(["M0 0L0 -20000"]);
  expect(words).toEqual(expect.arrayContaining(["xorshift64*", "sine", "forward", "slider", "copies", "petal", "pair"]));
  for (const name of ["label", "temporary", "gasket"]) expect(words).not.toContain(name);
  const changed = await draw("slider", { key: "copies", value: 3 });
  expect(changed.words).not.toContain("pair");
  expect(changed.words).toContain("petal");
});

test("subdivide restores depth for siblings and the caller", async () => {
  const [path, [, y], depth] = await plot(`${files.pen}
    { depth #u32 3 } enter
    def split ( [ #u8 1 forward ] [ split split ] subdivide )
    split depth`);
  expect(path).toHaveLength(8);
  expect(y).toBeCloseTo(-8);
  expect(depth).toBe(3);
});

test("Dragon draws and shares 15 folds at its default angle", async () => {
  const { draw, send, share } = await editor();
  await draw("navigate", { preset: "dragon" });
  const { path, controls } = await draw("slider", { key: "folds", value: 15 });
  expect(controls.find(row => row[0] === "folds")[2]).toBe(17);
  expect(path).toHaveLength(32768);
  expect(share()).toEqual({ preset: "dragon", ink: "Iris", "v.folds": "15" });
  send("toggle", { time: 0 });
  expect(command(send("frame", { time: 3000 }), "trace"))
    .toEqual([16384, 32768, true, true, "16384 / 32768", "Pause"]);
});

test("trace takes six seconds, pauses on seek and stops at the last stroke", async () => {
  const { send } = await editor();
  const [id] = command(send("navigate"), "render");
  send("resolved", { id, error: "", length: 280 });
  expect(send("toggle", { time: 100 })).toEqual([["trace", 0, 280, true, false, "0 / 280", "Pause"]]);
  expect(send("frame", { time: 3100 })).toEqual([["trace", 140, 280, true, true, "140 / 280", "Pause"]]);
  expect(send("seek", { value: 70 })).toEqual([["trace", 70, 280, false, true, "70 / 280", "Trace"]]);
  expect(send("frame", { time: 9000 })).toEqual([]);
  send("toggle", { time: 9100 });
  expect(send("frame", { time: 10600 })).toEqual([["trace", 140, 280, true, true, "140 / 280", "Pause"]]);
  expect(send("frame", { time: 20000 })).toEqual([["trace", 280, 280, false, false, "280 / 280", "Trace"]]);
});

test("a sketch defines its own typed sliders and shares the drawing with edited values", async () => {
  const { draw, share } = await editor();
  const code = `[ copies 1 4 1 ] #u32 2 slider
    [ rotation 0 180 0.1 "°" ] #f64 90 slider
    [ distance -5 5 1 ] #i32 -2 slider
    copies [ rotation turn distance forward ] repeat`;
  const start = await draw("navigate", { preset: "dragon", code });
  expect(start.controls).toEqual([
    ["copies", 1, 4, 1, "", 2, expect.any(String)],
    ["rotation", 0, 180, 0.1, "°", 90, expect.any(String)],
    ["distance", -5, 5, 1, "", -2, expect.any(String)],
  ]);
  expect(start.path).toEqual(["M0 0L-20000 0", "M-20000 0L-20000 -20000"]);
  const rotated = await draw("slider", { key: "rotation", value: 88.5 });
  expect(rotated.pen[2]).toBe(177);
  const changed = await draw("slider", { key: "copies", value: 3 });
  expect(changed.path).toHaveLength(3);
  const { preset, ink, code: text, ...params } = share();
  expect(text).toBe(code);
  expect(params).toEqual({ "v.copies": "3", "v.rotation": "88.5" });
  const values = Object.fromEntries(Object.entries(params).map(([key, value]) => [key.slice(2), value]));
  const other = await editor();
  expect(await other.draw("navigate", { preset, ink, code: text, values })).toEqual(changed);
  // Changing a declaration clears only its own override.
  const edited = await draw("edit", { code: code.replace("#u32 2", "#u32 1") });
  expect(edited.path).toEqual(changed.path.slice(0, 1));
  expect(share()).not.toHaveProperty(["v.copies"]);
});

test("invalid slider declarations fault in the sketch VM", async () => {
  for (const [declaration, error] of [
    ["[ d 5 1 1 ] #u32 3 slider", /increasing bounds/],
    ["[ d 1 5 0 ] #u32 3 slider", /positive step/],
    ["[ d 1 5 2 ] #u32 2 slider", /on a step/],
    ["[ d 1 5 0.1 ] #u32 3 slider", /whole bounds/],
    ["[ d 1 5 1 ] #u32 3 slider [ d 1 5 1 ] #u32 2 slider", /Duplicate slider/],
  ]) {
    const { draw } = await editor();
    await expect(draw("navigate", { code: declaration + " d forward" })).rejects.toThrow(error);
  }
});

test("presets keep separate drafts and links omit unedited code", async () => {
  const { send, share } = await editor();
  const code = 'unclosed "🐜';
  send("navigate", { preset: "dragon", code });
  send("ink", { key: "Chalk" });
  send("choose", { key: "orbit" });
  expect(share()).not.toHaveProperty("code");
  const back = send("choose", { key: "dragon" });
  expect(command(back, "page").slice(0, 2)).toEqual(["dragon", code]);
  expect(share()).toEqual({ preset: "dragon", code, ink: "Chalk" });
  expect(command(send("reset"), "page")[1]).toBe(files.dragon);
  expect(share()).not.toHaveProperty("code");
  send("edit", { code: "π".repeat(2049) });
  expect(share()).toBeNull();
});

test("a stale reply runs only the latest draft and failures preserve the last drawing", async () => {
  const { send } = await editor();
  const [id] = command(send("navigate"), "render");
  send("resolved", { id, error: "", length: 280 });
  const [stale] = command(send("edit", { code: "first" }), "render");
  expect(send("edit", { code: "second" })).toEqual([["status", "Drawing…", "", true, false]]);
  expect(send("edit", { code: "latest" })).toEqual([["status", "Drawing…", "", true, false]]);
  const reply = send("resolved", { id: stale, error: "", length: 10 });
  expect(reply).toEqual([["render", expect.any(Number), expect.stringContaining("latest")]]);
  expect(send("resolved", { id: reply[0][1], error: "broken" })).toEqual([["status", "Check code", "broken", true, false]]);
  const huge = send("edit", { code: "🐜".repeat(1025) });
  expect(huge.at(-1)).toEqual(["status", "Check code", "Use up to 4 KiB of Form code.", true, false]);
  expect(command(huge, "render")).toBeUndefined();
  expect(send("toggle", { time: 0 })).toEqual([["trace", 0, 280, true, false, "0 / 280", "Pause"]]);
});

test("the worker packs a seekable path and rejects malformed drawing data", async () => {
  const { vm, recv, advance } = await runtime();
  loadPen(vm, true);
  recv(`${files.pen} #u8 1 forward #f64 90 turn #u8 2 forward [ ] [ "forward" ]`);
  advance();
  const [, , stack] = JSON.parse(vm.result(0));
  const { path, offsets, controls, words } = drawing(stack);
  expect(path).toBe("M0 0L0 -10000M0 -10000L20000 -10000");
  expect(path.slice(0, offsets[0])).toBe("");
  expect(path.slice(offsets[0], offsets[1])).toBe("M0 0L0 -10000");
  expect(path.slice(offsets[1], offsets[2])).toBe("M0 -10000L20000 -10000");
  expect(controls).toEqual([]);
  expect(words).toEqual(["forward"]);
  const [, lines, pen] = stack;
  expect(() => drawing([11, [11], pen, [11], [11]])).toThrow("Use forward");
  expect(() => drawing([11, [11, [9, "M1 2L3 4Z"]], pen, [11], [11]])).toThrow("Expected a line");
  expect(() => drawing([11, lines, [11, [48, "nan"], ...pen.slice(2)], [11], [11]])).toThrow("Leave just");
  expect(() => drawing([11, lines, pen, [11, [11]], [11]])).toThrow("Invalid sliders");
  expect(() => drawing([11, lines, pen, [11], [11, [3, true]]])).toThrow("Invalid vocabulary");
});

test("refitting a partial trace keeps its position and the link to the full drawing", async () => {
  const { draw, send, fit, share } = await editor();
  await draw("navigate", { preset: "dragon", values: { folds: 8 } });
  const link = share();
  expect(link).toEqual({ preset: "dragon", ink: "Iris", "v.folds": "8" });
  send("seek", { value: 64 });
  const bounds = { x: -40, y: -10, width: 100, height: 80, small: false };
  for (const ratio of [16 / 9, 9 / 16, undefined]) {
    const [box] = fit(ratio ? { ...bounds, ratio } : bounds);
    const [x, y, w, h] = box.split(" ").map(Number);
    expect(w / h).toBeCloseTo(ratio ?? 4 / 3);
    expect(x + w / 2).toBeCloseTo(10);
    expect(y + h / 2).toBeCloseTo(30);
    expect(w).toBeGreaterThan(bounds.width);
    expect(h).toBeGreaterThan(bounds.height);
  }
  expect(command(send("toggle", { time: 0 }), "trace").slice(0, 3)).toEqual([64, 256, true]);
  expect(share()).toEqual(link);
});

test("the gallery fits a batch of thumbnails in order without changing the main drawing", async () => {
  const { vm } = await runtime();
  const run = createController(vm, stork, source("workspace"));
  run("init", files);
  const point = { x: 4, y: -3, width: 0, height: 0, small: true };
  const wide = { x: -1, y: 1, width: 50, height: 0, small: true };
  const main = run("fit", { ...wide, small: false });
  expect(main).toHaveLength(7);
  const batch = run("fit-gallery", [point, wide]);
  expect(batch).toEqual([run("fit", point), run("fit", wide)]);
  expect(batch.map(row => row.length)).toEqual([2, 2]);
  expect(run("fit", { ...wide, small: false })).toEqual(main);
});
