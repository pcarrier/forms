// Compare complete worker responses, including stack order, step counts and
// current primitive. Requires both builds. No browser or network needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import examples from "../src/examples.ts";
import { runtime, life, stork } from "./harness.mjs";

async function pair() {
  const machines = [await runtime("nim"), await runtime()];
  for (const vm of machines) vm.bootstrap();
  assert.equal(machines[1].display(), machines[0].display());
  return machines;
}

test("single stepping matches Nim across aliases, nested eval and scope changes", async () => {
  const [nim, wat] = await pair();
  for (const text of [
    "{ x 'outer alias x read-x ( alias ) } enter read-x { x 'inner } enter read-x leave read-x leave",
    "[ [ #t ] #n rpush dup lpop ] eval <data <stream <contexts",
    "{ a ( 'no ) b [ 'yes ] } [ ] each-kv",
    "[ 'b 'a 'b ] frequencies dup 'b #u64 3 set 'a dissoc",
    examples.numerals,
    "[ [ 'new ] [ { x 'answer } ] [ x ] ] become 'unused",
  ]) {
    for (const vm of [nim, wat]) vm.recv(text);
    for (let step = 0; ; step++) {
      assert.ok(step < 500);
      wat.vm.collect();
      for (const vm of [nim, wat]) vm.advance(1);
      assert.equal(wat.display(), nim.display(), text + " at step " + step);
      const status = nim.snapshot()[1][1];
      assert.notEqual(status, "FAULT", text);
      if (status === "HALT") break;
    }
  }
});

test("example programs and serialized data match Nim", async () => {
  const [nim, wat] = await pair();
  for (const text of [
    examples.factorial, examples.prng, examples.fibonacci,
    "[ #n #t #i8 -128 #f64 0.125 ( dup ) ] >stor stor> >sap",
    "#b 'bytes >sap",
    "'[true,null,2,0.625] json> >sap",
  ]) {
    for (const vm of [nim, wat]) {
      vm.recv("clear-data " + text);
      vm.advance();
    }
    assert.equal(wat.display(), nim.display(), text);
    assert.equal(nim.snapshot()[1][1], "HALT", text);
  }
});

test("the playground yields the same requests and resumes the same program in both VMs", async () => {
  const [nim, wat] = await pair();
  for (const vm of [nim, wat]) {
    vm.enableFetch();
    vm.recv(examples.rule30);
  }
  for (const body of [
    '#B "' + readFileSync("public/rule30.cbor", "base64") + '"',
    JSON.stringify(readFileSync("public/automaton.stor", "utf8")),
  ]) {
    const request = nim.advance();
    assert.ok(request);
    assert.equal(wat.advance(), request);
    assert.equal(wat.display(), nim.display());
    for (const vm of [nim, wat]) vm.recv("{ 'body " + body + " }", 1);
  }
  for (const vm of [nim, wat]) {
    assert.ok(!vm.advance());
    assert.equal(vm.snapshot()[1][1], "HALT");
  }
  assert.equal(wat.display(), nim.display());
});

test("Life scripts, default evolution and interactive frames match Nim byte for byte", async () => {
  const [nim, wat] = await pair();
  for (const vm of [nim, wat]) {
    vm.enableJS(1);
    vm.canvas();
    vm.recv(life);
  }
  const events = [
    ...Array(56), ["pause"], ["clear"], ["click", 7, 8],
    ["template", "glider"], ["click", 511, 511], ["step"], ["width", 32],
    ["height", 9], ["scale", 24], ["speed", 8], ["pause"], ["reset"],
    ["width", 128], ["height", 128], ["scale", 4], ["speed", 21],
    ["clear"], ["width", 1024], ["height", 1024], ["scale", 24],
    ["click", 24575, 24575], ["step"], ["reset"], null,
  ];
  for (const [i, event] of events.entries()) {
    if (event) for (const vm of [nim, wat]) vm.event(event);
    if (i % 5 === 0) wat.vm.collect();
    const expected = nim.frame();
    assert.equal(JSON.parse(expected)[0], "YIELDED");
    assert.equal(wat.frame(), expected, "Life frame " + i);
  }
  assert.equal(nim.scripts.length, 1);
  assert.deepEqual(wat.scripts, nim.scripts);
});

// The WAT runtime uses Math.pow and Nim uses libm. A scale degree can
// round to adjacent doubles. Keep all other SAP values and tags exact.
function compareMusic(actual, expected, label) {
  if (actual === expected) return;
  if (Array.isArray(actual) && Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, label);
    if (actual[0] === 48 && expected[0] === 48) { // SAP F64
      const a = Number(actual[1]), b = Number(expected[1]);
      if (Number.isFinite(b) && Math.abs(a - b) <= Number.EPSILON * Math.abs(b)) return;
    }
    for (let i = 0; i < actual.length; i++) compareMusic(actual[i], expected[i], label);
    return;
  }
  assert.deepEqual(actual, expected, label);
}

test("Beats matches block previews and Web Audio commands", async () => {
  const [nim, wat] = await pair();
  const read = name => readFileSync("src/beats/" + name + ".stor", "utf8").trim();
  for (const name of ["techno", "dub", "glass", "jungle", "bossa", "funk", "chiptune", "orbit", "blank"]) {
    const blocks = ["library", "sound", "perform", "plots", name].flatMap(n => read(n).split(/\n\n+/));
    const code = blocks.map(code => JSON.stringify("[ " + code + " ]")).join("\n");
    for (const bar of [0, 1, 7, 15, 23, 31]) {
      for (const vm of [nim, wat]) {
        vm.recv("[ [ ] [ ] [ ] ] %12", 1);
        vm.advance(2);
        vm.recv(stork + "\n{ bar #u32 " + bar + " inspecting #f blocks [ " + code + " ] } %8\n" + read("notebook"));
        vm.advance(500000);
      }
      const expected = nim.snapshot();
      assert.equal(expected[1][1], "HALT");
      compareMusic(wat.snapshot()[6], expected[6], name + " bar " + bar);
    }
  }
});
