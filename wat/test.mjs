import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runtime, life } from "./harness.mjs";
import Module from "./runtime.js";

async function evaluate(program) {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(program);
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  return data.slice(1);
}

test("symbol caches follow the current scope and survive collection", async () => {
  const vm = await runtime();
  vm.recv("{ x 'outer word ( x ) } %8 word word");
  vm.advance();
  vm.vm.collect();
  vm.recv("word { x 'inner } %8 word %9 word");
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, ...["outer", "outer", "outer", "inner", "outer"].map(x => [9, x])]);
});

test("become replaces all three stacks, including the remaining stream", async () => {
  assert.deepEqual(await evaluate("'old [ [ 'first ] [ { x 'second } ] [ x ] ] become 'unused"),
    [[9, "first"], [9, "second"]]);
});

test("a rotated vector becomes a contiguous data stack and survives GC", async () => {
  const vm = await runtime();
  // Build a continuation with the data vector wrapped around its first slot.
  vm.recv("[ ] [ #u8 3 ] #u8 17 %22 %24 [ ] %24 [ %51 %51 %70 #u8 1 %49 %64 ] %24 %12");
  vm.advance(9);
  vm.vm.collect();
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [19, "5"], [19, "7"]]);
});

test("frequencies handles duplicates at capacity and grows beyond the reservation", async () => {
  const keys = Array.from({ length: 8192 }, (_, i) => "#u32 " + i);
  const [counts] = await evaluate("[ " + keys.join(" ") + " #u32 0 #u32 8192 #u32 8192 ] frequencies");
  assert.equal(counts.length, 1 + 8193 * 2);
  assert.deepEqual(counts.slice(0, 3), [12, [17, "0"], [16, "2"]]);
  assert.deepEqual(counts.slice(-4), [[17, "8191"], [16, "1"], [17, "8192"], [16, "2"]]);
});

test("editing a collection preserves aliases and insertion order", async () => {
  assert.deepEqual(await evaluate("[ #t ] dup #f lpush #n rpush lpop drop"), [
    [11, [3, true]], [11, [3, true], [2]],
  ]);
  assert.deepEqual(await evaluate("[ 'b 'a 'b ] frequencies dup 'b #u64 3 set 'a dissoc"), [
    [12, [9, "b"], [16, "2"], [9, "a"], [16, "1"]],
    [12, [9, "b"], [16, "3"]],
  ]);
  assert.deepEqual(await evaluate("{ a ( 'no ) b [ 'yes ] } [ ] each-kv"), [
    [8, "a"], [0, "6", [11, [9, "no"]]], [8, "b"], [11, [9, "yes"]],
  ]);
});

test("STOR and SAP preserve quoted symbols, tagged code, bytes and UTF-8", async () => {
  const literal = String.raw`[ \'[ #b "\00\ff" #B "YQ" "🐜" ( #n ) { x #u } ]`;
  const [original, decoded, sap] = await evaluate(literal + " dup >stor stor> dup >sap");
  assert.deepEqual(decoded, original);
  assert.deepEqual(JSON.parse(sap[1]), original);
  assert.deepEqual(await evaluate(literal + " dup >stor stor> ="), [[3, true]]);
  assert.deepEqual(await evaluate("'[true,null,2] json>"), [[11, [3, true], [2], [32, "2"]]]);
});

test("malformed input faults without executing a partial program", async () => {
  for (const text of ["'partial [", "{ key }", "#e", "#i8 hello", '"unfinished', "[ ".repeat(300)]) {
    const vm = await runtime();
    vm.recv(text);
    vm.advance();
    assert.equal(vm.snapshot()[1][1], "FAULT", text);
    assert.deepEqual(vm.snapshot()[6], [11]);
  }
});

test("a fault pauses queued work until deFault, including prepended input", async () => {
  const vm = await runtime();
  vm.recv("'oops %7 'last");
  vm.advance();
  vm.recv("'first", 1);
  vm.advance();
  assert.deepEqual(vm.snapshot()[4], [9, "oops"]);
  vm.vm.collect();
  vm.deFault();
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [9, "first"], [9, "last"]]);
});

test("JavaScript and canvas bindings are opt-in and independent", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("'hello js");
  vm.advance();
  assert.equal(vm.snapshot()[1][1], "FAULT");
  assert.deepEqual(vm.scripts, []);
  vm.enableJS(1);
  vm.deFault();
  vm.recv("js canvas-event");
  vm.advance();
  assert.deepEqual(vm.scripts, ["hello"]);
  assert.equal(vm.snapshot()[1][1], "FAULT");
  vm.deFault();
  vm.canvas();
  vm.event(["speed", 9]);
  vm.vm.collect();
  vm.recv("canvas-event canvas-event");
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [11, [9, "speed"], [32, "9"]], [1]]);
});

test("stepFrame keeps partial drawing until yield and shares the nextFrame cursor", async () => {
  const { cwrap } = await Module(readFileSync(new URL("../wasm/storm.wasm", import.meta.url)));
  cwrap("enableCanvas", null)();
  const recv = cwrap("recv", null, ["number", "number", "string"]);
  const step = cwrap("stepFrame", "string", ["number"]);
  const next = cwrap("nextFrame", "string", []);
  recv(0, 0, '#u32 2 #u32 3 canvas-size "#abcdef" canvas-clear #u32 4 frame #u32 5 frame');
  assert.equal(step(9), null);
  assert.deepEqual(JSON.parse(step(1)), ["YIELDED", "", {
    width: 2, height: 3, delay: 4, rects: [[0, 0, 2, 3, "#abcdef"]], labels: [],
  }]);
  assert.equal(step(2), null);
  assert.deepEqual(JSON.parse(next()), ["YIELDED", "", {
    width: 2, height: 3, delay: 5, rects: [], labels: [],
  }]);
  assert.equal(JSON.parse(step(1))[0], "HALT");
  recv(0, 0, "'oops %7");
  assert.deepEqual(JSON.parse(step(2)).slice(0, 2), ["FAULT", "oops"]);
});

test("Life keeps all four corners distinct on a 1024 × 1024 torus", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.canvas();
  vm.enableJS(1);
  vm.recv(life);
  function frame(...input) {
    if (input.length) vm.event(input);
    const [status, error, frame] = JSON.parse(vm.frame());
    assert.equal(status, "YIELDED", error);
    return frame;
  }
  const first = frame();
  assert.equal(first.delay, 0);
  assert.equal(Object.fromEntries(first.labels).population, "387");
  frame("clear");
  assert.equal(frame("width", 1024).height, 512);
  frame("height", 1024);
  frame("scale", 24);
  frame("template", "block");
  frame("click", 24575, 24575);
  vm.vm.collect();
  const board = frame("step");
  assert.deepEqual([board.width, board.height, board.delay], [24576, 24576, -1]);
  assert.equal(Object.fromEntries(board.labels).population, "4");
  const white = board.rects.filter(rect => rect[4] === "#ffffff");
  assert.deepEqual(white.map(([x, y]) => [x, y]).sort(),
    [[0, 0], [0, 24552], [24552, 0], [24552, 24552]]);
});
