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

test("result returns only status, fault and data without consuming debugger snapshots", async () => {
  const vm = await runtime();
  const result = () => JSON.parse(vm.vm.result(0));
  assert.equal(vm.vm.result(1), null);
  vm.recv("{ x 'saved } %8 [ 'ok #u64 18446744073709551615 ] 'oops %7 x");
  vm.advance(3);
  const stack = [11, [11, [9, "ok"], [16, "18446744073709551615"]]];
  assert.deepEqual(result(), [[9, "RUNNING"], [1], stack]);
  vm.vm.collect();
  const state = vm.snapshot();
  assert.deepEqual(state[5], [11, [12, [8, "x"], [9, "saved"]]]);
  assert.deepEqual(state[7].at(-1), [8, "x"]);
  vm.advance();
  vm.vm.collect();
  assert.deepEqual(result(), [[9, "FAULT"], [9, "oops"], stack]);
  assert.equal(vm.snapshot()[5], null);
  vm.deFault();
  vm.advance();
  assert.deepEqual(result(), [[9, "HALT"], [1], [...stack, [9, "saved"]]]);
  vm.recv("{ x 'changed } %8");
  vm.advance();
  result();
  assert.equal(vm.snapshot()[5][1][2][1], "changed");
});

test("recvJSON queues one inert literal with the same types as json>", async () => {
  const vm = await runtime();
  const payload = JSON.stringify({
    source: '" ] %13 %7 ( js fetch frame ) 🐜',
    values: [true, false, null, -8, 0.125, [0, "6", [19, "13"]]],
  });
  const expected = await evaluate(JSON.stringify(payload) + " json>");
  vm.vm.recvJSON(1, "[");
  vm.recv("'before");
  vm.vm.recvJSON(0, payload);
  vm.vm.recvJSON(0, '"%13"');
  vm.recv("'after");
  vm.vm.collect();
  vm.advance();
  assert.deepEqual(JSON.parse(vm.vm.result(0)), [
    [9, "HALT"], [1], [11, [9, "before"], ...expected, [9, "%13"], [9, "after"]],
  ]);
  assert.deepEqual(vm.scripts, []);
});

test("recvJSON rejects partial data and preserves pending inputs across faults", async () => {
  const vm = await runtime();
  vm.recv("'pending");
  vm.vm.recvJSON(0, '"ignored" %13');
  vm.vm.recvJSON(0, "null");
  vm.vm.collect();
  vm.advance();
  assert.deepEqual(JSON.parse(vm.vm.result(0)), [[9, "FAULT"], [9, "trailing JSON data"], [11]]);
  vm.deFault();
  vm.advance();
  assert.deepEqual(JSON.parse(vm.vm.result(0)), [[9, "HALT"], [1], [11, [9, "pending"], [2]]]);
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

test("STORK kind predicates classify every kind, including unsigned numbers and symbols", async () => {
  const samples = [
    ["#7 #n", "tag?"], ["%36", "tag?"], ["#u"], ["#n"], ["#f"],
    ["word", "container?"], ["'text", "container?"], ["#b 'bytes", "container?"],
    ["[ ]", "container?"], ["{ }", "container?"],
    ...[8, 16, 32, 64].map(bits => [`#u${bits} 1`, "num?", "u?"]),
    ...[8, 16, 32, 64].map(bits => [`#i${bits} 1`, "num?", "i?"]),
    ...[16, 32, 64].map(bits => [`#f${bits} 1`, "num?", "f?"]),
  ];
  const values = samples.map(([value]) => value).join(" ");
  for (const word of ["tag?", "container?", "num?", "u?", "i?", "f?"]) {
    const expected = samples.map(([, ...words]) => [3, words.includes(word)]);
    assert.deepEqual(await evaluate(`[ ${values} ] [ ${word} ] map`), [[11, ...expected]], word);
  }
});

test("immediate> removes one tag without executing its contents", async () => {
  assert.deepEqual(await evaluate(`
    'before literal %36 immediate> [ drop ] >immediate immediate>
    #7 #8 'nested immediate>
  `), [[9, "before"], [19, "36"], [11, [8, "drop"]], [0, "8", [9, "nested"]]]);

  const vm = await runtime();
  vm.bootstrap();
  vm.recv("[ drop ] immediate>");
  vm.advance();
  const [, status, , , error] = vm.snapshot();
  assert.equal(status[1], "FAULT");
  assert.equal(error[1], "kind mismatch");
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

test("host functions pop F64 arguments in order and return numbers, booleans or nothing", async () => {
  const m = await runtime();
  const seen = [];
  assert.equal(m.vm.bindFunctions({
    start: () => 10,
    minus: (a, b) => a - b,
    record: (a, b, c) => { seen.push([a, b, c]); },
    positive: x => x > 0,
  }), true);
  m.vm.bindCommands(["ignored"]);
  m.recv("start #f64 3 minus #f64 1 #f64 2 #f64 3 record #f64 -1 %131");
  m.advance();
  assert.deepEqual(seen, [[1, 2, 3]]);
  assert.deepEqual(m.snapshot()[6], [11, [48, "7.0"], [3, false]]);
  assert.equal(m.vm.takeCommands(), null);
  m.vm.init();
  m.recv("%128");
  m.advance();
  assert.equal(m.snapshot()[4][1], "unbound op %128");
});

test("host argument storage and decimal output survive memory growth, GC and rebinding", async () => {
  const m = await runtime();
  const all = (...args) => args.every((n, i) => n === i);
  Object.defineProperty(all, "length", { value: 256, configurable: true });
  assert.throws(() => m.vm.bindFunctions({ all }), RangeError);
  Object.defineProperty(all, "length", { value: 255 });
  m.vm.bindFunctions({ all, negate: x => -x });
  m.recv("#f64 0 negate");
  m.advance();
  assert.deepEqual(m.snapshot()[6], [11, [48, "-0.0"]]);
  m.recv('"' + "x".repeat(1024 * 1024) + '" %48');
  m.recv(Array.from({ length: 255 }, (_, i) => "#f64 " + i).join(" ") + " all #f64 2.5 negate");
  m.vm.collect();
  m.advance();
  assert.deepEqual(m.snapshot()[6], [11, [48, "-0.0"], [3, true], [48, "-2.5"]]);
  m.vm.init();
  m.vm.bindFunctions({ first: () => 1 });
  m.recv("%128");
  m.advance();
  assert.deepEqual(m.snapshot()[6], [11, [48, "1.0"]]);
});

test("invalid inputs never invoke a callback and host errors become recoverable faults", async () => {
  const m = await runtime();
  let calls = 0;
  assert.throws(() => m.vm.bindFunctions({ "x %13": () => 1 }), /command names/);
  assert.throws(() => m.vm.bindFunctions({ x: 1 }), TypeError);
  m.vm.bindFunctions({
    send: x => { calls++; throw Error("rejected " + x); },
    invalid: () => "wrong type",
  });
  for (const [source, error] of [["send", "stack underflow"], ["#f32 1 send", "kind mismatch"],
    ["#f64 2 send", "rejected 2"], ["invalid", "Invalid host result"]]) {
    m.recv(source);
    m.advance();
    assert.equal(m.snapshot()[4][1], error);
    m.deFault();
  }
  assert.equal(calls, 1);
});

test("host commands batch in binding order per VM, preserve aliases and drain once", async () => {
  for (const [names, tone, gate] of [[["tone", "gate!"], "0", "1"], [["gate!", "tone"], "1", "0"]]) {
    const vm = await runtime();
    vm.vm.bindCommands(names);
    vm.vm.bindCommands(["ignored"]);
    vm.recv("[ #u8 9 ] #u8 0 %49 tone [ 'off ] gate! [ ] %128");
    vm.advance();
    vm.vm.collect();
    assert.deepEqual(JSON.parse(vm.vm.result(0)), [[9, "HALT"], [1], [11, [11, [19, "9"]]]]);
    assert.deepEqual(JSON.parse(vm.vm.takeCommands()), [11,
      [11, [19, tone], [19, "9"]], [11, [19, gate], [9, "off"]], [11, [19, "0"]],
    ]);
    assert.equal(vm.vm.takeCommands(), "[11]");
    vm.recv("[ #t ] gate!");
    vm.advance();
    assert.deepEqual(JSON.parse(vm.vm.takeCommands()), [11, [11, [19, gate], [3, true]]]);
  }
});

test("command registration rejects invalid names and handles all 128 slots", async () => {
  const vm = await runtime();
  const names = Array.from({ length: 128 }, (_, i) => "audio-" + i);
  for (const invalid of [[], [""], [42], ["a", "a"], ["a b"], ["%7"], ["a", "["], [...names, "extra"]]) {
    assert.throws(() => vm.vm.bindCommands(invalid), /command names/);
    assert.equal(vm.vm.takeCommands(), null);
  }
  vm.vm.bindCommands(names);
  vm.recv("[ ] audio-127 [ ] %255");
  vm.advance();
  assert.deepEqual(JSON.parse(vm.vm.takeCommands()), [11, [11, [19, "127"]], [11, [19, "127"]]]);
});

test("command opcodes require an enabled slot and a vector argument", async () => {
  const vm = await runtime();
  vm.vm.bindCommands(["tone"]);
  vm.vm.enableFetch();
  vm.canvas();
  for (const [code, error] of [["tone", "stack underflow"], ["#f tone", "kind mismatch"],
    ["[ ] %129", "unbound op %129"], ["'x %13", "JavaScript"]]) {
    vm.recv(code);
    vm.advance();
    assert.match(vm.snapshot()[4][1], new RegExp(error));
    assert.equal(vm.vm.takeCommands(), "[11]");
    vm.deFault();
  }
  assert.deepEqual(vm.scripts, []);
  vm.recv("[ ] tone");
  vm.advance();
  vm.vm.init();
  assert.equal(vm.vm.takeCommands(), null);
  vm.recv("[ ] %128");
  vm.advance();
  assert.equal(vm.snapshot()[4][1], "unbound op %128");
  for (const bind of [vm.canvas, vm.enableFetch]) {
    vm.vm.init();
    bind();
    vm.vm.bindCommands(["tone"]);
    assert.equal(vm.vm.takeCommands(), null);
  }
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
  assert.deepEqual(JSON.parse(vm.vm.result(0)), [[9, "YIELDED"], [1], [11]]);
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

test("Life distinguishes an isolated cell from an empty cell with eight neighbors", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.canvas();
  vm.enableJS(1);
  vm.recv(life);
  vm.frame();
  vm.event(["clear"]);
  vm.frame();
  // At the default scale all cell coordinates are multiples of four.
  for (const x of [4, 8, 12]) {
    for (const y of [4, 8, 12]) {
      if (x === 8 && y === 8) continue;
      vm.event(["click", x, y]);
      vm.frame();
    }
  }
  vm.event(["click", 40, 40]);
  const [status, error, { rects }] = JSON.parse(vm.frame());
  assert.equal(status, "YIELDED", error);
  assert(!rects.some(([x, y]) => x === 8 && y === 8));
  assert.deepEqual(rects.find(([x, y]) => x === 40 && y === 40), [40, 40, 3, 3, "#ffff00"]);
});

test("lookup checks collisions and inherited keys across scope edits", async () => {
  // x and s33 share a summary bit. y and s75 use bits 0 and 31.
  const vm = await runtime();
  vm.recv(`
    { x 'A s33 'B y 'C s75 'D read-all ( x s33 y s75 ) } %8
    read-all
    { x 'a s75 'd } %19 y 'c %30 %8 read-all
    { s33 'b } %8 read-all
    'ignored %8 read-all %9
  `);
  vm.advance();
  vm.vm.collect();
  vm.recv("%9 read-all %9 read-all");
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  const groups = ["ABCD", "aBcd", "abcd", "abcd", "aBcd", "ABCD"];
  assert.deepEqual(data, [11, ...groups.join("").split("").map(x => [9, x])]);
});

test("become invalidates cached words reused in the replacement contexts", async () => {
  assert.deepEqual(await evaluate(`
    { x 'old read-x ( x ) } enter read-x
    [ ] [ ] rpush <contexts { x 'new } lpush rpush [ read-x ] rpush become
  `), [[9, "new"]]);
});

test("map resumes in order after yields and collection with pending code values", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.canvas();
  vm.recv("#u32 1 #u32 1 canvas-size 'seed [ first %24 [ #t ] ] [ #i32 0 frame ] map");
  for (const value of [[8, "first"], [0, "6", [19, "24"]], [11, [3, true]]]) {
    assert.equal(JSON.parse(vm.frame())[0], "YIELDED");
    vm.vm.collect();
    assert.deepEqual(vm.snapshot()[6], [11, [9, "seed"], value]);
  }
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [9, "seed"],
    [11, [8, "first"], [0, "6", [19, "24"]], [11, [3, true]]]]);
});

test("map keeps prior results off the caller's stack and returns code as data", async () => {
  assert.deepEqual(await evaluate("[ ] [ fault ] map [ ] 'unused map"), [[11], [11]]);
  assert.deepEqual(await evaluate("[ 'a 'b ] [ dup ] map"), [[9, "a"], [9, "b"], [11, [9, "a"], [9, "b"]]]);
  assert.deepEqual(await evaluate("'seed [ a %24 ] [ <data nip ] map"), [
    [9, "seed"], [11, [11, [9, "seed"], [8, "a"]], [11, [9, "seed"], [0, "6", [19, "24"]]]],
  ]);
  assert.deepEqual(await evaluate("[ a %24 ] [ ] map"), [[11, [8, "a"], [0, "6", [19, "24"]]]]);
  assert.deepEqual(await evaluate("[ [ ] [ #u8 1 #u8 2 ] ] [ [ #u8 1 + ] map ] map"),
    [[11, [11], [11, [19, "2"], [19, "3"]]]]);
});

test("map validates the quotation and the index before scheduling more work", async () => {
  for (const [source, message] of [
    ["[ 'x ] 'invalid map", "map needs a vector and a quotation"],
    ["[ 'x ] [ ] #i32 -1 %41", "invalid map index"],
    ["[ 'x ] [ drop ] map", "stack underflow"],
  ]) {
    const vm = await runtime();
    vm.bootstrap();
    vm.recv(source);
    vm.advance();
    assert.equal(vm.snapshot()[1][1], "FAULT");
    assert.equal(vm.snapshot()[4][1], message);
  }
});

test("consuming a temporary duplicate never releases escaped aliases", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("[ ] 'a rpush dup <data");
  vm.advance();
  vm.vm.collect();
  vm.recv("swap #u8 0 get drop swap #u8 0 'b set");
  vm.advance();
  const a = [11, [9, "a"]];
  assert.deepEqual(vm.snapshot()[6], [11, [11, a, a], [11, [9, "b"]]]);

  const m = [12, [9, "key"], a];
  assert.deepEqual(await evaluate(`
    { } 'key [ 'a ] set dup dup 'key has drop dup size drop 'key [ 'b ] set
  `), [m, [12, [9, "key"], [11, [9, "b"]]]]);
  assert.deepEqual(await evaluate("[ ] 'a rpush dup [ ] swap rpush swap dup size drop 'b rpush"),
    [[11, a], [...a, [9, "b"]]]);
});

test("copying and growing a wrapped ring preserves both versions", async () => {
  const values = [11, ...["b", "c", "d", "a"].map(s => [9, s])];
  assert.deepEqual(await evaluate("[ 'a 'b 'c 'd ] lpop rpush dup 'e rpush"),
    [values, [...values, [9, "e"]]]);
  assert.deepEqual(await evaluate("[ 'a 'b 'c 'd 'e 'f 'g 'h ] " + "lpop drop ".repeat(7) + "dup 'i lpush"),
    [[11, [9, "h"]], [11, [9, "i"], [9, "h"]]]);
});

test("stack and branch words handle aliases, numeric conditions and literal code", async () => {
  assert.deepEqual(await evaluate("'a 'b 'c rot over over2 dup"),
    ["b", "c", "a", "c", "c", "c"].map(s => [9, s]));
  assert.deepEqual(await evaluate(`
    #i32 0 [ 'unused ] [ 'no ] if #u16 257 'yes 'unused if
    #t literal %36 when #f [ fault ] when { if ( 'custom ) } enter if leave
  `), ["no", "yes", "yes", "custom"].map(s => [9, s]));
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("#u8 2 [ ] [ ] if");
  vm.advance();
  assert.equal(vm.snapshot()[1][1], "FAULT");
  assert.equal(vm.snapshot()[4][1], "invalid get index");
});

test("stepping a branch exposes the selected quotation's instructions", async () => {
  const vm = await runtime();
  vm.recv("#t [ 'yes ] [ 'no ] %39 #f [ 'unused ] %40 'end");
  vm.advance(3);
  vm.advance(1);
  assert.deepEqual(vm.snapshot()[7][1], [9, "yes"]);
  vm.vm.collect();
  vm.advance(4);
  assert.deepEqual(vm.snapshot()[7], [11, [9, "end"]]);
  vm.advance(1);
  assert.deepEqual(vm.snapshot()[6], [11, [9, "yes"], [9, "end"]]);
});

test("reused if, when and eval still expand their operands after a cache hit", async () => {
  assert.deepEqual(await evaluate(`
    { choose ( dup [ 'yes ] [ 'no ] if swap [ 'extra ] when [ 'end ] eval ) } enter
    #t choose #f choose #t choose
  `), ["yes", "extra", "end", "no", "end", "yes", "extra", "end"].map(s => [9, s]));
});

test("single stepping a warmed word exposes the original quotation and primitive", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("{ twice ( #u8 2 * ) word ( twice ) } enter #u8 3 word");
  vm.advance();
  vm.recv("word");
  vm.advance(3);
  assert.deepEqual(vm.snapshot()[7], [11, [0, "6", [11, [19, "2"], [8, "*"]]]]);
  vm.advance(3);
  assert.deepEqual(vm.snapshot()[7], [11, [0, "6", [19, "66"]]]);
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [19, "12"]]);
});

test("halt stops the current advance and keeps the remaining instructions for resume", async () => {
  for (const steps of [2, 100, -1]) {
    const vm = await runtime();
    vm.bootstrap();
    vm.recv("'before %0 'middle halt 'after");
    vm.advance(steps);
    assert.equal(vm.vm.status(), 2);
    assert.deepEqual(vm.snapshot()[6], [11, [9, "before"]]);
    assert.deepEqual(vm.snapshot()[7], [11, [9, "middle"], [8, "halt"], [9, "after"]]);
    vm.advance();
    assert.equal(vm.vm.status(), 2);
    assert.deepEqual(vm.snapshot()[7], [11, [9, "after"]]);
    vm.advance();
    assert.deepEqual(vm.snapshot()[6], [11, [9, "before"], [9, "middle"], [9, "after"]]);
  }
});

test("halt ends a synchronous call without carrying code into the next call", async () => {
  const { vm } = await runtime();
  assert.deepEqual(JSON.parse(vm.runJSON("%0 'skipped", "1", 100)), [[9, "HALT"], [1], [11, [32, "1"]]]);
  assert.deepEqual(JSON.parse(vm.runJSON("", "2", 0)), [[9, "RUNNING"], [1], [11]]);
  vm.advance(0, -1);
  assert.deepEqual(JSON.parse(vm.result(0)), [[9, "HALT"], [1], [11, [32, "2"]]]);
});

test("runJSON keeps code and data separate and reuses the loaded vocabulary", async () => {
  const { vm } = await runtime();
  vm.recv(0, 0, "{ extract ( 'draft %31 ) } %8");
  const run = (value, word = "extract") => JSON.parse(vm.runJSON(word, JSON.stringify({ draft: value }), 100));
  const result = text => [[9, "HALT"], [1], [11, [9, text]]];
  for (const text of ["%7 } [", "🐜".repeat(15000), "a".repeat(70000), "x"]) {
    assert.deepEqual(run(text), result(text));
    vm.collect();
  }
  assert.deepEqual(run("界", " ".repeat(2048) + "extract"), result("界"));
  assert.deepEqual(JSON.parse(vm.runJSON("never-run", "{} false", 100)),
    [[9, "FAULT"], [9, "trailing JSON data"], [11]]);
  vm.deFault(0);
  assert.deepEqual(run("ok"), result("ok"));
});

test("runJSON honors the step limit and drains a command batch only on request", async () => {
  const { vm } = await runtime();
  vm.bindCommands(["record"]);
  assert.deepEqual(JSON.parse(vm.runJSON("record", "[1]", 1)), [[9, "RUNNING"], [1], [11, [11, [32, "1"]]]]);
  vm.advance(0, -1);
  assert.equal(vm.status(), 2);
  assert.deepEqual(JSON.parse(vm.runJSON("record", "[2]", 10, true)), [
    [9, "HALT"], [1], [11, [11, [19, "0"], [32, "1"]], [11, [19, "0"], [32, "2"]]],
  ]);
  assert.equal(vm.takeCommands(), "[11]");
});
