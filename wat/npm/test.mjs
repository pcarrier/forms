import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { testArchive } from "../../tests/npm.mjs";
import manifest from "./package.json" with { type: "json" };

await testArchive(manifest.name, async (api, asset) => {
  assert.deepEqual(Object.keys(api).sort(), ["createFrames", "form"]);
  const { createFrames, form } = api;
  assert.equal(typeof createFrames, "function");
  assert.equal(typeof form.undef, "symbol");
  assert(WebAssembly.validate(readFileSync(asset("storm.wasm"))));

  const app = await form(`
    def square ( dup * )
    def sum ( load load + )
    def missing ( #u )
    def recurse ( recurse )
  `, { load: async () => 21, absent: () => form.undef, nothing: () => {} }, { steps: 100 });
  assert.equal(app.square(7), 49);
  assert.equal(await app.sum(), 42);
  assert.equal(app.missing(), form.undef);
  assert.equal(app.absent(), form.undef);
  assert.equal(app.nothing(), undefined);
  assert.throws(() => app.recurse(), /step budget/);
  assert.equal(app.square(3), 9);

  const bare = { stork: false };
  await assert.rejects(form("#u32 6 #u32 7 *", {}, bare), /undefined symbol \*/);
  const stork = readFileSync(asset("stork.stor"), "utf8");
  const custom = await form(stork + "\ndef square ( dup * )", {}, bare);
  assert.equal(custom.square(4), 16);
  await assert.rejects(form("", {}, { compiled: true }), /@formic\.id\/compiler/);
});
