import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { createController } from "../src/evaluate";
import { run } from "../src/studio-run";
import { pack, validate } from "../src/picture/gpu";

const read = path => readFileSync("src/" + path + ".stor", "utf8").trim();

async function studio(page) {
  const { vm } = await runtime();
  const controller = createController(vm, stork, read(page + "/examples") + "\n" + read("studio"));
  const files = Object.fromEntries(readdirSync("src/" + page).filter(name => name.endsWith(".stor"))
    .map(name => [name.slice(0, -5), read(page + "/" + name.slice(0, -5))]));
  const [, choices] = controller("init", files);
  const worker = (await runtime()).vm;
  const render = ([, , time, , source]) => run(worker, {
    program: stork + "\n" + source, width: page === "picture" ? 16 : 0, time,
  });
  return { controller, choices, render };
}

test.each(["text", "yourself", "picture"])("%s compiles each gallery program and restores drafts", async page => {
  const { controller, choices, render } = await studio(page);
  const examples = readdirSync("src/" + page)
    .filter(name => name.endsWith(".stor") && !["pack.stor", "library.stor", "examples.stor"].includes(name));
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

test("shader validation accounts for every pop, push, rotation and stack limit", async () => {
  const { vm } = await runtime();
  const compiler = [stork, read("picture/library"), read("picture/pack")].join("\n");
  for (const code of ["x y t", "x y t rot", "x y over swap", "x #f64 2 * cos sea"]) {
    expect(pack(vm, compiler, code), code).toBeDefined();
  }
  for (const code of ["", "x y", "x y t x", "x over y", "x y rot x", "x swap y t", "dup x y",
    "drop x y t x", "x + x y t", "sin x y t", "x eval y t", "x ".repeat(17) + "drop ".repeat(14),
    "x y t " + "abs ".repeat(158)]) {
    expect(pack(vm, compiler, code), code).toBeUndefined();
  }
  expect(validate([[-48, 1e55], [128, 0], [129, 0]])).toBe(false);
  for (const name of ["plasma", "tunnel", "iris", "ripples", "tiles", "silk", "eclipse", "loom"]) {
    expect(pack(vm, compiler, read("picture/" + name)), name).toBeDefined();
  }
});

test("the shader can evaluate and reuse quotations without executing the other branch", async () => {
  const { vm } = await runtime();
  const compiler = [stork, read("picture/library"), read("picture/pack")].join("\n");
  for (const code of [
    "x y < [ x ] [ y ] if y t",
    "x [ dup ] eval t",
    "[ x ] dup eval swap eval t",
    "x y <= [ x t >= [ x ] [ y ] if ] [ t ] if y t",
    "x y t #t #f | [ swap ] when",
    "x y t #t [ ] [ ] if",
    "#f [ #f64 -1 sqrt ] [ x ] if y t",
  ]) expect(pack(vm, compiler, code), code).toBeDefined();
  for (const code of [
    "x y t if", "x y t #f [ drop ] when", "x y = [ x ] [ #t ] if y t",
    "x y t #t [ ] [ drop drop drop drop ] if", "[ dup eval ] dup eval",
    "x y t #t [ " + "x ".repeat(15) + "drop ".repeat(15) + " ] when",
    "x #f y", "x y < sin x y", "x y & x t", "x y t halt",
  ]) expect(pack(vm, compiler, code), code).toBeUndefined();
  expect(validate([[-11, -1], [48, 0], [128, 0], [129, 0], [130, 0]])).toBe(false);
});

test("a worker resets between bad drafts and valid pictures", async () => {
  const { vm } = await runtime();
  const draw = code => run(vm, { program: stork + "\n" + read("picture/library") +
    "\ndef shade ( " + code + " ) raster", width: 4 });
  expect(() => draw("x x y t")).toThrow(/three/);
  expect(() => draw("x y #f64 0 #f64 0 /")).toThrow();
  expect([...draw("x abs y abs t").slice(0, 4)]).toEqual([191, 128, 0, 255]);
  expect(() => run(vm, { program: stork + '\n"a" "b"' })).toThrow(/one string/);
});
