import assert from "node:assert/strict";
import test from "node:test";
import { example, run, runtime, life } from "./harness.mjs";
import { bindWords, RUNNING, HALT, UNDEF } from "./runtime.js";

async function evaluate(program, options) {
  const { status, error, data } = await run(program, options);
  assert.equal(status, "HALT", error);
  return data;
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

test("a prepended clear-stream can be stepped through after a halt", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("'kept halt literal %7 fault");
  vm.advance();
  vm.recv("clear-stream", 1);
  for (let step = 0; step < 32; step++) {
    vm.vm.collect();
    vm.advance(1);
    if (vm.vm.status() !== RUNNING) break;
  }
  const [, status, , , error, , data, stream] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  assert.deepEqual(data, [11, [9, "kept"]]);
  assert.deepEqual(stream, [11]);
  vm.recv("'resumed");
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [9, "kept"], [9, "resumed"]]);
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
    ["#7 #n", "tag?"], ["%49", "tag?"], ["#u"], ["#n"], ["#f"],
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
    'before literal %49 immediate> [ drop ] >immediate immediate>
    #7 #8 'nested immediate>
  `), [[9, "before"], [19, "49"], [11, [8, "drop"]], [0, "8", [9, "nested"]]]);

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

test("parsed and cast symbols share bindings across reads and heap moves", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv('{ x #u "x" "string key" \\"" "empty" \\"a b" "space" λ "unicode" 42 "number" } enter');
  vm.recv('x \\"" \\"a b" λ 42');
  vm.advance();
  vm.vm.collect();
  vm.recv('"x" >sym eval "" >sym eval #b "a b" >sym eval "λ" >sym eval #i64 42 >sym eval');
  vm.advance();
  const expected = [[1], [9, "empty"], [9, "space"], [9, "unicode"], [9, "number"]];
  assert.deepEqual(vm.snapshot()[6], [11, ...expected, ...expected]);
});

test("a host scope shadows an already resolved name and restores it on leave", async () => {
  const vm = await runtime();
  vm.recv("{ x 'outer word ( x ) } %8 word word");
  vm.advance();
  vm.vm.bindFunctions({ x: () => 42 });
  vm.recv("word %9 word");
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [9, "outer"], [9, "outer"], [48, "42.0"], [9, "outer"]]);
});

test("small and wide scopes restore the right aliases even after the shadow stack is discarded", async () => {
  const wide = Array.from({ length: 64 }, (_, i) => "name" + i + " #u8 " + i).join(" ");
  for (const collect of [false, true]) {
    const vm = await runtime();
    vm.recv("{ x 'A y 'B pair ( x y ) } %8 pair { x 'C 'x 'ignored y x } %8 pair");
    vm.recv("{ " + wide + " x 'D y 'E } %8 pair { y 'F } %8 pair");
    vm.advance();
    if (collect) vm.vm.collect();
    vm.recv("%9 pair %9 pair %9 pair %9 x");
    vm.advance();
    const [, status, , , error, , data] = vm.snapshot();
    assert.equal(status[1], "FAULT");
    assert.equal(error[1], "undefined symbol x");
    assert.deepEqual(data, [11, ...Array.from("ABCCDEDFDECCAB", x => [9, x])]);
  }
});

test("become replaces all three stacks, including the remaining stream", async () => {
  assert.deepEqual(await evaluate("'old [ [ 'first ] [ { x 'second } ] [ x ] ] become 'unused"),
    [[9, "first"], [9, "second"]]);
});

test("a rotated vector becomes a contiguous data stack and survives GC", async () => {
  const vm = await runtime();
  // Build a continuation with the data vector wrapped around its first slot.
  vm.recv("[ ] [ #u8 3 ] #u8 17 %22 %24 [ ] %24 [ #u8 1 %47 #u8 1 %47 %70 #u8 1 %49 %64 ] %24 %12");
  vm.advance(9);
  vm.vm.collect();
  vm.advance();
  assert.deepEqual(vm.snapshot()[6], [11, [19, "5"], [19, "7"]]);
});

test("STORK each and frequencies keep tagged code and symbols as data", async () => {
  assert.deepEqual(await evaluate(`
    [ ] [ key %0 key ] [ rpush ] each
    [ key %0 key ] frequencies [ ] frequencies
    [ #u8 3 ] [ dup + ] map
  `), [
    [11, [8, "key"], [0, "6", [19, "0"]], [8, "key"]],
    [12, [8, "key"], [16, "2"], [0, "6", [19, "0"]], [16, "1"]], [12],
    [11, [19, "6"]],
  ]);
});

test("Str and Bin keys compare all bytes across word boundaries", async () => {
  const cases = [];
  for (const prefix of ["", "#b "]) {
    for (let n = 0; n <= 17; ++n) {
      const key = prefix + JSON.stringify("a".repeat(n));
      cases.push(`{ ${key} #t } ${key} get`);
      for (let i = 0; i < n; ++i) {
        const other = prefix + JSON.stringify("a".repeat(i) + "b" + "a".repeat(n - i - 1));
        cases.push(`${key} ${other} = !`);
      }
    }
  }
  assert.deepEqual(await evaluate(cases.join(" ")), cases.map(() => [3, true]));
});

test("frequencies counts repeated keys across map growth", async () => {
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
  const vm = await runtime();
  vm.bootstrap();
  let snapshot;
  bindWords(vm.vm, { inspect: [1, args => { snapshot = args.sap(0); }] });
  vm.recv(literal + " dup >stor stor> dup inspect");
  vm.advance();
  assert.equal(vm.vm.error(), "");
  const [, original, decoded] = vm.snapshot()[6];
  assert.deepEqual(decoded, original);
  assert.deepEqual(JSON.parse(snapshot), original);
  assert.deepEqual(await evaluate(literal + " dup >stor stor> ="), [[3, true]]);
});

test("json> works with and without browser bindings and keeps invalid input intact", async () => {
  for (const page of [null, "enableFetch", "canvas"]) {
    const vm = await runtime();
    vm.bootstrap();
    if (page) vm[page]();
    vm.recv("'[true,null,-1,0.5] json> #i16 -3 json>");
    vm.advance();
    assert.equal(vm.vm.error(), "expected string");
    assert.deepEqual(vm.snapshot()[6], [11, [11, [3, true], [2], [32, "-1"], [48, "0.5"]], [34, "-3"]]);
    assert.deepEqual(vm.scripts, []);
  }
  const bad = await run("'before '1,2 json>");
  assert.equal(bad.error, "trailing JSON data");
  assert.deepEqual(bad.data, [[9, "before"], [9, "1,2"]]);
});

test("SAP stays on the host", async () => {
  assert.equal((await run(">sap")).error, "undefined symbol >sap");
  assert.equal((await run(">sap", { browser: true })).error, "undefined symbol >sap");
});

test("STOR and JSON have distinct escapes for control bytes and punctuation", async () => {
  const stor = String.raw`"\b\t\n\v\f\r\'\ \"\\\41"`;
  assert.deepEqual(await evaluate(stor + " dup >stor stor>"), [
    [9, "\b\t\n\v\f\r' \"\\A"], [9, "\b\t\n\v\f\r' \"\\A"],
  ]);
  const json = String.raw`"\b\t\n\f\r\/\"\\\u0041"`;
  assert.deepEqual(await evaluate(JSON.stringify(json) + " json>"), [[9, "\b\t\n\f\r/\"\\A"]]);
  for (const escape of ["v", "'", " ", "41"]) {
    const source = JSON.stringify('"\\' + escape + '"') + " json>";
    assert.equal((await run(source)).status, "FAULT");
  }
});

test("opcode digits allow trailing separators while quoted symbols bypass STOR syntax", async () => {
  const source = String.raw`[ %_9 %2_5__5_ %+_1 %+255 %0_0__1 \'%1 \"[ word" ]`;
  assert.deepEqual(await evaluate(source), [[11,
    [8, "%_9"], [0, "6", [19, "255"]], [8, "%+_1"], [0, "6", [19, "255"]],
    [0, "6", [19, "1"]], [8, "%1"], [8, "[ word"],
  ]]);
});

test("decimal opcodes use the U8 reader and preserve quoted spellings", async () => {
  for (const token of ["%-1", "%-0", "%256", "%25_6", "%429496729600000000001"]) {
    const vm = await runtime();
    vm.recv(token);
    assert.equal(vm.snapshot()[4][1], "invalid integer", token);
    assert.deepEqual(await evaluate("[ \\'" + token + " ] >stor stor>"), [[11, [8, token]]]);
  }
});

test("split-tag inverts tag and exposes the full U64 without evaluating code", async () => {
  assert.deepEqual(await evaluate(`
    #18446744073709551615 'v split-tag
    #42 #17 'x dup split-tag tag =
    literal %49 tag-number
    #7 #8 'nested untag tag-number
  `), [[9, "v"], [16, "18446744073709551615"], [3, true], [16, "6"], [16, "8"]]);
});

test("cast accepts a runtime kind and backs every STORK conversion", async () => {
  const kinds = ["U8", "U16", "U32", "U64", "I8", "I16", "I32", "I64", "F16", "F32", "F64", "Str", "Sym", "Bin", "Vec"];
  const source = kinds.map(k => `'42 dup ${k}Kind cast swap >${k.toLowerCase()} =`).join(" ");
  assert.deepEqual(await evaluate(source), kinds.map(() => [3, true]));
  assert.deepEqual(await evaluate("#i8 -1 #u16 2 kind cast [ ] VecKind cast"), [[18, "65535"], [11]]);
  // Conversion words resolve both the kind and cast in the current scope.
  assert.deepEqual(await evaluate(`
    { U8Kind #u8 18 } enter #i8 -1 >u8 leave
    { cast ( nip ) } enter #i8 -1 >u8 leave #i8 -1 >u8
  `), [[18, "65535"], [19, "19"], [19, "255"]]);
  for (const [target, error] of [["#u16 19", "kind mismatch"], ["#f", "kind mismatch"],
    ["#u8 20", "invalid cast target"], ["#u8 51", "invalid cast target"], ["#u8 255", "invalid cast target"]]) {
    const vm = await runtime();
    vm.recv("#u8 42 " + target + " %68");
    vm.advance();
    assert.equal(vm.snapshot()[4][1], error, target);
  }
  for (let op = 82; op <= 96; op++) {
    const vm = await runtime();
    vm.recv("#u8 42 %" + op);
    vm.advance();
    assert.equal(vm.snapshot()[4][1], "invalid op %" + op);
  }
});

test("removed primitives are unbound and their STORK definitions still work", async () => {
  for (const op of [1, 10, 13, 26, 27, 28, 36, 37, 38, 40, 41, 50, 51, 58, 69, 73, 76]) {
    const m = await runtime();
    m.recv("#u8 1 #u8 2 %" + op);
    m.advance();
    assert.equal(m.vm.error(), "invalid op %" + op);
  }
  assert.deepEqual(await evaluate(`
    noop #i8 2 #i8 -1 > #f16 nan #f16 0 >=
    { pick ( fault ) roll ( fault ) } enter 'a dup over over2 'b swap rot leave`),
  [[3, true], [3, false], [9, "a"], [9, "a"], [9, "b"], [9, "a"], [9, "a"]]);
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

test("host words preserve integer widths and borrow arguments across GC and growth", async () => {
  const m = await runtime();
  const calls = [];
  const handlers = { record: [9, args => {
    calls.push([...Array.from({ length: 8 }, (_, i) => args.integer(i)), args.string(8)]);
    return { json: JSON.stringify(["literal", "%13"]) };
  }] };
  assert.throws(() => bindWords(m.vm, { record: [256, () => {}] }), TypeError);
  assert.equal(bindWords(m.vm, handlers), true);
  assert.equal(bindWords(m.vm, handlers), false);
  for (const text of ["ascii", "π🐜", "long ".repeat(20_000)]) {
    m.recv(`#i8 -128 #u8 255 #i16 -32768 #u16 65535 #i32 -2147483648 #u32 4294967295
      #i64 -9223372036854775808 #u64 18446744073709551615 "${text}" record`);
    m.vm.collect();
    m.advance();
    assert.deepEqual(calls.pop(), [-128, 255, -32768, 65535, -2147483648, 4294967295,
      -9223372036854775808n, 18446744073709551615n, text]);
    assert.deepEqual(m.snapshot()[6].at(-1), [11, [9, "literal"], [9, "%13"]]);
  }
});

test("host words copy U32 map keys in insertion order without reading values", async () => {
  const m = await runtime();
  const seen = [];
  bindWords(m.vm, { keys: [1, args => { seen.push(args.u32Keys(0)); }] });
  m.recv('{ } keys { #u32 4294967295 #t #u32 0 [ ] #u32 21 "text" } keys');
  m.vm.collect();
  m.advance();
  assert.equal(m.vm.error(), "");
  m.vm.collect();
  assert.deepEqual(seen, [new Uint32Array(), Uint32Array.of(4294967295, 0, 21)]);
  m.recv("{ #u32 1 #t #i32 2 #t } keys");
  m.advance();
  assert.equal(m.vm.error(), "expected U32 map key");
  assert.equal(seen.length, 2);
});

test("one host word can inspect and return different kinds at runtime", async () => {
  const m = await runtime();
  const seen = [];
  bindWords(m.vm, {
    echo: [1, args => {
      const value = args.value(0);
      seen.push([args.kind(0), value]);
      return value;
    }],
    narrow: [0, () => ({ stor: "#i8 -128" })],
    original: [2, args => args.keep(0)],
  });
  m.recv(`#u echo #n echo #f echo #t echo #i16 -3 echo #f16 0.1 echo #f32 -0 echo #f64 inf echo
    #u64 18446744073709551615 echo #i64 -9223372036854775808 echo "%0" echo
    #B '_wA echo #u8 0 %31 narrow #i8 -128 #n original
    %19 sym echo #18446744073709551615 [ foo %13 ] echo`);
  m.advance();
  assert.equal(m.vm.error(), "");
  assert.deepEqual(seen, [
    [1, UNDEF], [2, null], [3, false], [3, true], [34, -3], [50, 0.0999755859375],
    [49, -0], [48, Infinity], [16, 18446744073709551615n], [32, -9223372036854775808n],
    [9, "%0"], [10, Uint8Array.of(255, 0)], [8, { stor: "sym" }],
    [0, { stor: "#18446744073709551615 [ foo %13 ]" }],
  ]);
  assert.deepEqual(m.snapshot()[6], [11, [1], [2], [3, false], [3, true],
    [48, "-3.0"], [48, "0.0999755859375"], [48, "-0.0"], [48, "inf"],
    [16, "18446744073709551615"], [32, "-9223372036854775808"], [9, "%0"],
    [19, "255"], [35, "-128"], [35, "-128"], [8, "sym"],
    [0, "18446744073709551615", [11, [8, "foo"], [0, "6", [19, "13"]]]],
  ]);
});

test("host words can select an original Form after serializing a large operand", async () => {
  const m = await runtime();
  const long = "x".repeat(150_000);
  bindWords(m.vm, {
    choose: [2, args => {
      assert.equal(args.value(0).stor.length, long.length + 5);
      assert.equal(args.kind(1), 12);
      return args.keep(1);
    }],
    large: [0, () => new Uint8Array(100_000).fill(255)],
  });
  m.recv("[ '" + long + " ] { a #f16 -0 } choose large #u32 99999 %31");
  m.advance();
  assert.equal(m.vm.error(), "");
  m.vm.collect();
  assert.deepEqual(m.snapshot()[6], [11, [12, [8, "a"], [50, "-0.0"]], [19, "255"]]);
});

test("host word faults retain the arguments and clear on reset", async () => {
  const m = await runtime();
  for (const [fn, error] of [
    [args => args.integer(0), "expected integer"], [args => args.string(1), "invalid argument index"],
    [args => args.u32Keys(0), "expected map"], [args => args.u32Keys(-1), "invalid argument index"],
    [() => ({}), "invalid host result"], [() => ({ json: "true false" }), "trailing JSON data"],
    [() => ({ stor: "#u #u" }), "expected one form"], [() => ({ stor: "#e #u" }), "expected one form"],
    [() => 1n << 64n, "invalid integer"], [() => -(1n << 63n) - 1n, "invalid integer"],
    [args => args.keep(-1), "invalid argument index"],
  ]) {
    m.vm.init();
    bindWords(m.vm, { read: [1, fn] });
    m.recv("'text read");
    m.advance();
    assert.equal(m.vm.error(), error);
    assert.deepEqual(m.snapshot()[6], [11, [9, "text"]]);
  }
  m.vm.init();
  m.canvas();
  m.event(["click", 1, 2]);
  m.vm.init();
  assert.throws(() => m.frame(), /canvas disabled/);
  m.canvas();
  m.recv("canvas-event #i8 -1 frame");
  assert.equal(JSON.parse(m.frame())[0], "YIELDED");
  assert.deepEqual(m.snapshot()[6], [11, [1]]);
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

test("strict bindings check every F64 and preserve the borrowed stack on faults", async () => {
  const m = await runtime();
  let called = false;
  m.vm.bindFunctions({ add: (x, y) => { called = true; return x + y; } });
  assert.equal(bindWords(m.vm, { add: [2, () => 1] }), false);
  m.recv("#f64 1 #f16 2 add");
  m.advance();
  assert.equal(m.vm.error(), "kind mismatch");
  assert.deepEqual(m.snapshot()[6], [11, [48, "1.0"], [50, "2.0"]]);
  assert.equal(called, false);
  m.deFault();
  m.recv("%48 #f64 3 add");
  m.advance();
  assert.deepEqual(m.snapshot()[6], [11, [48, "4.0"]]);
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
    ["[ ] %129", "unbound op %129"], ["'x %13", "invalid op %13"]]) {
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
  vm.enableFetch();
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
  vm.vm.init();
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

test("Life responds to playback controls and keeps all four corners distinct on a 4096 × 4096 torus", async () => {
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
  assert.equal(frame("width", 4096).height, 512);
  frame("height", 4096);
  frame("scale", 24);
  frame("template", "block");
  frame("click", 98303, 98303);
  vm.vm.collect();
  const board = frame("step");
  assert.deepEqual([board.width, board.height, board.delay], [98304, 98304, -1]);
  assert.equal(Object.fromEntries(board.labels).population, "4");
  const white = board.rects.filter(rect => rect[4] === "#ffffff");
  assert.deepEqual(white.map(([x, y]) => [x, y]).sort(),
    [[0, 0], [0, 98280], [98280, 0], [98280, 98280]]);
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

test("dip restores the saved form as data after the quotation runs", async () => {
  assert.deepEqual(await evaluate(`
    'a literal %0 [ dup ] dip
    literal name [ 'b ] dip
    [ #u8 1 ] [ 'c ] dip
  `), [
    [9, "a"], [9, "a"], [0, "6", [19, "0"]],
    [9, "b"], [8, "name"], [9, "c"], [11, [19, "1"]],
  ]);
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

test("map validates input and quotation and requires a result", async () => {
  for (const [source, message] of [
    ["[ 'x ] 'invalid map", "map needs a vector and a quotation"],
    ["'x [ ] map", "map needs a vector and a quotation"],
    ["{ } [ ] map", "map needs a vector and a quotation"],
    ["[ 'x ] [ drop ] map", "invalid stack index"],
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

test("stack and branch words handle aliases, literal code and shadowing", async () => {
  assert.deepEqual(await evaluate("'a 'b 'c rot over over2 dup"),
    ["b", "c", "a", "c", "c", "c"].map(s => [9, s]));
  assert.deepEqual(await evaluate(`
    #f [ 'unused ] [ 'no ] if #t 'yes 'unused if
    #u8 0 #t literal %49 when #f [ fault ] when { if ( 'custom ) } enter if leave
  `), ["no", "yes", "yes", "custom"].map(s => [9, s]));
});

test("non-boolean tests fault before if or when schedules a branch", async () => {
  for (const code of ["#u8 0 [ 'yes ] [ 'no ] %39", "#u8 1 [ 'yes ] when"]) {
    const vm = await runtime();
    vm.bootstrap();
    vm.recv(`'before ${code} 'after`);
    vm.advance();
    const [, status, , , error, , data, stream] = vm.snapshot();
    assert.equal(status[1], "FAULT");
    assert.equal(error[1], "expected boolean condition (#t or #f)");
    assert.deepEqual(data, [11, [9, "before"]]);
    assert.deepEqual(stream, [11, [9, "after"]]);
  }
});

test("stepping a branch exposes the selected quotation before its expansion", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("#t [ 'yes ] [ 'no ] %39 #f [ 'unused ] when 'end");
  vm.advance(3);
  vm.advance(1);
  assert.deepEqual(vm.snapshot()[7][1], [0, "6", [11, [9, "yes"]]]);
  vm.vm.collect();
  vm.advance(1);
  assert.deepEqual(vm.snapshot()[7][1], [9, "yes"]);
  vm.advance(5);
  assert.deepEqual(vm.snapshot()[7], [11, [11], [8, "if"], [9, "end"]]);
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

test("a quotation can fill, shrink and refill the data stack across several growths", async () => {
  const values = Array.from({ length: 259 }, (_, i) => "#u32 " + i);
  const vm = await runtime();
  vm.recv(`{ copy ( #u8 0 %49 ) push ( ${values.join(" ")} ) } %8
    [ 'start push ${"%48 ".repeat(255)} ${"copy ".repeat(513)} 'end ] %2`);
  vm.advance();
  vm.vm.collect();
  const [, status, , , error, , stack, stream] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  assert.deepEqual(stack, [11, [9, "start"], [17, "0"], [17, "1"], [17, "2"],
    ...Array(514).fill([17, "3"]), [9, "end"]]);
  assert.deepEqual(stream, [11]);
});

test("STORK fits in two pages and repeated booleans, null and undef share storage", async () => {
  const m = await runtime();
  m.bootstrap();
  assert.ok(m.vm.memoryUsage().linear <= 2 * 65536);
  m.vm.init();
  const group = [[48, "1.0"], [3, true], [2], [1]];
  m.recv("[ " + "#f64 1 #t #n #u ".repeat(1024) + "]");
  m.advance();
  m.vm.collect();
  // 4,096 pointers, 1,024 numbers and at most 1 KiB of VM headers.
  assert.ok(m.vm.memoryUsage().heap <= 4096 * 4 + 1024 * 16 + 1024);
  const data = m.snapshot()[6];
  assert.deepEqual(data, [11, [11, ...Array(1024).fill(group).flat()]]);
});

test("mixed record sizes survive relocation on the stream, in scopes and on the stack", async () => {
  const m = await runtime();
  m.recv(`{ x [ #18446744073709551615 #9 #t #n #u #f %37 { x #u32 5 } #i16 -32768 #f16 5.75 ] }
    %8 #u64 123 %8 x %9 x %9`);
  for (let i = 0; i < 32; i++) {
    m.vm.collect();
    m.advance(1);
    if (m.vm.status() === HALT) break;
  }
  m.vm.collect();
  const value = [11, [0, "18446744073709551615", [0, "9", [3, true]]], [2], [1], [3, false],
    [0, "6", [19, "37"]], [12, [8, "x"], [17, "5"]], [34, "-32768"], [50, "5.75"]];
  assert.deepEqual(JSON.parse(m.vm.result(0)), [[9, "HALT"], [1], [11, value, value]]);
});

test("compact numeric literals preserve escapes, comments and adjacent symbols", async () => {
  const m = await runtime();
  m.recv(String.raw`[ word #u8 +1\32 #i32 #c 'skip -3 #u16 \'42 #f64 .125 %4_9 word ]`);
  m.vm.collect();
  m.advance();
  assert.deepEqual(m.snapshot()[6], [11, [11, [8, "word"], [19, "12"], [33, "-3"],
    [18, "42"], [48, "0.125"], [0, "6", [19, "49"]], [8, "word"]]]);
});

test("F64 arithmetic crosses memory pages and a collection without losing live results", async () => {
  const vm = await runtime();
  vm.bootstrap();
  // Over 4 MiB of transient results. All operations are exact in binary64.
  vm.recv(`#f64 0 #f64 -1 * #f64 0
    [ dup #f64 65536 < ] [ ${"#f64 0.25 + ".repeat(16)} ] while
    #f64 0.5 * #f64 1 -`);
  vm.advance();
  vm.vm.collect();
  const [, status, , , error, , stack] = vm.snapshot();
  assert.equal(status[1], "HALT", error[1]);
  assert.deepEqual(stack, [11, [48, "-0.0"], [48, "32767.0"]]);
});

test("direct quotation execution agrees with stepping at every instruction budget", async () => {
  // Keep the dictionary small so both the normal run and the debugger start
  // with warm bindings. The nested calls must resume the caller in order.
  const source = `{
    dup ( #u8 0 %49 ) swap ( #u8 1 %47 ) add %64 if %39
    increment ( #u8 1 add ) alias increment
    inner ( dup #u8 5 %72 [ increment ] [ #u8 1 %65 ] if 'inner )
    outer ( #u8 2 inner %48 dup add #u8 0 %49 swap alias 'outer )
  } %8`;
  async function ready() {
    const vm = await runtime();
    vm.recv(source);
    vm.advance();
    const start = Number(vm.snapshot()[2][1]);
    vm.recv("outer 'end");
    vm.advance(0);
    return { vm, start };
  }
  const { vm: reference, start } = await ready();
  for (let budget = 0; budget < 100; ++budget) {
    const { vm } = await ready();
    vm.advance(budget);
    // A branch and its expansion each have their own instruction boundary.
    while (Number(reference.snapshot()[2][1]) < start + budget && reference.vm.status() === RUNNING) {
      reference.advance(1);
    }
    assert.deepEqual(vm.snapshot(), reference.snapshot(), "budget " + budget);
    if (vm.vm.status() === HALT) return;
  }
  assert.fail("quotation failed to halt");
});

test("a fault in a nested quotation leaves just its unexecuted suffix before the caller", async () => {
  for (const [body, message] of [
    ["#u8 1 #i8 1 %64", "kind mismatch"],
    ["[ ] #u32 0 %31", "invalid get index"],
    ["[ ] #u32 0 'x %30", "invalid set index"],
    ["#u8 2 %49", "invalid stack index"],
  ]) {
    const vm = await runtime();
    vm.recv(`{ inner ( ${body} 'inner ) outer ( 'start inner 'outer ) } %8 outer 'tail`);
    vm.advance();
    const [, status, , , error, , data, stream] = vm.snapshot();
    assert.equal(status[1], "FAULT");
    assert.equal(error[1], message);
    assert.deepEqual(data, [11, [9, "start"]]);
    assert.deepEqual(stream, [11, [9, "inner"], [9, "outer"], [9, "tail"]]);
    vm.vm.collect();
    vm.deFault();
    vm.advance();
    assert.deepEqual(vm.snapshot()[6], [11, [9, "start"], ...stream.slice(1)]);
  }
});

test("a quotation restores pending instructions before stream access or a rebinding", async () => {
  assert.deepEqual(await evaluate(`
    { x 'original inner ( x literal ) outer ( inner x { x 'shadow } enter x leave x ) } enter
    outer 'tail
  `), [[9, "original"], [8, "x"], [9, "shadow"], [9, "original"], [9, "tail"]]);
});

for (const [op, result] of [[47, "bcda"], [49, "abcda"]]) {
  test(`a cached literal depth keeps %${op} and its operand visible at step boundaries`, async () => {
    const arg = [19, "3"], opcode = [0, "6", [19, String(op)]];
    const stream = [[11, [0, "6", [11, arg, opcode]]], [11, arg, opcode], [11, opcode], [11]];
    for (const steps of [3, 4, 5, 6]) {
      const vm = await runtime();
      vm.recv(`{ fourth ( #u8 3 %${op} ) test ( fourth ) } %8 'a 'b 'c 'd test %11 'a 'b 'c 'd`);
      vm.advance();
      vm.recv("test");
      vm.advance(steps);
      assert.deepEqual(vm.snapshot()[7], stream[steps - 3]);
      vm.advance();
      const [, , count, primitive, , , data] = vm.snapshot();
      assert.deepEqual(count, [16, "23"]);
      assert.deepEqual(primitive, [19, String(op)]);
      assert.deepEqual(data, [11, ...[...result].map(s => [9, s])]);
    }
  });
}

test("roll moves large depths and preserves aliases across collection", async () => {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv("[ ] 'a rpush dup " + "#n ".repeat(512) + "#u16 513 roll 'b rpush");
  vm.advance();
  vm.vm.collect();
  assert.equal(vm.vm.error(), "");
  assert.deepEqual(vm.snapshot()[6], [11, [11, [9, "a"]], ...Array(512).fill([2]), [11, [9, "a"], [9, "b"]]]);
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
    assert.equal(vm.vm.status(), HALT);
    assert.deepEqual(vm.snapshot()[6], [11, [9, "before"]]);
    assert.deepEqual(vm.snapshot()[7], [11, [9, "middle"], [8, "halt"], [9, "after"]]);
    vm.advance();
    assert.equal(vm.vm.status(), HALT);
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
  assert.equal(vm.status(), HALT);
  assert.deepEqual(JSON.parse(vm.runJSON("record", "[2]", 10, true)), [
    [9, "HALT"], [1], [11, [11, [19, "0"], [32, "1"]], [11, [19, "0"], [32, "2"]]],
  ]);
  assert.equal(vm.takeCommands(), "[11]");
});
