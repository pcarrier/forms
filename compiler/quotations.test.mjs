import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import { floatText } from "../wat/runtime.js";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const { prepare } = instantiate(bytes, signature, resultKind);
  return (inputs = {}, options) => {
    const { run, read } = prepare(inputs, options);
    return read(run());
  };
}

function sap(kind, value) {
  if (kind === 11) return [11, ...value.map(item => sap(48, item))];
  if (kind === 48) return [48, floatText(value, 64)];
  return [kind, kind === 3 ? value : String(value)];
}

async function compare(source) {
  const { status, error, data } = await interpret(source);
  assert.equal(status, "HALT", source + " " + error);
  const { resultKind } = compile(source);
  const value = build(source)();
  const actual = Array.isArray(resultKind)
    ? resultKind.map((kind, i) => sap(kind, value[i])) : [sap(resultKind, value)];
  assert.deepEqual(actual, data, source);
}

test("static vector iteration feeds each quotation the current stack, in order", async () => {
  for (const source of [
    "#i8 0 [ #i8 3 #i8 4 ] [ + ] each",
    "[ #i16 1 #u64 2 #t ] [ ] each",
    "[ ] [ fault ] each",
    "#u16 2 [ [ dup * ] [ #u16 1 + ] ] [ eval ] each",
    "#u16 17 [ dup %64 ] [ eval ] each",
    "#u32 0 { x #u32 7 y #u32 3 } [ nip - ] each-kv",
    "{ #u16 7 #u16 4 #u16 9 #u16 3 } [ - ] each-kv",
    "#i32 0 { 'π #u8 10 'λ #u8 8 } [ drop size + ] each-kv",
    "[ [ #u32 2 #u32 3 ] [ #u32 4 #u32 5 ] ] [ [ ] each * ] each",
  ]) await compare(source);
});

test("mapped elements retain their Form types until a packed result is needed", async () => {
  for (const source of [
    "[ #f64 1 #f64 2 #f64 -0 ]",
    "[ #f64 1 #f64 2 #f64 -3 ] [ dup * ] map",
    "[ #i8 3 #i8 4 ] [ dup + ] map #u8 1 get",
    "#u16 0 [ #u16 1 #u16 2 ] [ dup * ] map [ + ] each",
    "[ #f64 2 #f64 3 ] [ ~map-items~ size >f64 * ] map",
    "[ #i8 3 #u64 4 #n #t ] [ kind ] map [ ] each",
    "[ ] [ fault ] map",
    "[ #u32 2 #u32 3 ] [ dup + ] map eval +",
  ]) await compare(source);
  const scale = build("[ #f64 1 #f64 2 ] [ factor * ] map", { factor: "f64" });
  assert.deepEqual(scale({ factor: 3 }), [3, 6]);
  assert.deepEqual(scale({ factor: -5 }), [-5, -10]);
  assert.throws(() => scale({ factor: 3 }, { capacity: 1 }), WebAssembly.RuntimeError);
});

test("quotation edits preserve the original and never execute popped data", async () => {
  for (const source of [
    "def add [ + ] def plus ( add #u32 7 lpush ) #u32 1 plus eval #u32 2 plus eval +",
    "#u32 2 [ dup ] [ * ] + eval",
    "#u32 3 [ ] literal dup rpush literal + rpush eval",
    "#u32 4 [ dup + ] lpop nip eval",
    "[ #u8 10 #u8 20 ] dup rpop swap drop swap #u32 0 get -",
    "[ #u8 10 #u8 20 ] dup #u16 0 #u8 11 set #u8 0 get swap #u8 0 get -",
    "#u8 3 [ dup + ] eval literal dup eval",
    "#i32 8 %19 ( dup * ) eval",
    "#u16 1 #i8 2 clear-data #t",
    "#u16 1 eval #t eval",
    "#u16 1 #u16 2 literal + eval",
    "literal %0 tag-number",
    "#u32 1 #u32 2 [ + ] >immediate eval",
    "#u32 1 dup + #u64 42 tag split-tag",
  ]) await compare(source);
});

test("dip keeps the saved value inert and cond short-circuits lazy branches", async () => {
  for (const source of [
    "#u32 9 #t [ dup * ] dip",
    "#u32 3 literal %0 [ dup + ] dip immediate>",
    "#u8 1 [ [ #f ] [ #u8 2 + ] ] cond",
    "#u8 1 [ [ #t ] [ #u8 2 + ] ] cond",
    "[ [ #u8 2 ] ] cond",
    "[ ] cond",
  ]) await compare(source);
  const choose = build(`x [
    [ dup #i32 0 = ] [ drop #i32 7 ]
    [ #i32 9 over / #i32 1 > ] [ #i32 1 + ]
    [ #i32 2 * ]
  ] cond`, { x: "i32" });
  assert.equal(choose({ x: 0 }), 7);
  assert.equal(choose({ x: 3 }), 4);
  assert.equal(choose({ x: 9 }), 18);
});

test("each and map loop over typed vector inputs while retaining outer bindings", () => {
  const squares = build("xs [ dup * ] map", { xs: "f64[]" });
  assert.deepEqual(squares({ xs: [2, -3, 0.5] }), [4, 9, 0.25]);
  assert.deepEqual(squares({ xs: [] }), []);
  const sum = build("#f64 0 xs [ dup * ] map [ + ] each", { xs: "f64[]" });
  assert.equal(sum({ xs: [2, -3, 0.5] }), 13.25);
  assert.equal(sum({ xs: [] }), 0);
  const lengths = build("xs [ size >f64 ] map", { xs: "str[]" });
  assert.deepEqual(lengths({ xs: ["ab", "🐜", ""] }), [2, 4, 0]);
  const times = build("#u32 0 #u32 3 [ xs [ i * + ] each ] each-index", { xs: "u32[]" });
  assert.equal(times({ xs: [1, 2, 3] }), 18);
  const count = build("xs [ ~map-items~ size >f64 * ] map", { xs: "f64[]" });
  assert.deepEqual(count({ xs: [3, 5] }), [6, 10]);
});

test("unsafe stack effects, invalid quotations and mutable aliases fall back", () => {
  for (const source of [
    "literal", "[ ] lpop", "[ ] rpop", "#u8 1 [ ] each", "[ #u8 2 ] #t map", "[ #t ] cond",
    "#u32 0 [ ] each-kv", "[ #u8 1 ] [ drop ] map",
    "[ ] #f64 2 rpush dup [ #f64 3 rpush ] dip",
    "[ ] #f64 2 rpush dup [ drop ] each",
    "#t [ literal a ] [ literal b ] if size",
  ]) assert.throws(() => compile(source), undefined, source);
  assert.throws(() => compile("xs [ ] each", { xs: "f64[]" }), /height/);
  assert.throws(() => compile("xs [ dup ] map", { xs: "f64[]" }), /height/);
  assert.equal(build("#u32 42")(), 42);
});
