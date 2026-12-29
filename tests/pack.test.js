import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createController } from "../src/evaluate";
import { prepare } from "../src/studio-run";
import { raster } from "./raster";
import { reference } from "./reference-raster";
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
    [-48, -1.25], [49, 0], [47, 1], [47, 2], [49, 1], [48, 0], [64, 0], [65, 0], [66, 0], [67, 0],
  ]);
  expect(pack("x y t sin cos atan2 sqrt abs floor log")).toEqual(
    Array.from({ length: 10 }, (_, i) => [128 + i, 0]));
  expect(pack("r")).toEqual(pack("x dup * y dup * + sqrt"));
  expect(pack("noop x y > x y >= noop")).toEqual(pack("x y swap < x y swap <="));
});

test("pack preserves nested quotation boundaries and uses the loaded STORK definitions", async () => {
  const pack = await compiler();
  expect(pack("x y < [ #t [ nip ] when ] [ ] if")).toEqual([
    [128, 0], [129, 0], [72, 0], [-11, 6], [-3, 1], [-11, 2],
    [47, 1], [48, 0], [-11, 0], [39, 0], [-11, 0], [39, 0],
  ]);
  expect(pack("[ dup ] eval")).toEqual([[-11, 1], [49, 0], [2, 0]]);
  const { vm } = await runtime();
  const custom = createController(vm, stork + "\ndef twice ( dup + )", library + "\n" + source("pack"));
  expect(custom("pack", { code: "x twice" })).toEqual([[128, 0], [49, 0], [64, 0]]);
});

test("literal picks and rolls each use one checked instruction", async () => {
  const pack = await compiler();
  expect(pack("dup over over2")).toEqual([[49, 0], [49, 1], [49, 2]]);
  expect(pack("#u8 3 pick #u8 3 roll")).toEqual([[49, 3], [47, 3]]);
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const custom = createController(vm, stork + "\ndef pick %48 def roll %48", library + "\n" + source("pack"));
  expect(custom("pack", { code: "dup pick rot roll" })).toEqual([[49, 0], [48, 0], [47, 2], [48, 0]]);
  expect(() => custom("pack", { code: "#u8 0 pick" })).toThrow();
  expect(() => custom("pack", { code: "#u8 0 roll" })).toThrow();
  for (const wgsl of [false, true]) {
    const compile = code => compileShader(vm, shader, code, undefined, wgsl);
    expect(compile("x y t #u8 2 pick +").source).toContain("s3 = s0;");
    expect(compile("x y t #u8 3 pick +")).toBeUndefined();
    expect(compile("x y pick")).toBeUndefined();
    expect(compile("x y #f64 0 pick")).toBeUndefined();
    expect(compile("x y t #u8 0 roll").source).toBe(compile("x y t").source);
    expect(compile("x y t x #u8 3 roll drop").source).toContain(
      "tmp = s0;\ns0 = s1;\ns1 = s2;\ns2 = s3;\ns3 = tmp;");
    expect(compile("[ x ] y t #u8 2 roll eval").source).toContain("s2 = point.x;");
    expect(compile("x y t #u8 3 roll")).toBeUndefined();
    expect(compile("x y t roll")).toBeUndefined();
    expect(compile("x y t #f64 0 roll")).toBeUndefined();
    expect(compile("#u8 0 roll x y t")).toBeUndefined();
  }
});

test("the compiler resolves quotations and emits native branches with fixed stack slots", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const compile = code => compileShader(vm, shader, code).source;
  const branch = compile("x y < [ x ] [ y ] if [ dup ] eval t");
  expect(branch).toContain("if (bool(s0)) {");
  expect(branch).not.toContain(">= 2.0");
  expect(branch).toContain("} else {");
  expect(branch).toContain("s1 = s0;");
  expect(branch).not.toMatch(/switch\s*\(|for\s*\(|stack\[/);
  expect(compile("x [ dup ] eval t")).toBe(compile("x dup t"));
});

test("both GPU targets emit native math without fault exits or pixel checks", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  for (const wgsl of [false, true]) {
    const { source: program } = compileShader(vm, shader, "x y / sqrt y log y x atan2", undefined, wgsl);
    expect(program).toContain("s0 = s0 / s1;");
    expect(program).toContain("s0 = sqrt(s0);");
    expect(program).toContain("s1 = log(s1);");
    expect(program).toContain(wgsl ? "atan2(s2, s3)" : "atan(s2, s3)");
    expect(program).not.toMatch(/\bif\b|\?|atomic|discard|return;|isinf|isnan/);
  }
});

test("shader branches require a boolean even for numeric zero and one", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const compile = code => compileShader(vm, shader, code)?.source;
  expect(compile("x y t #f [ swap ] when")).toContain("if (bool(s3)) {");
  expect(compile("x y t #f [ swap ] #t if")).toBeUndefined();
  for (const test of ["#f64 0", "#f64 1", "#f64 -3.25", "x", "[ ]"]) {
    expect(compile(`${test} [ x ] [ y ] if y t`)).toBeUndefined();
    expect(compile(`x y t ${test} [ swap ] when`)).toBeUndefined();
  }
});

test("both GPU targets guard the entire body of when with a native branch", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  for (const wgsl of [false, true]) {
    const { source: program } = compileShader(vm, shader, "x y t x y < [ sqrt ] when", undefined, wgsl);
    expect(program).toContain("if (bool(s3)) {\ns2 = sqrt(s2);\n}");
    expect(program).not.toContain("} else {");
  }
});

test("the checker honors the GLSL program, stack, call and execution limits", async () => {
  const { vm } = await runtime();
  const shader = [stork, library, source("pack")].join("\n");
  const checked = code => compileShader(vm, shader, code);
  const slots = n => "x ".repeat(n) + "drop ".repeat(n - 3);
  const rolled = n => "x ".repeat(maxDepth) + `#u8 ${n} roll ` + "drop ".repeat(maxDepth - 3);
  expect(checked(rolled(maxDepth - 1)).source).toContain(`s${maxDepth - 1} = tmp;`);
  expect(checked(rolled(maxDepth))).toBeUndefined();
  const calls = n => "[ ".repeat(n) + "x " + "] eval ".repeat(n) + "y t";
  // Push a value, take its absolute value repeatedly, then drop it.
  const body = n => "[ x " + "abs ".repeat(n - 2) + "drop ] ";
  // Four calls each cost n instructions, eval and return. Count the header,
  // three dups, three channels and the final return from the outer program.
  const repeated = body((maxSteps - 8) / 4 - 2) + "dup eval dup eval dup eval eval x y t";
  const full = "x y t " + "abs ".repeat(maxOps - 3);
  // Both arms consume the shared budget even though they reuse one body.
  const branches = n => body(n) + "#t [ dup eval dup eval dup eval ] dup if drop x y t";
  for (const code of [full, slots(maxDepth), calls(maxDepth), repeated, branches(80)]) {
    expect(checked(code), code).toBeDefined();
  }
  for (const code of [full + "abs", slots(maxDepth + 1), calls(maxDepth + 1), repeated + " abs", branches(81)]) {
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
    else if (op === 47 || op === 49) result.push("#u8 " + n + " %" + op);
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
  for (const [preset] of choices) {
    let linkedSource, linkedWGSL;
    function check(request) {
      const { code, vars, controls } = prepare(worker, setup, request);
      const compiled = compileShader(worker, shader, code, vars);
      expect(compiled, preset).toBeDefined();
      const { source, ops } = compiled;
      expect(source, preset).not.toMatch(/\b(?:isinf|isnan)\s*\(/);
      // Slider edits only change uniforms, so WebGL can reuse the linked program.
      linkedSource ??= source;
      expect(source, preset).toBe(linkedSource);
      const gpu = compileShader(worker, shader, code, vars, true);
      expect(gpu?.ops, preset).toEqual(ops);
      expect(gpu.source, preset).toContain("@fragment fn fragment");
      linkedWGSL ??= gpu.source;
      expect(gpu.source, preset).toBe(linkedWGSL);
      const render = (src, bindings) => reference(worker, stork + "\n" + library, src, bindings, 16, 12, 750);
      const expected = render(code, vars);
      expect(render(expand(ops), "{ }"), preset).toEqual(expected);
      expect(raster({ code, vars }).draw(16, 12, 750), preset).toEqual(expected);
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
  for (const code of ["#u32 1", "#u8 0", "#u8 1 %51", "'x", "%36", "( halt )", "def x ( y )", "rgb", "raster"]) {
    const pack = await compiler();
    expect(() => pack(code), code).toThrow();
  }
});
