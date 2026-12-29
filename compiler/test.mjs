import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decode, tones, words } from "../benchmarks/vms/workloads.mjs";
import { example, run as interpret } from "../wat/harness.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compiler = readFileSync(new URL("../wasm/compiler.wasm", import.meta.url));
const compile = createCompiler(compiler);
function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  const mod = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  assert.deepEqual(WebAssembly.Module.exports(mod).map(x => x.name), ["memory", "run"]);
  return instantiate(bytes, signature, resultKind);
}
function execute(source) {
  const { run, read } = build(source).prepare({});
  return read(run());
}

test("compiler is a separate assembly and emitted programs do not import the VM", () => {
  const mod = new WebAssembly.Module(compiler);
  assert.deepEqual(WebAssembly.Module.imports(mod).map(x => x.name), ["parseFloat"]);
  assert(!WebAssembly.Module.exports(mod).some(x => x.name === "advance"));
  const first = compile("x dup *", { x: "f64" });
  compile("#u32 42");
  const { run } = instantiate(first.bytes, { x: "f64" }, first.resultKind).prepare({ x: 7 });
  assert.equal(run(), 49);
});

test("compile the original touch-tone program once and change the signal", async () => {
  const job = tones();
  const compiled = build(job.form, { coefficients: "f64[]", samples: "f64[]", count: "u32", bands: "u32" });
  const { run, read } = compiled.prepare({ ...job.input, count: 800, bands: 8 });
  const actual = read(run());
  job.check(actual);
  const reference = await interpret(`{ ${job.bindings} } enter ${job.form}`);
  assert.equal(reference.status, "HALT");
  assert.deepEqual(actual, decode(reference.data[0]));
  const next = compiled.prepare({ coefficients: [1, 0, -0.5], samples: [2, 1], count: 2, bands: 3 });
  assert.deepEqual(next.read(next.run()), [7, 5, 4]);
  assert.deepEqual(next.read(next.run()), [7, 5, 4]);
  const zero = compiled.prepare({ coefficients: [0], samples: [], count: 0, bands: 1 });
  assert.deepEqual(zero.read(zero.run()), [0]);
});

test("the unchanged histogram agrees with STORM and handles equal strings at different addresses", async () => {
  const job = words();
  const compiled = build(job.form, { words: "str[]", count: "u32" });
  const count = (words, options) => {
    const { run, read } = compiled.prepare({ words, count: words.length }, options);
    const result = read(run());
    assert.deepEqual(read(run()), result);
    return result;
  };
  const actual = count(job.input.words);
  job.check(actual);
  const reference = await interpret(`{ ${job.bindings} } enter ${job.form}`);
  assert.equal(reference.status, "HALT");
  assert.deepEqual(actual, { ...decode(reference.data[0]) });
  assert.deepEqual(count(["é", "𐌀", "", "é", "𐌀", "__proto__", "\0", "\ufeff"]),
    { é: 2, "𐌀": 2, "": 1, ["__proto__"]: 1, "\0": 1, "\ufeff": 1 });
  assert.deepEqual(count([]), {});
  assert.deepEqual(count(["a", "b", "b", "a"], { capacity: 2 }), { a: 2, b: 2 });
  assert.throws(() => count(["a", "b"], { capacity: 1 }), WebAssembly.RuntimeError);
});

test("STORK definitions, static scopes, inlined quotations, and return values", () => {
  assert.equal(execute(example("factorial")), 2432902008176640000n);
  assert.equal(execute("{ x #u32 1 f ( x dup + ) } enter f { x #u32 7 } enter f leave + f + leave"), 18);
  assert.equal(execute("#u32 5 [ dup * ] eval"), 25);
  assert.equal(execute("#u32 1 #u32 3 > [ #u32 2 ] [ #u32 4 ] if"), 4);
  assert.equal(execute("#u32 4 #t [ #u32 7 + ] when"), 11);
  assert.equal(execute("#u8 1 #u8 2 #u8 3 rot drop swap -"), 1);
  assert.equal(execute("#u32 1 #u32 2 #u32 0 [ dup #u32 3 < ] [ rot rot swap rot #u32 1 + ] while drop -"), 1);
  assert.equal(execute("#u32 0 [ dup #u32 0 < ] [ #u32 1 + ] while"), 0);
});

test("arithmetic agrees with STORM at signed and unsigned boundaries", async () => {
  for (const [kind, max, min] of [
    ["i8", "127", "-128"], ["u8", "255", "0"], ["i16", "32767", "-32768"], ["u16", "65535", "0"],
    ["i32", "2147483647", "-2147483648"], ["u32", "4294967295", "0"],
    ["i64", "9223372036854775807", "-9223372036854775808"], ["u64", "18446744073709551615", "0"],
  ]) {
    for (const [l, r, op] of [[max, "1", "+"], [min, "1", "-"], [max, max, "*"], [max, min, "<"], [min, max, "<="], [min, max, "="]]) {
      const source = `#${kind} ${l} #${kind} ${r} ${op}`;
      const { status, data: [[type, value]] } = await interpret(source);
      assert.equal(status, "HALT");
      assert.deepEqual(execute(source), type === 3 ? value : kind.endsWith("64") ? BigInt(value) : Number(value), source);
    }
  }
  assert.equal(execute("#f32 16777216 #f32 1 +"), 16777216);
  assert(Object.is(execute("#f64 -0.0"), -0));
  assert.equal(execute("#f64 2 #f64 0 /"), Infinity);
  assert.equal(execute("#f64 2 #f64 4 <="), true);
  assert.equal(execute("#t #f ="), false);
});

test("multi-byte Wasm indices, code lengths and repeated compilation", () => {
  assert.equal(execute("#u32 0 " + "#u32 1 + ".repeat(512)), 512);
  assert.equal(execute("#c \"" + "a".repeat(90000) + "\" #u32 3"), 3);
  assert.equal(execute("#u32 4"), 4);
});

test("bad input shapes fail at prepare, bounds and missing keys trap in Wasm", () => {
  const program = build("samples i get", { samples: "f64[]", i: "u32" });
  assert.throws(() => program.prepare({ i: 3 }), /Missing/);
  assert.throws(() => program.prepare({ i: -1, samples: [] }), /u32/);
  assert.throws(() => program.prepare({ i: 0, samples: ["bad"] }), /f64/);
  const prepared = program.prepare({ i: 1, samples: [7] });
  assert.throws(prepared.run, WebAssembly.RuntimeError);
  const floats = new Float64Array(20000);
  floats[19999] = 3.75;
  assert.equal(program.prepare({ samples: floats, i: 19999 }).run(), 3.75);
  const missing = build("{ } words #u32 0 get #u32 2 set dup words #u32 1 get get drop", { words: "str[]" });
  assert.throws(missing.prepare({ words: ["a", "b"] }).run, WebAssembly.RuntimeError);
});

test("U32 division, remainder and /% preserve both unsigned results", () => {
  const inputs = { x: 0xffffffff, y: 7 };
  for (const [code, expected] of [["/", 613566756], ["%", 3], ["/% drop", 613566756], ["/% nip", 3]]) {
    const program = build("x y " + code, { x: "u32", y: "u32" });
    assert.equal(program.prepare(inputs).run(), expected);
    assert.throws(program.prepare({ ...inputs, y: 0 }).run, WebAssembly.RuntimeError);
  }
});

test("the signature fixes input widths and boolean conditions", () => {
  const signed = build("flag [ x y + ] [ x y - ] if", { flag: "bool", x: "i16", y: "i16" });
  assert.equal(signed.prepare({ flag: true, x: 32767, y: 1 }).run(), -32768);
  assert.equal(signed.prepare({ flag: false, x: -32768, y: 1 }).run(), 32767);
  assert.throws(() => signed.prepare({ flag: 1, x: 1, y: 0 }), /bool/);
  assert.throws(() => signed.prepare({ flag: false, x: 32768, y: 1 }), /i16/);
  const big = build("x #i64 1 -", { x: "i64" });
  assert.equal(big.prepare({ x: -(2n ** 63n) }).run(), 2n ** 63n - 1n);
  assert.throws(() => big.prepare({ x: 2n ** 63n }), /i64/);
  const single = build("x #f32 1 +", { x: "f32" });
  assert.equal(single.prepare({ x: 2 ** 24 }).run(), 2 ** 24);
});

test("source, stack and scope errors never return a partial binary", () => {
  for (const [source, expected] of [
    ["#u8 256", /integer/], ["#u32 1 +", /underflow/], ["[", /unclosed/],
    ["#u32 0 #f64 1 +", /kind/], ["#u8 1 [ ] [ ] if", /kind/],
    ["#t [ #u32 1 ] [ #f64 0 ] if", /kind/], ["#t [ #u32 1 ] [ ] if", /height/],
    ["#u8 0 [ drop #t ] [ ] while", /height/],
    ["#u8 0 [ #f ] [ drop #u32 1 ] while", /kind/],
    ["[  ] dup #f64 1 rpush swap #f64 2 rpush drop", /output/],
    ["[ ] #f64 1 rpush dup #f64 2 rpush nip", /shared/],
    ["{ f ( f ) } enter f leave", /recursive/],
    ["{ while %48 } enter #u8 1 leave", /shadow/],
    ["{ x #u8 1 } enter x", /scope/], ["leave", /scope/],
    ["mystery", /undefined symbol mystery/], ["<stream", /unsupported/],
  ]) assert.throws(() => compile(source), expected, source);
  assert.throws(() => compile("x", { "x y": "u32" }), /Invalid input/);
  assert.equal(execute("#u32 42"), 42);
});

test("shader target compiles the entire pixel loop and keeps standalone modules independent", async () => {
  const bytes = compile.shader("x abs y abs t cos");
  const { module, instance } = await WebAssembly.instantiate(bytes, { math: Math });
  assert.deepEqual(WebAssembly.Module.imports(module).map(({ module, name }) => [module, name]),
    ["sin", "cos", "atan2", "log"].map(name => ["math", name]));
  const { memory, run } = instance.exports;
  const pixels = new Uint8Array(memory.buffer, 1120, 8);
  run(1, 2, 0, 1, 2);
  assert.deepEqual([...pixels], [0, 0, 0, 0, 0, 128, 255, 255]);
  run(1, 2, Math.PI, 0, 1);
  assert.deepEqual([...pixels], [0, 128, 0, 255, 0, 128, 255, 255]);
  assert.throws(() => compile.shader("x y"), /three/);
  assert.throws(() => compile.shader("x y #t"), /kind/);
  assert.throws(() => compile.shader("[ ] #f64 1 rpush x y"), /collection/);
  assert.throws(() => compile("x y t"), /undefined/);
  assert.equal(execute("#t #f ! & #f |"), true);
  assert.throws(() => compile("#u32 1 !"), /kind/);
});
