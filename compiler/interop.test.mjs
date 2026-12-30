import assert from "node:assert/strict";
import test from "node:test";
import { compileFunction, compileProgram, form } from "./npm/index.mjs";

const game = `
  def score #f64 0
  def award (
    bonus score + dup
    [ def score ] swap rpush eval
  )`;
const words = { bonus: points => points * 2 };

test("linked source and saved modules retain independent definitions across calls", async () => {
  const { bytes } = await compileProgram(game, { link: true });
  const a = await form(game, words, { compiled: true });
  const b = await form(bytes, words);
  assert.equal(a.award(3), 6);
  assert.equal(a.award(4), 14);
  assert.equal(a.score(), 14);
  assert.equal(b.score(), 0);
  assert.equal(b.award(1), 2);
  assert.equal(a.score(), 14);
  assert.throws(() => a.award(), /operand|underflow/);
  assert.equal(a.award(1), 16);
});

test("data, host results and word names stay separate from program text", async () => {
  const log = [];
  const session = await form("def record ( dup log ) def pair ( swap )", {
    log: x => { log.push(x); },
    greet: (name, text) => name + ": " + text,
    reverse: items => items.reverse(),
  });
  const input = '🐜 " halt missing #u8 3';
  assert.equal(session.call("record", input), input);
  assert.throws(() => session.call("record log", "ignored"), /undefined symbol/);
  assert.deepEqual(log, [input]);
  assert.equal(session.call("greet", "Ada", "hello"), "Ada: hello");
  assert.equal(session.call("log", false), undefined);
  assert.deepEqual(session.call("pair", 2n ** 64n - 1n, -5n), [-5n, 2n ** 64n - 1n]);
  assert.deepEqual(session.call("reverse", [form.undef, null, false, 1, "é"]), ["é", 1, false, null, form.undef]);
});

test("typed functions can serve as host words, with owned collection snapshots", async () => {
  const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  const { call } = await form("def transform ( square )", {
    square: squares, identity: x => x,
  });
  assert.deepEqual(call("transform", Float64Array.of(3, -4)), [9, 16]);
  assert.deepEqual(call("identity", Uint32Array.of(0xffffffff)), [0xffffffff]);
  for (const input of [
    Int8Array.of(-1), Int16Array.of(-32768), Int32Array.of(-42), Uint16Array.of(65535),
    Float32Array.of(-0, 3.125), BigInt64Array.of(-7n), BigUint64Array.of(1n << 63n),
  ]) assert.deepEqual(call("identity", input), [...input]);
  const input = new Map([[Symbol.for("offset"), [0, -0]], ["values", { ok: true }], [5n, Uint8Array.of(255, 0)]]);
  const result = call("identity", input);
  assert.deepEqual(result.get("values"), new Map([["ok", true]]));
  assert.deepEqual(result.get(Symbol.for("offset")), [0, -0]);
  input.get(5n).fill(7);
  const bytes = new Uint8Array(300_000).fill(252);
  assert.deepEqual(call("identity", bytes), bytes);
  for (let i = 0; i < 500; i++) assert.equal(call("identity", i), i);
  assert.deepEqual(result.get(5n), Uint8Array.of(255, 0));
});

test("invalid inputs, faults and reentrant callbacks leave later calls usable", async () => {
  const { call } = await form("def pass ( ) def recurse ( recurse )", {
    reenter: () => call("pass"),
    fail: () => { throw Error("unavailable"); },
    delayed: async () => { throw Error("too late"); },
  }, { steps: 100 });
  const cyclic = [];
  cyclic.push(cyclic);
  assert.throws(() => call("pass", cyclic), /Cyclic/);
  assert.throws(() => call("pass", new Map([[[1], "A"], [[1], "B"]])), /same Form key/);
  assert.throws(() => call("pass", 2n ** 64n), /64 bits/);
  await assert.rejects(call("delayed"), /too late/);
  assert.throws(() => call("fail"), /unavailable/);
  assert.throws(() => call("reenter"), /reenter/);
  assert.throws(() => call("recurse"), /step budget/);
  assert.equal(call("pass", 42), 42);
  await assert.rejects(form("missing"), /undefined symbol/);
  await assert.rejects(form("", {}, { steps: 0 }), /budget/);
  await assert.rejects(form((await compileProgram("#t")).bytes, words), /host words/);
});

test("faults and timeouts restore the caller's contexts even across collection", async () => {
  const { call } = await form(`
    def x #f64 1
    def redefine ( def x #f64 4 missing )
    def fail ( locally [ def x #f64 2 payload drop missing ] )
    def loop ( loop )
    def timeout ( { x #f64 3 } enter loop )
  `, { payload: () => new Uint8Array(2_000_000) }, { compiled: true, steps: 1000 });
  assert.equal(call("x"), 1);
  assert.throws(() => call("redefine"), /undefined symbol missing/);
  assert.equal(call("x"), 1);
  assert.throws(() => call("fail"), /undefined symbol missing/);
  assert.equal(call("x"), 1);
  assert.throws(() => call("timeout"), /step budget/);
  assert.equal(call("x"), 1);
});

test("editing a nested JS collection preserves the original Form value", async () => {
  const { call } = await form(`
    def edit ( dup #u8 0 get #f64 2 rpush )
    def editHost ( supply edit )
  `, { supply: () => [[1]] });
  assert.deepEqual(call("edit", [[1]]), [[[1]], [1, 2]]);
  assert.deepEqual(call("editHost"), [[[1]], [1, 2]]);
});

for (const mode of ["interpreted", "compiled", "saved"]) {
  async function open(source, words, options) {
    const program = mode === "saved" ? (await compileProgram(source, { link: true })).bytes : source;
    return form(program, words, { ...options, compiled: mode === "compiled" });
  }

  test(mode + " methods keep definitions, handle reserved names and call typed JS functions", async () => {
    const square = await compileFunction("x dup *", { x: "f64" });
    const app = await open(`
      def distance2 ( square swap square + )
      def then ( #t ) def call ( 'word ) def toJSON ( #f64 9 )
      def answer #f64 1 def change ( def answer #f64 2 )
    `, { square });
    const { distance2, answer } = app;
    assert.equal(distance2(3, 4), 25);
    assert.equal(answer(), 1);
    assert.equal(app.change(), undefined);
    assert.equal(answer(), 2);
    assert.equal(app.then, undefined);
    assert.equal(app.call("then"), true);
    assert.equal(app.call("call"), "word");
    assert.equal(app.call("toJSON"), 9);
    assert.throws(() => app["answer change"](), /undefined symbol/);
  });

  test(mode + " host promises resume startup and method calls with data in order", async () => {
    const log = [];
    const app = await open(`
      'initial readText log
      def load ( readText dup log )
      def repeat ( increment increment )
      def blob ( getBytes )
    `, {
      readText: async text => text + " halt",
      log: async text => { log.push(text); },
      increment: async x => x + 1,
      getBytes: async () => new Uint8Array(300_000).fill(127),
    });
    assert.deepEqual(log, ["initial halt"]);
    assert.equal(await app.load("missing"), "missing halt");
    assert.deepEqual(log, ["initial halt", "missing halt"]);
    assert.equal(await app.repeat(3), 5);
    assert.deepEqual(await app.blob(), new Uint8Array(300_000).fill(127));
  });

  test(mode + " methods roll back definitions when a tagged result cannot be decoded", async () => {
    const app = await open(`
      def x #u8 0
      def save ( def x #u8 1 x )
      def tagged ( def x #u8 2 literal %66 )
    `, {});
    assert.equal(app.save(), 1);
    assert.throws(() => app.tagged(), /Unsupported Form result kind 0/);
    assert.equal(app.x(), 1);
  });

  test(mode + " resumed methods roll back definitions when result map keys collide", async () => {
    const app = await open(`
      def x #u8 1
      def collide ( def x #u8 2 pause { #u8 1 #t #u16 1 #f } )
      def recover ( pause def x #u8 3 x )
    `, { pause: async () => {} });
    await assert.rejects(app.collide(), /same JavaScript key/);
    assert.equal(app.x(), 1);
    assert.equal(await app.recover(), 3);
    assert.equal(app.x(), 3);
  });

  test(mode + " rejected or overlapping calls preserve the last successful state", async () => {
    const error = Error("offline");
    const app = await open(`
      def x #f64 1
      def attempt ( def x #f64 2 fail )
      def recover ( def x #f64 3 )
      def loop ( pause loop )
    `, {
      fail: async () => { throw error; },
      pause: async () => {},
      invalid: async () => new Date(),
    }, { steps: 100 });
    const attempt = app.attempt();
    assert.throws(() => app.x(), /reenter/);
    await assert.rejects(attempt, e => e === error);
    assert.equal(app.x(), 1);
    await assert.rejects(app.invalid(), /Unsupported Form value/);
    await assert.rejects(app.loop(), /step budget/);
    app.recover();
    assert.equal(app.x(), 3);
    await assert.rejects(open("fail", { fail: () => Promise.reject(error) }), e => e === error);
  });
}
