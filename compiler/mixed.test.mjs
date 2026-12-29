import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { example, runtime } from "../wat/harness.mjs";
import createVM from "../wat/runtime.js";
import { createCompiler } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const template = readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));

async function parity(source, regions = 1) {
  const { bytes, resultKind, nativeRegions } = await compile.program(source, () => template);
  assert.equal(resultKind, 0, source);
  assert.equal(nativeRegions, regions, source);
  const reference = await runtime();
  reference.bootstrap();
  reference.recv(source);
  reference.advance(2_000_000);
  const vm = await createVM(bytes);
  const expected = reference.vm.result(0);
  assert.equal(vm.runCompiled(), expected, source);
  // Compare bindings, last primitive, step counter and remaining code too.
  assert.deepEqual(JSON.parse(vm.displayVM(0)), reference.snapshot(), source);
  assert.equal(vm.runCompiled(), expected, source);
  return bytes;
}

test("the JSON example compiles its inner loop directly into the linked run function", async () => {
  const bytes = await parity(example("sum"));
  const { default: binaryen } = await import("binaryen");
  const mod = binaryen.readBinary(bytes);
  try {
    const target = name => binaryen.getExportInfo(mod.getExport(name)).value;
    const run = mod.getFunction(target("run"));
    const text = mod.emitText();
    const start = text.indexOf("(func $" + target("run") + " (");
    const body = text.slice(start, text.indexOf("\n )", start));
    assert.ok(run && start >= 0);
    assert.match(body, /\(loop /);
    assert.match(body, /\(i64\.mul/);
    assert.ok(body.includes("(call $" + target("dynCommit") + "\n"));
  } finally {
    mod.dispose();
  }
});

test("native regions preserve signedness, float widths, stack order and scoped bindings", async () => {
  for (const source of [
    "'hello #i16 -21 #i16 4 /% #t #f32 0.1 #u64 18446744073709551615",
    "'123 >u32 dup * >str",
    "'-11 >i8 #i8 3 /% + >str",
    "'0.33 >f16 dup * #f16 2.5 + >str",
    "'0.33 >f32 dup * >str",
    "'2 >u64 xorshift64* >str",
    "'hello [ #u8 3 #u8 5 ] #u32 0 get >str",
    "def x #i16 21 def twice ( dup + ) x twice >str",
    "{ x #i16 21 twice ( dup + ) } enter x twice >str leave",
    "'start #u32 7 [ dup * ] eval >str",
  ]) await parity(source);
  await parity("'hello #i16 2 #i16 3 + >str #u64 17 dup * >str", 2);
});

test("mixed control flow charges only the chosen branches and iterations", async () => {
  for (const source of [
    "'hello #u32 0 #u32 0 [ i + ] each-index",
    "'hello #u32 1 #u32 3 [ #u32 5 [ i + ] each-index i + ] each-index",
    "'hello #u32 0 [ dup #u32 500 < ] [ #u32 1 + ] while",
    "'hello #u32 0 [ #f ] [ #u32 1 + ] while",
    "'5 >i32 [ #i32 1 - dup #i32 0 > ] do-while >str",
    "'hello #u32 3 dup #u32 2 > [ #u32 1 - ] when",
    "'hello #u32 3 dup #u32 2 < [ #u32 1 - ] when",
    "'hello #f [ #u32 0 ] [ #u32 1 ] if",
    "'hello #u32 0 #u32 10 [ i #u32 5 < [ i + ] [ i - ] if ] each-index",
  ]) await parity(source);
});

test("failed guards replay the original instructions, including faults inside loops", async () => {
  for (const source of [
    "'hello #u32 5 dup * #u32 0 /% 'unreached",
    "'hello #i16 5 #i16 -1 ^ 'unreached",
    "'hello #u32 12 #u32 8 [ #u32 3 i - / ] each-index 'unreached",
    "'hello #u32 1 dup + missing #u32 3",
    "'hello #u32 1 dup + halt #u32 1 dup +",
    "'oops >u32 dup +",
  ]) await parity(source, source.includes("halt") ? 2 : 1);
});

test("stream changes, shadowed words and host bindings take precedence", async () => {
  for (const source of [
    "def dup ( drop ) #u32 0 dup 'hi",
    "literal missing #u8 2 discard-stream %64 %0 #u8 2 dup +",
    "{ + %65 } enter #u32 8 #u32 3 + leave 'end",
    "'start [ #u32 1 dup + ] [ #u32 1 ] if #u32 2 dup +",
  ]) await parity(source, 0);
  const bytes = await parity("#f64 3 dup 'end");
  const vm = await createVM(bytes);
  assert.ok(vm.bindFunctions({ dup: x => 2 * x }));
  vm.runCompiled();
  assert.equal(vm.compiledStack(), "[ #f64 6.0 'end ]");
});
