import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import createVM, { floatText } from "../wat/runtime.js";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const program = instantiate(bytes, signature, resultKind);
  return (inputs = {}) => {
    const { run, read } = program.prepare(inputs);
    const result = read(run());
    if (resultKind === 3) return [resultKind, result];
    if (resultKind === 48) return [resultKind, floatText(result, 64)];
    return [resultKind, String(result)];
  };
}

async function compare(source) {
  const { status, error, data } = await interpret(source);
  assert.equal(status, "HALT", error || source);
  assert.deepEqual([build(source)()], data, source);
}

test("def binds unevaluated words and scalars in the current dictionary", async () => {
  for (const source of [
    "def x #i16 21 def twice ( dup + ) x twice",
    "def active #f def choose ( active [ #u8 1 ] [ #u8 2 ] if ) choose",
    "def extend ( n + ) def n #u32 2 #u32 10 extend def n #u32 4 extend",
    "def square [ dup * ] #u32 7 square eval",
    "def x #u32 2 def value ( x ) { } enter def x #u32 7 value leave value +",
    // Both calls must start with the original literal map.
    "def fresh ( { x #u8 0 } enter x def x #u8 1 leave ) fresh fresh +",
    "#t [ { } enter def x #u8 1 x leave ] [ #u8 2 ] if",
  ]) await compare(source);
  assert.throws(() => compile("fresh"), /undefined symbol/);
});

test("each-index uses a U32 limit and restores loop names after nested calls", async () => {
  for (const source of [
    "#u32 123 #u32 0 [ #u32 0 / ] each-index",
    "#u32 3 dup [ i + ] each-index",
    "#u32 1 #u32 2 #u32 3 [ swap ] each-index -",
    "#u32 0 #u32 10 [ drop i ] each-index",
    "#u32 0 #u32 4 [ { } enter def add ( i + ) add leave ] each-index",
    `{ i #u32 91 limit #u32 101 body #u32 1000 } enter
      def inner ( #u32 2 [ i + limit + ] each-index )
      #u32 0 #u32 3 [
        i + limit + inner body drop
        { i #u32 7 } enter i + leave i + limit +
      ] each-index i + limit + body + leave`,
  ]) await compare(source);
});

test("a compiled loop can read a different input vector and limit on every run", async () => {
  const source = "def accumulate ( samples i get + ) #f64 0 count [ accumulate ] each-index";
  const sum = build(source, { samples: "f64[]", count: "u32" });
  for (const samples of [[], [3], [2, -3, 5, 0.125]]) {
    const count = samples.length;
    const items = samples.map(x => "#f64 " + x).join(" ");
    const reference = await interpret(`{ samples [ ${items} ] count #u32 ${count} } enter ${source} leave`);
    assert.equal(reference.status, "HALT");
    assert.deepEqual([sum({ samples, count })], reference.data);
  }
});

test("do-while calls the body before testing and preserves a test that aliases the old state", async () => {
  await compare("#i32 3 [ #i32 1 - dup #i32 0 > ] do-while");
  await compare("#u32 0 [ #u32 1 + #f ] do-while");
  await compare("#u32 0 #t [ swap #u32 1 + swap #f swap ] do-while drop");
  await compare("#u32 0 #u32 3 [ i + [ #u32 1 + #f ] do-while ] each-index");
});

test("malformed declarations, shadowed STORK bindings and unstable loops fail typed compilation", () => {
  for (const [source, error] of [
    ["def", /name and a value/], ["def name", /name and a value/],
    ["def #u32 2 #u32 1", /kind/], ["def + %65", /shadow/],
    ["def def ( )", /shadow/], ["def each-index ( )", /shadow/],
    ["def recur ( recur ) recur", /recursive/],
    ["def ~do-while~ #f [ ~do-while~ ] do-while", /recursive/],
    ["#u8 3 [ ] each-index", /kind/], ["#u32 1 [ i ] each-index", /height/],
    ["[ #u8 0 ] do-while", /kind/], ["[ #u32 1 #f ] do-while", /height/],
    ["#u32 1 [ def i #u32 2 ] each-index", /caller scope/],
  ]) assert.throws(() => compile(source), error, source);
});

test("conditional definitions and changing stack shapes execute in linked STORM", async () => {
  const template = readFileSync(new URL("../wasm/runtime.wasm", import.meta.url));
  for (const source of [
    "def x #u8 0 #t [ def x #u8 1 ] [ ] if x",
    "def x #u8 0 #f [ def x #u8 1 ] [ ] if x",
    "#u32 3 [ i ] each-index",
  ]) {
    const { bytes, resultKind } = await compile.program(source, () => template);
    assert.equal(resultKind, 0, source);
    const vm = await createVM(bytes);
    const [status, , stack] = JSON.parse(vm.runCompiled());
    assert.equal(status[1], "HALT");
    assert.deepEqual(stack.slice(1), (await interpret(source)).data, source);
  }
});
