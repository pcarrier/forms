import assert from "node:assert/strict";
import test from "node:test";
import { compileFunction, compileProgram, form } from "./npm/index.mjs";
import { form as storm } from "../wat/npm/index.mjs";

for (const mode of ["interpreted", "compiled", "saved", "worker"]) {
  async function open(t, source, words, options) {
    const limits = { ...options, manual: true };
    if (mode === "saved") return storm((await compileProgram(source, { link: true })).bytes, words, limits);
    if (mode === "worker") {
      const session = await form(source, words, { ...limits, compiled: true, timeoutMs: 2000 });
      t.after(() => session.close());
      return session;
    }
    return form(source, words, { ...limits, compiled: mode === "compiled" });
  }

  test(mode + " pauses at the caller's boundaries across startup and host waits", async t => {
    const seen = [];
    const app = await open(t, "tick tick def sum ( fetchItem fetchItem + )", {
      tick: () => { seen.push("tick"); },
      fetchItem: async () => { seen.push("fetchItem"); return 21; },
      pass: x => x,
    });
    assert.deepEqual(seen, []);
    await assert.rejects(app.invoke("tick", [], 10), /pending/);
    assert.deepEqual(await app.resume(1), { done: false, steps: 1 });
    assert.deepEqual(seen, []);
    assert.deepEqual(await app.resume(2), { done: false, steps: 2 });
    assert.deepEqual(seen, ["tick"]);
    const start = await app.resume(1000);
    assert.ok(start.done && start.steps < 1000);
    assert.equal(start.value, undefined);
    assert.deepEqual(seen, ["tick", "tick"]);
    await assert.rejects(app.resume(10), /No Form operation/);

    assert.deepEqual(await app.invoke("sum", [], 3), { done: false, steps: 3 });
    assert.deepEqual(seen, ["tick", "tick"]);
    assert.deepEqual(await app.resume(2), { done: false, steps: 2 });
    await assert.rejects(app.invoke("tick", [], 10), /pending/);
    assert.deepEqual(seen, ["tick", "tick", "fetchItem"]);
    assert.deepEqual(await app.resume(1), { done: false, steps: 1 });
    assert.deepEqual(seen, ["tick", "tick", "fetchItem", "fetchItem"]);
    const result = await app.resume(100);
    assert.ok(result.done && result.steps < 100);
    assert.equal(result.value, 42);
    const data = [form.undef, Symbol.for("symbol"), new Uint8Array(300_000).fill(16)];
    assert.deepEqual(await app.invoke("pass", [data], 2), { done: true, steps: 2, value: data });
  });

  test(mode + " cancellation, faults and hard caps roll back a paused call", async t => {
    let count = 0;
    const app = await open(t, `
      def x #u8 1
      def loop ( loop )
      def edit ( def x #u8 2 mark loop )
      def fail ( def x #u8 3 reject )
      def save ( def x #u8 4 x )
    `, {
      mark: () => { count++; },
      reject: async () => { throw Error("offline"); },
    }, { steps: 200 });
    assert.equal((await app.resume(1000)).done, true);
    assert.equal((await app.invoke("edit", [], 100)).done, false);
    assert.equal(count, 1);
    await app.cancel();
    await assert.rejects(app.cancel(), /No paused/);
    assert.equal((await app.invoke("x", [], 10)).value, 1);
    assert.equal((await app.invoke("edit", [], 150)).done, false);
    await assert.rejects(app.resume(100), /call.*step budget/);
    assert.equal(count, 2);
    assert.equal((await app.invoke("x", [], 10)).value, 1);
    assert.equal((await app.invoke("fail", [], 2)).done, false);
    await assert.rejects(app.resume(100), /offline/);
    assert.equal((await app.invoke("x", [], 10)).value, 1);
    assert.equal((await app.invoke("save", [], 1)).done, false);
    assert.equal((await app.resume(100)).value, 4);
    assert.equal((await app.invoke("x", [], 10)).value, 4);
  });

  test(mode + " startup hard limit survives pauses and invalid grants", async t => {
    let count = 0;
    const app = await open(t, "tick tick", { tick: async () => { count++; } }, { startupSteps: 3 });
    assert.equal((await app.resume(1)).done, false);
    for (const bad of [undefined, null, 0, -1, 0.1, "2", NaN, Infinity, 2 ** 31]) {
      await assert.rejects(app.resume(bad), /steps/);
    }
    await assert.rejects(app.resume(10), /startup.*step budget/);
    assert.equal(count, 1);
    await assert.rejects(app.resume(1), /closed/);
  });
}

test("a manual call cannot be resumed or cancelled while waiting on its host", async () => {
  const wait = Promise.withResolvers();
  const app = await form("", { pause: () => wait.promise }, { manual: true });
  assert.deepEqual(await app.resume(1), { done: true, steps: 0, value: undefined });
  const result = app.invoke("pause", [], 2);
  await assert.rejects(app.resume(1), /reenter/);
  await assert.rejects(app.cancel(), /reenter/);
  wait.resolve(42);
  assert.deepEqual(await result, { done: true, steps: 2, value: 42 });
});

test("manual grants have no implicit million-step ceiling", async () => {
  const app = await form("def loop ( loop )", {}, { manual: true });
  await app.resume(100);
  assert.deepEqual(await app.invoke("loop", [], 1_000_001), { done: false, steps: 1_000_001 });
  assert.deepEqual(await app.resume(1), { done: false, steps: 1 });
  await app.cancel();
});

test("manual execution needs a STORM session and a valid call", async () => {
  await assert.rejects(form("", {}, { manual: "true" }), /boolean/);
  await assert.rejects(compileFunction("x", { x: "u32" }, { manual: true }), /STORM steps/);
  const app = await storm("", { id: x => x }, { manual: true });
  await app.resume(1);
  await assert.rejects(app.invoke("id", [1]), /steps/);
  await assert.rejects(app.invoke("", [], 1), /word name/);
  await assert.rejects(app.invoke("id", 1, 1), /array/);
  assert.equal((await app.invoke("id", [5], 5)).value, 5);
});
