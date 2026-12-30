import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { example, runtime } from "../wat/harness.mjs";
import createVM, { bindWords, loadVM, RUNNING, HALT, FAULT, YIELD, YIELDED } from "../wat/runtime.js";
import { createCompiler } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const template = readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));

function build(source) {
  return createVM(compile.dynamic(source, template));
}

// Check the observable execution state as well as the result. A skipped
// instruction can leave the right data but the wrong stream or step count.
function progress(vm) {
  const [, , steps, primitive, , , , stream] = JSON.parse(vm.displayVM(0));
  return { steps, primitive, stream };
}

async function parity(source, fault) {
  const reference = await runtime();
  reference.bootstrap();
  reference.recv(source);
  reference.advance();
  const expected = reference.vm.result(0);
  const label = source.slice(0, 100);
  assert.equal(reference.vm.status(), fault ? FAULT : HALT, label);
  if (fault) assert.equal(reference.vm.error(), fault, label);
  const vm = await build(source);
  assert.equal(vm.runCompiled(), expected, label);
  assert.deepEqual(progress(vm), progress(reference.vm), label);
  return vm;
}

test("linked programs run the original playground examples, including recursive definitions", async () => {
  for (const name of ["factorial", "fibonacci", "doublings", "fizzbuzz", "numerals", "prng", "squares"]) {
    await parity(example(name));
  }
});

test("bare compilation omits STORK from the template and linked output", async () => {
  const marker = "dup ( #u8 0 %49 )";
  assert(!template.includes(marker));
  const source = "#u32 6 #u32 7 %66 'ok";
  for (const stork of [true, false, true]) {
    const { bytes, nativeRegions } = await compile.program(source, () => template, { stork });
    assert.equal(Buffer.from(bytes).includes(marker), stork);
    assert(nativeRegions > 0);
    const vm = await createVM(bytes);
    for (let i = 0; i < 2; i++) {
      vm.runCompiled();
      assert.equal(vm.compiledStack(), "[ #u32 42 'ok ]");
    }
    vm.recv(0, 0, "dup");
    vm.advance(0, -1);
    assert.equal(vm.error(), stork ? "" : "undefined symbol dup");
  }
});

test("bare code can use STORK spellings as ordinary names", async () => {
  const bare = { stork: false };
  for (const name of ["def", "literal", "dup", "~while~"]) {
    const { bytes } = compile(name + " #u32 7 %66", { [name]: "u32" }, bare);
    const { instance } = await WebAssembly.instantiate(bytes);
    assert.equal(instance.exports.run(0, 0, 6), 42);
  }
  assert.throws(() => compile("literal #u8 1", {}, bare), /undefined symbol literal/);
  assert.throws(() => compile.shader("x dup y", bare), /undefined symbol dup/);
  assert(WebAssembly.validate(compile.shader("x y t", bare)));
  assert(WebAssembly.validate(compile.shader("x dup y")));
});

test("the Dragon sketch draws the same strokes with the Form pen and sliders", async () => {
  const source = ["series", "sliders", "pen", "dragon"]
    .map(name => readFileSync(new URL("../src/plot/" + name + ".stor", import.meta.url), "utf8"))
    .join("\n");
  await parity(source);
});

test("only dynamic programs load the runtime and a failed link leaves the compiler reusable", async () => {
  const unused = () => assert.fail("unexpected runtime request");
  assert.equal((await compile.program("#u8 3", unused)).resultKind, 19);
  await assert.rejects(compile.program(null, unused), TypeError);
  assert.throws(() => compile.dynamic('"unfinished', template), /unclosed string/);
  assert.throws(() => compile.dynamic("#u8 3", template.subarray(1)), /runtime template/);
  const program = await compile.program("#u8 3 'ok", async () => template);
  assert.equal(program.resultKind, 0);
  const vm = await createVM(program.bytes);
  vm.runCompiled();
  assert.equal(vm.compiledStack(), "[ #u8 3 'ok ]");
});

test("literal, numeric, stack and primitive calls track live bindings", async () => {
  for (const source of [
    "",
    "#i8 127 #i8 1 + #u16 2 #u16 9 %66 #f16 0.5 dup + #f64 -0.0",
    "#u8 1 #u8 2 #u8 3 rot swap over over2 #u8 1 pick #u8 3 roll",
    "#u8 8 #u8 3 { + %65 dup ( #u8 1 %49 ) } enter dup + leave dup +",
    "#u8 8 #u8 3 { + - } enter + leave #u8 2 +",
    "{ dup 'shadow + ( swap ) } enter dup #t + leave dup",
    '"λ" "🐜" + [ #u8 1 #u8 3 #u8 3 ] frequencies',
    "[ #u32 1 ] dup #u32 2 rpush swap #u32 3 rpush",
    '"[ #u8 3 #u8 6 + ]" stor> eval',
  ]) await parity(source);
});

test("run contains direct calls to the selected runtime operations", async () => {
  const { default: binaryen } = await import("binaryen");
  const bytes = compile.dynamic("#u8 3 #u8 4 swap + drop x", template);
  const mod = binaryen.readBinary(bytes);
  try {
    const target = name => binaryen.getExportInfo(mod.getExport(name)).value;
    const { body } = binaryen.getFunctionInfo(mod.getFunction(target("run")));
    const calls = binaryen.getExpressionInfo(body).children.map(binaryen.getExpressionInfo)
      .map(x => x.id === binaryen.IfId ? binaryen.getExpressionInfo(x.condition) : x)
      .filter(x => x.id === binaryen.CallId);
    assert.deepEqual(calls.map(x => x.target), [
      "dynStart", "dynLiteral", "dynLiteral", "dynStack", "dynNumeric",
      "dynPrimitive", "dynEval", "dynFinish",
    ].map(target));
  } finally {
    mod.dispose();
  }
});

test("changes to the instruction stream take priority over subsequent calls", async () => {
  for (const source of [
    "literal missing #u8 2 discard-stream %64 %0 #u8 2 dup +",
    "#t [ [ #u8 8 #u8 2 + ] ] [ ] if eval",
    "#f [ #u8 8 ] [ #u8 2 ] %39 [ dup + ] %2",
    "[ [ #u8 1 ] [ ] [ #u8 2 %64 ] ] become #u8 9",
    "<stream #u8 0 read #f drop",
    "#u8 5 halt #u8 6 +",
  ]) await parity(source);
});

test("faults preserve the original error, stack and unexecuted suffix", async () => {
  for (const [source, message] of [
    ["#u8 3 no-such-word #t", "undefined symbol no-such-word"],
    ["leave dup", "undefined symbol dup"],
    ["#u8 3 + #u8 4", "expected 2 operands"],
    ["#u8 1 #f +", "kind mismatch"],
    ["#u8 0 [ ] [ ] if", "expected boolean condition (#t or #f)"],
    ["#u8 2 #u8 0 /%", "division by zero"],
    ["swap #u8 1", "invalid stack index"],
    ["literal", "missing literal"],
    ["#u32 2 %128", "unbound op %128"],
  ]) await parity(source, message);
});

test("running again resets scopes and data and keeps the original module independent", async () => {
  const first = await parity("#u8 1 #u8 2 + { + %65 } enter");
  const second = await build("'two");
  const result = first.result(0);
  assert.equal(first.compiledStack(), "[ #u8 3 ]");
  second.runCompiled();
  assert.equal(second.compiledStack(), "[ 'two ]");
  assert.equal(first.runCompiled(), result);
  assert.equal(first.compiledStack(), "[ #u8 3 ]");
});

test("inspecting a faulted stack preserves the diagnostic", async () => {
  const vm = await parity("#u8 42 missing", "undefined symbol missing");
  assert.equal(vm.compiledStack(), "[ #u8 42 ]");
  assert.equal(vm.error(), "undefined symbol missing");
});

test("deferred startup leaves mixed loops to the interpreter for exactly one run", async () => {
  const source = "'hello #u32 0 [ dup #u32 500 < ] [ #u32 1 + ] while";
  const { bytes, nativeRegions } = await compile.program(source, () => template);
  assert.equal(nativeRegions, 1);
  const vm = await createVM(bytes);
  const reference = await runtime();
  reference.bootstrap();
  reference.recv(source);
  vm.deferStart();
  assert.equal(vm.runCompiled(), null);
  assert.equal(vm.status(), RUNNING);
  assert.equal(vm.steps(), reference.vm.steps());
  for (const steps of [1, 25, 100_000]) {
    reference.advance(steps);
    vm.advance(0, steps);
    assert.deepEqual(JSON.parse(vm.displayVM(0)), reference.snapshot());
  }
  assert.equal(vm.status(), HALT);
  assert.equal(vm.runCompiled(), reference.vm.result(0));
});

test("deferring a bare program preserves host words and leaves the first callback pending", async () => {
  for (const suspend of [true, false]) {
    const bytes = compile.dynamic("pause #f64 3 %64", template, { stork: false, suspend });
    const { vm, bindHandlers, readForm } = await loadVM(bytes);
    let calls = 0;
    assert.ok(bindHandlers(["pause"], [0], () => { calls++; return -1; }));
    vm.deferStart();
    assert.equal(vm.run(), 0);
    assert.equal(vm.steps(), 0n);
    assert.equal(calls, 0);
    vm.advance(0, 2);
    assert.equal(calls, 1);
    assert.equal(vm.status(), YIELDED);
    assert.equal(vm.steps(), 2n);
    vm.resumeProgram(vm.double(2), 1);
    assert.equal(vm.status(), RUNNING);
    vm.advance(0, 1);
    assert.equal(vm.status(), HALT);
    assert.equal(vm.steps(), 4n);
    assert.equal(readForm(vm.compiledStack()), "[ #f64 5.0 ]");
  }
});

test("suspended programs leave the pending stream for the host to advance", async () => {
  const source = "[ #u8 3 dup + ] eval";
  const vm = await createVM(compile.dynamic(source, template, { suspend: true }));
  assert.equal(vm.runCompiled(), null);
  assert.equal(vm.status(), RUNNING);
  assert.equal(vm.compiledStack(), "[ #u8 3 ]");
  vm.advance(0, -1);
  assert.equal(vm.status(), HALT);
  assert.equal(vm.compiledStack(), "[ #u8 6 ]");
  // The next compilation uses the ordinary run-to-completion default.
  await parity(source);
});

test("failed native guards in suspended programs defer replay to advance", async () => {
  for (const [source, error] of [
    ["'hello #u32 5 dup * #u32 0 /% 'unreached", "division by zero"],
    ["'hello #i16 5 #i16 -1 ^ 'unreached", "negative integer exponent"],
  ]) {
    const vm = await createVM(compile.dynamic(source, template, { mixed: true, suspend: true }));
    assert.equal(vm.runCompiled(), null);
    assert.equal(vm.status(), RUNNING);
    assert.equal(vm.compiledStack(), "[ 'hello ]");
    vm.advance(0, -1);
    assert.equal(vm.status(), FAULT);
    assert.equal(vm.error(), error);
  }
});

test("host yields keep the suffix available for resumption", async () => {
  const vm = await build("#u8 3 pause dup +");
  assert.ok(bindWords(vm, { pause: [0, () => YIELD] }));
  const [status] = JSON.parse(vm.runCompiled());
  assert.equal(status[1], "YIELDED");
  assert.equal(vm.compiledStack(), "[ #u8 3 ]");
  vm.advance(0, -1);
  assert.equal(vm.status(), HALT);
  assert.equal(vm.compiledStack(), "[ #u8 6 ]");
});

test("host bindings can shadow STORK until leave restores the earlier scope", async () => {
  const vm = await build("#f64 2 dup leave dup");
  assert.ok(vm.bindFunctions({ dup: x => 2 * x }));
  vm.runCompiled();
  assert.equal(vm.compiledStack(), "[ #f64 4.0 #f64 4.0 ]");
});

test("a host word can fault, be rebound and supply a value to the same module", async () => {
  const vm = await build("#f64 3 scale dup +");
  vm.init();
  assert.ok(vm.bindFunctions({ scale: x => { throw Error("cannot scale " + x); } }));
  vm.runCompiled();
  assert.equal(vm.error(), "cannot scale 3");
  for (const factor of [2, -3]) {
    vm.init();
    assert.ok(vm.bindFunctions({ scale: x => x * factor }));
    const [status, , data] = JSON.parse(vm.runCompiled());
    assert.equal(status[1], "HALT");
    assert.deepEqual(data, [11, [48, 6 * factor + ".0"]]);
  }
});

test("collection during a loop preserves live definitions and a callable program", async () => {
  const vm = await parity(`#u32 1 { next ( #u32 1 + ) } enter next
    [ dup #u32 100000 < ] [ next ] while next leave dup +`);
  vm.collect();
  assert.equal(vm.compiledStack(), "[ #u32 200002 ]");
  const result = vm.result(0);
  assert.equal(vm.runCompiled(), result);
});

test("source larger than the initial heap survives startup and repeated execution", async () => {
  const source = " ".repeat(2_000_000) + "#u32 0 " + "#u32 1 + ".repeat(512);
  const vm = await parity(source);
  vm.runCompiled();
  assert.equal(vm.compiledStack(), "[ #u32 512 ]");
});
