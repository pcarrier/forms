import assert from "node:assert/strict";
import test from "node:test";
import { compileFunction, compileProgram, createSession, UNDEF } from "./npm/index.mjs";

const game = `
  def score #f64 0
  def award (
    bonus score + dup
    [ def score ] swap rpush eval
  )`;
const words = { bonus: points => points * 2 };

test("linked source and saved modules retain independent definitions across calls", async () => {
  const { bytes } = await compileProgram(game, { link: true });
  const a = await createSession(game, { words });
  const b = await createSession(bytes, { words });
  assert.equal(a.call("award", 3), 6);
  assert.equal(a.call("award", 4), 14);
  assert.equal(a.call("score"), 14);
  assert.equal(b.call("score"), 0);
  assert.equal(b.call("award", 1), 2);
  assert.equal(a.call("score"), 14);
  assert.throws(() => a.call("award"), /operand|underflow/);
  assert.equal(a.call("award", 1), 16);
});

test("data, host results and word names stay separate from program text", async () => {
  const log = [];
  const session = await createSession("def record ( dup log ) def pair ( swap )", {
    words: {
      log: x => { log.push(x); },
      greet: (name, text) => name + ": " + text,
      reverse: items => items.reverse(),
    },
  });
  const input = '🐜 " halt missing #u8 3';
  assert.equal(session.call("record", input), input);
  assert.throws(() => session.call("record log", "ignored"), /undefined symbol/);
  assert.deepEqual(log, [input]);
  assert.equal(session.call("greet", "Ada", "hello"), "Ada: hello");
  assert.equal(session.call("log", false), undefined);
  assert.deepEqual(session.call("pair", 2n ** 64n - 1n, -5n), [-5n, 2n ** 64n - 1n]);
  assert.deepEqual(session.call("reverse", [UNDEF, null, false, 1, "é"]), ["é", 1, false, null, UNDEF]);
});

test("typed functions can serve as host words, with owned collection snapshots", async () => {
  const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
  const { call } = await createSession("def transform ( square )", {
    words: { square: xs => squares({ xs }), identity: x => x },
  });
  assert.deepEqual(call("transform", Float64Array.of(3, -4)), [9, 16]);
  assert.deepEqual(call("identity", Uint32Array.of(0xffffffff)), [0xffffffff]);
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
  const { call } = await createSession("def pass ( ) def recurse ( recurse )", {
    steps: 100,
    words: {
      reenter: () => call("pass"),
      fail: () => { throw Error("unavailable"); },
      delayed: async () => { throw Error("too late"); },
    },
  });
  const cyclic = [];
  cyclic.push(cyclic);
  assert.throws(() => call("pass", cyclic), /Cyclic/);
  assert.throws(() => call("pass", new Map([[[1], "A"], [[1], "B"]])), /same Form key/);
  assert.throws(() => call("pass", 2n ** 64n), /64 bits/);
  assert.throws(() => call("delayed"), /synchronous/);
  assert.throws(() => call("fail"), /unavailable/);
  assert.throws(() => call("reenter"), /reenter/);
  assert.throws(() => call("recurse"), /step budget/);
  assert.equal(call("pass", 42), 42);
  await assert.rejects(createSession("missing"), /undefined symbol/);
  await assert.rejects(createSession("", { steps: 0 }), /budget/);
  await assert.rejects(createSession((await compileProgram("#t")).bytes), /linked Form/);
});

test("faults and timeouts restore the caller's contexts even across collection", async () => {
  const { call } = await createSession(`
    def x #f64 1
    def redefine ( def x #f64 4 missing )
    def fail ( locally [ def x #f64 2 payload drop missing ] )
    def loop ( loop )
    def timeout ( { x #f64 3 } enter loop )
  `, { steps: 1000, words: { payload: () => new Uint8Array(2_000_000) } });
  assert.equal(call("x"), 1);
  assert.throws(() => call("redefine"), /undefined symbol missing/);
  assert.equal(call("x"), 1);
  assert.throws(() => call("fail"), /undefined symbol missing/);
  assert.equal(call("x"), 1);
  assert.throws(() => call("timeout"), /step budget/);
  assert.equal(call("x"), 1);
});

test("editing a nested JS collection preserves the original Form value", async () => {
  const { call } = await createSession(`
    def edit ( dup #u8 0 get #f64 2 rpush )
    def editHost ( supply edit )
  `, { words: { supply: () => [[1]] } });
  assert.deepEqual(call("edit", [[1]]), [[[1]], [1, 2]]);
  assert.deepEqual(call("editHost"), [[[1]], [1, 2]]);
});
