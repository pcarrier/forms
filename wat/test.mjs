import assert from "node:assert/strict";
import test from "node:test";
import { example, runtime, life } from "./harness.mjs";

async function evaluate(program) {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(program);
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  return data.slice(1);
}

test("single stepping exposes each alias lookup across nested scopes", async () => {
  const vm = await runtime();
  vm.recv("{ x 'outer alias x read-x ( alias ) } %8 [ read-x { x 'inner } %8 read-x %9 read-x ] %2 %9");
  const symbols = [];
  for (let step = 0; ; step++) {
    assert.ok(step < 50);
    vm.vm.collect();
    vm.advance(1);
    const [, status, , , error, , data, stream] = vm.snapshot();
    if (status[1] === "HALT") {
      assert.deepEqual(data, [11, [9, "outer"], [9, "inner"], [9, "outer"]]);
      break;
    }
    assert.equal(status[1], "RUNNING", error[1]);
    if (stream[1][0] === 8) symbols.push(stream[1][1]);
  }
  assert.deepEqual(symbols, Array(3).fill(["read-x", "alias", "x"]).flat());
});

test("playground examples return the expected numeric results", async () => {
  assert.deepEqual(await evaluate(example("numerals")), [[18, "43"], [18, "2"]]);
  assert.deepEqual(await evaluate(example("factorial")), [[16, "2432902008176640000"]]);
  assert.deepEqual(await evaluate(example("fibonacci")), [[16, "75025"]]);
  const words = await evaluate(example("prng"));
  assert.equal(words.length, 10);
  assert.deepEqual(words.at(-1), [16, "13833565160122170005"]);
});

test("FizzBuzz picks the first matching cond clause and falls back to the number", async () => {
  const expected = "1 2 Fizz 4 Buzz Fizz 7 8 Fizz Buzz 11 Fizz 13 14 FizzBuzz".split(" ");
  assert.deepEqual(await evaluate(example("fizzbuzz")), expected.map(value => [9, value]));
});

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

test("STOR and JSON have distinct escapes for control bytes and punctuation", async () => {
  const stor = String.raw`"\b\t\n\v\f\r\'\ \"\\\41"`;
  assert.deepEqual(await evaluate(stor + " dup >stor stor>"), [
    [9, "\b\t\n\v\f\r' \"\\A"], [9, "\b\t\n\v\f\r' \"\\A"],
  ]);
  const json = String.raw`"\b\t\n\f\r\/\"\\\u0041"`;
  assert.deepEqual(await evaluate(JSON.stringify(json) + " json>"), [[9, "\b\t\n\f\r/\"\\A"]]);
  for (const escape of ["v", "'", " ", "41"]) {
    const vm = await runtime();
    vm.bootstrap();
    vm.recv(JSON.stringify('"\\' + escape + '"') + " json>");
    vm.advance();
    assert.equal(vm.snapshot()[1][1], "FAULT");
  }
});

test("opcode digits allow trailing separators while quoted symbols bypass STOR syntax", async () => {
  const source = String.raw`[ %_9 %2_5__5_ %+_1 %-1 %0_0__1 \'%1 \"[ word" ]`;
  assert.deepEqual(await evaluate(source), [[11,
    [8, "%_9"], [0, "6", [19, "255"]], [8, "%+_1"], [0, "6", [19, "255"]],
    [0, "6", [19, "1"]], [8, "%1"], [8, "[ word"],
  ]]);
});

test("printing keeps the width of every numeric kind", async () => {
  const source = "[ #u8 1 #u16 2 #u32 3 #u64 4 #i8 -1 #i16 -2 #i32 -3 #i64 -4 #f16 0.25 #f32 -1.5 #f64 2.5 ]";
  assert.deepEqual(await evaluate(source + " >stor"), [[9, source]]);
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

test("canvas preserves signed decimal fields and reports the first invalid argument", async () => {
  const vm = await runtime();
  vm.canvas();
  vm.recv('#u32 24576 #u32 24576 canvas-size #i32 -24576 #i32 -1 #u32 24576 #u32 0 "#abcdef" canvas-rect #i32 -1 frame');
  const [status, error, frame] = JSON.parse(vm.frame());
  assert.equal(status, "YIELDED", error);
  assert.equal(frame.delay, -1);
  assert.deepEqual(frame.rects, [[-24576, -1, 24576, 0, "#abcdef"]]);
  vm.recv('#u64 18446744073709551615 #n #n #n "bad" canvas-rect');
  assert.deepEqual(JSON.parse(vm.frame()).slice(0, 2), ["FAULT", "canvas value out of range"]);
});

test("stepFrame keeps partial drawing until yield and shares the nextFrame cursor", async () => {
  const { vm } = await runtime();
  vm.enableCanvas();
  const { recv, stepFrame: step, nextFrame: next } = vm;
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

test("Life responds to playback controls and keeps all four corners distinct on a 1024 × 1024 torus", async () => {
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
  const second = frame();
  assert.equal(Object.fromEntries(second.labels).generation, "1");
  assert.deepEqual(frame("pause").rects, second.rects);
  assert.equal(Object.fromEntries(frame("step").labels).generation, "2");
  assert.equal(Object.fromEntries(frame("reset").labels).generation, "0");
  assert.equal(vm.scripts.length, 1);
  frame("clear");
  assert.equal(Object.fromEntries(frame("click", 5, 5).labels).population, "1");
  assert.equal(Object.fromEntries(frame().labels).population, "1");
  assert.equal(Object.fromEntries(frame("click", 5, 5).labels).population, "0");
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
