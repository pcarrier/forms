import assert from "node:assert/strict";
import test from "node:test";
import { compileFunction, compileProgram, form } from "./npm/index.mjs";
import { form as storm } from "../wat/npm/index.mjs";

const page = 65536;
const count = "#u32 0 [ dup n < ] [ #u32 1 + ] while";
const long = count.replace(" n ", " #u32 4294967295 ");

for (const mode of ["interpreted", "compiled", "saved"]) {
  async function open(source, words, options) {
    if (mode === "saved") return storm((await compileProgram(source, { link: true })).bytes, words, options);
    return form(source, words, { ...options, compiled: mode === "compiled" });
  }

  test(mode + " startup shares its step budget across host waits, excluding STORK", async () => {
    let calls = 0;
    const words = { pause: async () => { calls++; } };
    await assert.rejects(open("pause pause", words, { startupSteps: 3 }), /startup.*step budget/);
    assert.equal(calls, 1);
    await open("pause pause", words, { startupSteps: 4, steps: 1 });
    assert.equal(calls, 3);
    const app = await open("def x #t", {}, { startupSteps: 100, steps: 1 });
    assert.throws(() => app.x(), /call.*step budget/);
  });

  test(mode + " startup bounds loops across batches and stops before later effects", async () => {
    let reached = false;
    await assert.rejects(open(long + " done", { done: () => { reached = true; } },
      { startupSteps: 100_001, timeoutMs: 2000 }), /startup.*step budget/);
    assert.equal(reached, false);
  });

  test(mode + " caps memory during startup, argument conversion and async resumption", async () => {
    const large = new Uint8Array(8 * page);
    const options = { maxMemoryBytes: 4 * page };
    await assert.rejects(open("large", { large: async () => large }, options), /Wasm memory limit/);
    await assert.rejects(open("large", { large: () => large }, options), /Wasm memory limit/);
    const app = await open("def id ( )", { large: async () => large }, options);
    assert.equal(app.id(42), 42);
    await assert.rejects(app.large(), /Wasm memory limit/);
    assert.throws(() => app.id(1), /closed/);
    const other = await open("def id ( )", {}, options);
    assert.throws(() => other.id(large), WebAssembly.RuntimeError);
    assert.throws(() => other.id(1), /closed/);
  });
}

test("invalid options fail before any host callback", async () => {
  let calls = 0;
  for (const key of ["steps", "startupSteps", "timeoutMs", "maxMemoryBytes"]) {
    for (const n of [null, 0, -1, 0.1, "2", NaN, Infinity, key === "maxMemoryBytes" ? 2 ** 32 + 1 : 2 ** 31]) {
      await assert.rejects(form("touch", { touch: () => { calls++; } }, { [key]: n }), RangeError);
    }
  }
  assert.equal(calls, 0);
});

test("STORM's cached module and memory-capped instances are independent", async () => {
  const identity = "def id ( )";
  const large = new Uint8Array(8 * page);
  const a = await storm(identity);
  const b = await storm(identity, {}, { maxMemoryBytes: 4 * page });
  assert.throws(() => b.id(large), WebAssembly.RuntimeError);
  assert.deepEqual(a.id(large), large);
  assert.deepEqual((await storm(identity)).id(large), large);
});

test("typed functions cap scratch and input growth and reject step limits", async () => {
  const options = { maxMemoryBytes: page };
  const square = await compileFunction("xs [ dup * ] map", { xs: "f64[]" }, options);
  assert.throws(() => square(new Float64Array(4096)), RangeError);
  assert.deepEqual(square([2, 4]), Float64Array.of(4, 16));
  const { bytes } = await compileProgram("#u32 42");
  for (const loader of [form, storm]) {
    const fn = await loader(new Response(bytes), {}, options);
    assert.equal(fn(), 42);
    await assert.rejects(loader(new WebAssembly.Module(bytes), {}, options), /Pass Wasm bytes/);
    await assert.rejects(loader(bytes, {}, { steps: 50 }), /timeoutMs/);
    await assert.rejects(loader(bytes, {}, { startupSteps: 50 }), /timeoutMs/);
  }
  await assert.rejects(compileFunction("x", { x: "u32" }, { steps: 1 }), /timeoutMs/);
});

test("timed calls preserve values, arity, state and rollback across host callbacks", async () => {
  const seen = [];
  const app = await storm(`
    #u8 1 log
    def x #u8 1
    def change ( def x #u8 2 )
    def fail ( def x #u8 3 reject )
    def close ( #t )
  `, {
    log: x => { seen.push(x); },
    reject: async () => { throw Error("offline"); },
    reverse: (a, b) => [b, a],
  }, { startupSteps: 1000, timeoutMs: 2000, maxMemoryBytes: 8 * page });
  try {
    assert.deepEqual(seen, [1]);
    const symbol = Symbol.for("sym");
    const value = new Map([[symbol, [form.undef, 15n, Uint8Array.of(1, 2)]]]);
    const call = app.reverse(value, { n: 9 });
    await assert.rejects(app.x(), /reenter/);
    assert.deepEqual(await call, [new Map([["n", 9]]), value]);
    await app.change();
    await assert.rejects(app.fail(), /offline/);
    assert.equal(await app.x(), 2);
    assert.equal(await app.call("close"), true);
  } finally {
    app.close();
  }
  await assert.rejects(app.x(), /closed/);
});

test("a memory trap in a timed program closes its worker", async () => {
  const app = await form("def id ( )", {}, { timeoutMs: 2000, maxMemoryBytes: 4 * page });
  await assert.rejects(app.id(new Uint8Array(8 * page)), /Wasm memory limit/);
  await assert.rejects(app.id(1), /closed/);
});

test("timeout terminates native linked startup and typed loops", async () => {
  const { bytes, nativeRegions } = await compileProgram(long, { link: true });
  assert.ok(nativeRegions > 0);
  await assert.rejects(form(bytes, {}, { timeoutMs: 250 }), /timeoutMs/);
  const fn = await compileFunction(count, { n: "u32" }, { timeoutMs: 500, maxMemoryBytes: page });
  try {
    assert.equal(fn.length, 1);
    assert.equal(await fn({ n: 10 }), 10);
    await assert.rejects(fn(0xffffffff), /timeoutMs/);
    await assert.rejects(fn(1), /closed/);
  } finally {
    fn.close();
  }
});

test("callback waits count against the deadline and a late result cannot restart the worker", async () => {
  const pending = Promise.withResolvers();
  let called = false;
  const app = await form("def run ( wait done )", {
    wait: () => pending.promise,
    done: () => { called = true; },
  }, { timeoutMs: 500 });
  await assert.rejects(app.run(), /timeoutMs/);
  pending.resolve();
  await assert.rejects(app.run(), /closed/);
  assert.equal(called, false);
});
