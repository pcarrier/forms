import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createController } from "../src/evaluate";
import { run } from "../src/studio-run";
import { runtime, stork } from "../wat/harness.mjs";

const source = name => readFileSync(`src/picture/${name}.stor`, "utf8").trim();
const library = source("library");

async function compiler() {
  const { vm } = await runtime();
  const controller = createController(vm, stork, library + "\n" + source("pack"));
  return code => controller("pack", { code });
}

test("pack preserves F64 literals and resolves STORK and host opcodes in order", async () => {
  const pack = await compiler();
  expect(pack("#f64 -1.25 dup swap rot over drop + - * /")).toEqual([
    [-48, -1.25], [36, 0], [51, 0], [50, 0], [37, 0], [48, 0], [64, 0], [65, 0], [66, 0], [67, 0],
  ]);
  expect(pack("x y t sin cos atan2 sqrt abs floor log")).toEqual(
    Array.from({ length: 10 }, (_, i) => [128 + i, 0]));
  expect(pack("r")).toEqual(pack("x dup * y dup * + sqrt"));
});

test("pack preserves nested quotation boundaries and uses the loaded STORK definitions", async () => {
  const pack = await compiler();
  expect(pack("x y < [ #t [ nip ] when ] [ ] if")).toEqual([
    [128, 0], [129, 0], [72, 0], [-11, 5], [-3, 1], [-11, 2],
    [51, 0], [48, 0], [40, 0], [-11, 0], [39, 0],
  ]);
  expect(pack("[ dup ] eval")).toEqual([[-11, 1], [36, 0], [2, 0]]);
  const { vm } = await runtime();
  const custom = createController(vm, stork + "\ndef twice ( dup + )", library + "\n" + source("pack"));
  expect(custom("pack", { code: "x twice" })).toEqual([[128, 0], [36, 0], [64, 0]]);
});

function expand(ops) {
  const result = [];
  for (let i = 0; i < ops.length; i++) {
    const [op, n] = ops[i];
    if (op === -11) {
      result.push("[", expand(ops.slice(i + 1, i + 1 + n)), "]");
      i += n;
    } else if (op === -3) result.push(n ? "#t" : "#f");
    else result.push(op === -48 ? "#f64 " + n : "%" + op);
  }
  return result.join(" ");
}

test("expanded opcodes reproduce every picture in STORM", async () => {
  const pack = await compiler();
  const { vm } = await runtime();
  const render = code => run(vm, {
    program: `${stork}\n${library}\ndef shade ( ${code} ) raster`,
    width: 16, time: 750,
  });
  for (const name of ["plasma", "tunnel", "iris", "ripples", "tiles", "silk", "eclipse", "loom"]) {
    const code = source(name);
    const expanded = expand(pack(code));
    expect(render(expanded), name).toEqual(render(code));
  }
});

test("pack rejects unknown symbols and never executes draft definitions", async () => {
  for (const code of ["#u32 1", "'x", "%36", "( halt )", "def x ( y )", "rgb", "raster"]) {
    const pack = await compiler();
    expect(() => pack(code), code).toThrow();
  }
});
