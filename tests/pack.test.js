import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createController } from "../src/evaluate";
import { prepare, run } from "../src/studio-run";
import { compile as compileShader } from "../src/picture/gpu";
import { maxDepth, maxOps, maxSteps } from "../src/picture/shader";
import { runtime, stork } from "../wat/harness.mjs";

const read = path => readFileSync(`src/${path}.stor`, "utf8").trim();
const source = name => read("picture/" + name);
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

test("the compiler resolves quotations and emits native branches with fixed stack slots", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const compile = code => compileShader(vm, shader, code).source;
  const branch = compile("x y < [ x ] [ y ] if [ dup ] eval t");
  expect(branch).toContain("if (s0 >= 1.0) {");
  expect(branch).toContain("} else {");
  expect(branch).toContain("s1 = s0;");
  expect(branch).not.toMatch(/switch\s*\(|for\s*\(|stack\[/);
  expect(compile("x [ dup ] eval t")).toBe(compile("x dup t"));
  expect(compile("x #f64 0.1 / y t")).toContain("if (s1 == 0.0) return;");
  expect(compile("x sqrt y t")).toContain("if (s0 < 0.0) return;");
  expect(compile("x log y t")).toContain("if (s0 <= 0.0) return;");
});

test("the checker honors the GLSL program, stack, call and execution limits", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const checked = code => compileShader(vm, shader, code);
  const slots = n => "x ".repeat(n) + "drop ".repeat(n - 3);
  const calls = n => "[ ".repeat(n) + "x " + "] eval ".repeat(n) + "y t";
  // Four calls each cost n noops, eval and return. Also count the header,
  // three dups, three channels and the final return from the outer program.
  const repeated = "[ " + "noop ".repeat((maxSteps - 8) / 4 - 2) + "] dup eval dup eval dup eval eval x y t";
  const full = "x y t " + "noop ".repeat(maxOps - 3);
  // Both arms consume the shared budget even though they reuse one body.
  const branches = n => "[ " + "noop ".repeat(n) + "] #t [ dup eval dup eval dup eval ] dup if drop x y t";
  for (const code of [full, slots(maxDepth), calls(maxDepth), repeated, branches(80)]) {
    expect(checked(code), code).toBeDefined();
  }
  for (const code of [full + "noop", slots(maxDepth + 1), calls(maxDepth + 1), repeated + " noop", branches(81)]) {
    expect(checked(code), code).toBeUndefined();
  }
});

test("validation rejects malformed packed headers before the shader reads them", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  function check(header) {
    vm.init();
    vm.recv(0, 0, shader + "\n[ " + header +
      " [ #u8 48 #u8 0 ] [ #u8 128 #u8 0 ] [ #u8 129 #u8 0 ] [ #u8 130 #u8 0 ] ] validate");
    vm.advance(0, 500_000);
    return JSON.parse(vm.result(0))[0][1];
  }
  expect(check("[ #i8 -11 #i32 0 ]")).toBe("HALT");
  for (const header of ["[ #i8 -11 #i32 -1 ]", "[ #i8 -11 #f64 0.5 ]", "[ #i8 -11 #i32 5 ]",
    "[ #i8 -3 #u8 2 ]", "[ #i8 -48 #f64 -1e55 ]"]) {
    expect(check(header), header).toBe("FAULT");
  }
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

test("packed opcodes reproduce every picture at default and extreme slider settings", async () => {
  const { vm } = await runtime();
  const controller = createController(vm, stork, source("examples") + "\n" + read("studio"));
  const files = Object.fromEntries(readdirSync("src/picture").filter(file => file.endsWith(".stor"))
    .map(file => file.slice(0, -5)).map(key => [key, source(key)]));
  const [, choices] = controller("init", files);
  expect(choices).toHaveLength(24);
  const worker = (await runtime()).vm;
  const shader = [stork, library, source("pack")].join("\n");
  const setup = [shader, read("plot/sliders"), source("controls")].join("\n");
  const render = program => run(worker, { program: [stork, library, program].join("\n"), width: 16, time: 750 });
  for (const [preset] of choices) {
    let linkedSource;
    function check(request) {
      const { code, vars, program, controls } = prepare(worker, setup, request);
      const compiled = compileShader(worker, shader, code, vars);
      expect(compiled, preset).toBeDefined();
      const { source, ops } = compiled;
      expect(source, preset).not.toMatch(/\b(?:isinf|isnan)\s*\(/);
      // Slider edits only change uniforms, so WebGL can reuse the linked program.
      linkedSource ??= source;
      expect(source, preset).toBe(linkedSource);
      expect(render(`def shade ( ${expand(ops)} ) raster`), preset).toEqual(render(program));
      controller("accept", controls);
      return controls;
    }
    const initial = check(controller("navigate", { preset })[4]);
    expect(initial.length, preset).toBeGreaterThan(0);
    for (const bound of [1, 2]) {
      const values = Object.fromEntries(initial.map(row => [row[0], row[bound]]));
      const changed = check(controller("adjust", values));
      expect(Object.fromEntries(changed.map(row => [row[0], row[5]])), preset).toEqual(values);
    }
  }
});

test("pack rejects unknown symbols and never executes draft definitions", async () => {
  for (const code of ["#u32 1", "'x", "%36", "( halt )", "def x ( y )", "rgb", "raster"]) {
    const pack = await compiler();
    expect(() => pack(code), code).toThrow();
  }
});
