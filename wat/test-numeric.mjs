import assert from "node:assert/strict";
import test from "node:test";
import { run, runtime } from "./harness.mjs";

function check(name, source, expected, options) {
  test(name, async () => {
    const { status, error, data } = await run(source, options);
    assert.equal(status, "HALT", error);
    assert.deepEqual(data, expected);
  });
}

check("64-bit powers and division retain every integer bit", `
  #u64 2 #u64 63 ^
  #u64 18446744073709551615 #u64 2 /%
`, [[16, "9223372036854775808"], [16, "9223372036854775807"], [16, "1"]]);

check("signed divmod truncates toward zero and wraps minimum / -1", `
  #i32 -17 #i32 5 /%
  #i64 -9223372036854775808 #i64 -1 /%
`, [[33, "-3"], [33, "-2"], [32, "-9223372036854775808"], [32, "0"]]);

check("narrow arithmetic wraps at the operand width",
  "#i8 127 #i8 1 +  #u16 2 #u16 3 -  #i16 256 #i16 256 *",
  [[35, "-128"], [18, "65535"], [34, "0"]]);

check("binary concatenation returns a string and preserves the original bytes",
  "#b 'left dup #b 'right +", [[10, "left"], [9, "leftright"]]);

const integers = [
  ["u8", 19, 0n, 255n],
  ["i8", 35, -128n, 127n],
  ["u16", 18, 0n, 65535n],
  ["i16", 34, -32768n, 32767n],
  ["u32", 17, 0n, 4294967295n],
  ["i32", 33, -2147483648n, 2147483647n],
  ["u64", 16, 0n, 18446744073709551615n],
  ["i64", 32, -9223372036854775808n, 9223372036854775807n],
];

test("division, divmod and STORK remainder agree at every integer width", async () => {
  for (const [type, kind, low, high] of integers) {
    const cases = [[high, 3n], [1n, high], [high, high]];
    if (low < 0n) cases.push([low, -1n], [low, 3n], [high, -3n], [-17n, -5n]);
    for (const [a, b] of cases) {
      const pair = `#${type} ${a} #${type} ${b}`;
      const q = [kind, String(a / b > high ? low : a / b)], r = [kind, String(a % b)];
      const result = await run(`${pair} / ${pair} /% ${pair} %`);
      assert.equal(result.status, "HALT", pair);
      assert.deepEqual(result.data, [q, q, r, r], pair);
    }
    for (const op of ["/", "/%", "%"]) {
      const result = await run(`#${type} 1 #${type} 0 ${op}`);
      assert.equal(result.error, "division by zero");
      assert.deepEqual(result.data, []);
    }
  }
});

test("integer literals and decimal strings must fit the requested width", async () => {
  for (const [type, kind, low, high] of integers) {
    const min = [kind, String(low)], max = [kind, String(high)];
    for (const source of [`#${type} ${low} #${type} +${high}`, `'${low} >${type} '+${high} >${type}`]) {
      assert.deepEqual((await run(source)).data, [min, max], source);
    }
    for (const n of [low - 1n, high + 1n]) {
      for (const source of [`#${type} ${n}`, `'${n} >${type}`]) {
        assert.equal((await run(source)).error, "invalid integer", source);
      }
    }
  }
});

test("floating casts saturate at the target bounds and turn NaN into zero", async () => {
  for (const [type, kind, low, high] of integers) {
    for (const float of ["f16", "f32", "f64"]) {
      const source = ["-inf", "-1e30", "nan", "1e30", "+inf"].map(n => `#${float} ${n} >${type}`).join(" ");
      assert.deepEqual((await run(source)).data, [low, low, 0n, high, high].map(n => [kind, String(n)]), source);
    }
  }
});

check("floating casts saturate just beyond each limit while integer narrowing wraps", `
  #f64 -129 >i8 #f64 128 >i8 #f64 256 >u8
  #f32 -32769 >i16 #f32 32768 >i16 #f32 65536 >u16
  #u16 256 >u8 #u64 65535 >i16 #i8 -1 >u16
`, [[35, "-128"], [35, "127"], [19, "255"], [34, "-32768"], [34, "32767"], [18, "65535"],
    [19, "0"], [34, "-1"], [18, "65535"]]);

const indexed = [
  ["'a 'b @ pick", "invalid stack index"],
  ["'a 'b @ roll", "invalid stack index"],
  ["[ 'a 'b ] @ get", "invalid get index"],
  ["'ab @ get", "invalid get index"],
  ["#b 'ab @ get", "invalid get index"],
  ["[ 'a 'b ] @ 'x set", "invalid set index"],
  ["@ read 'a 'b", "invalid read index"],
  ["@ discard-stream 'a 'b", "invalid discard count"],
];

test("indices and stream counts never wrap to a valid position", async () => {
  for (const index of ["#i8 -1", "#i16 -32768", "#u64 4294967296", "#i64 -4294967295",
    "#i64 -9223372036854775808", "#u64 18446744069414584321"]) {
    for (const [pattern, error] of indexed) {
      const source = pattern.replace("@", index);
      assert.equal((await run(source)).error, error, source);
    }
    const source = ["[ 'a 'b ]", "'ab", "#b 'ab"].map(c => `${c} ${index} has`).join(" ");
    assert.deepEqual((await run(source)).data, [[3, false], [3, false], [3, false]], source);
  }
});

test("indices, stream counts and shifts require integers", async () => {
  const operations = [...indexed.map(([op]) => op), "[ 'a 'b ] @ has", "#u8 1 @ <<", "#i16 -1 @ >>"];
  for (const operand of ["#f", "#t", "#f16 nan", "#f32 1.5", "#f64 0", "'1"]) {
    for (const op of operations) {
      const source = op.replace("@", operand);
      assert.equal((await run(source)).error, "expected integer", source);
    }
  }
});

test("pick and roll accept every integer width", async () => {
  for (const [type] of integers) {
    const source = `'a 'b 'c #${type} 2 pick #${type} 2 roll`;
    assert.deepEqual((await run(source)).data, ["a", "c", "a", "b"].map(s => [9, s]), source);
  }
});

test("every integer width can address a sequence", async () => {
  for (const [type] of integers) {
    const source = `'ab #${type} 1 get [ 'a 'b ] #${type} 0 get`;
    assert.deepEqual((await run(source)).data, [[19, "98"], [9, "a"]], source);
  }
});

check("negative narrow indices stay out of bounds even when their unsigned bits would fit",
  `"${"x".repeat(65536)}" dup #i8 -1 has swap #i16 -1 has`,
  [[3, false], [3, false]]);

check("map keys and boolean operators keep their own types", `
  { #t 'yes #f16 0.5 'half #u64 4294967296 'high } dup #t get swap
  dup #f16 0.5 get swap #u64 4294967296 get
  #t #f & #t #f | #t !
`, [[9, "yes"], [9, "half"], [9, "high"], [3, false], [3, true], [3, false]]);

check("shifts reduce the full integer count modulo the left operand width",
  "#u8 1 #u64 4294967297 << #i16 -32768 #i8 -1 >> #u64 1 #i16 -1 <<",
  [[19, "2"], [34, "-1"], [16, "9223372036854775808"]]);

check("shifts mask the count and preserve signedness",
  "#u8 1 #i32 9 <<  #i8 -32 #i32 2 >>  #u8 255 #i32 2 >>",
  [[19, "2"], [35, "-8"], [19, "63"]]);

check("casts extend signed integers, wrap unsigned values and truncate floats",
  "#i8 -1 >u64  #u64 18446744073709551615 >i64  #f32 -1.5 >i8",
  [[16, "18446744073709551615"], [32, "-1"], [35, "-1"]]);

check("binary32 formatting breaks ties to even and checks both sides of powers of two",
  "#f32 2278752.25  #f32 0.000244140625  #f32 1.262177448353619e-29",
  [[49, "2278752.2"], [49, "0.00024414062"], [49, "1.2621775e-29"]]);

check("binary32 rounds decimal inputs once, including either side of a tie", `
  #f32 1.000000059604644775390625 >f64 #f32 1.000000178813934326171875 >f64
  #f32 1.00000005960464477539062500001 >f64
  '-1_000_000_178_813_934_326_171_874_999e-27 >f32 >f64
  #f64 1.00000005960464477539062500001 >f32 >f64
`, [[48, "1.0"], [48, "1.000000238418579"], [48, "1.0000001192092896"],
    [48, "-1.0000001192092896"], [48, "1.0"]]);

check("binary32 resolves long decimal inputs at both ends of the finite range", `
  #f32 7.006492321624085354618647916449581e-46 >f64
  #f32 -7.00649232162408535461864791644958e-46 >f64
  #f32 340282356779733661637539395458142568447 >f64
  #f32 340282356779733661637539395458142568448
`, [[48, "1.401298464324817e-45"], [48, "-0.0"], [48, "3.4028234663852886e+38"], [49, "inf"]]);

check("binary32 rounds each operation and converts integers directly", `
  #f32 16777216 #f32 1 + #f32 16777216 -
  #u64 9223372586610589697 >f32 >u64
  #u64 9223372586610589697 >f64 >f32 >u64
`, [[49, "0.0"], [16, "9223373136366403584"], [16, "9223372036854775808"]]);

check("binary16 rounds directly from decimal and F64, with ties to even", `
  #f16 1.00048828125 >f64 #f16 1.00146484375 >f64
  #f16 1.00048828125000000001 >f64 '-1.00146484374999999999 >f16 >f64
  #f64 1.00048828126 >f16 >f64 #f32 1.00048828126 >f16 >f64
  #i16 2049 >f16 #u16 2051 >f16
`, [[48, "1.0"], [48, "1.001953125"], [48, "1.0009765625"], [48, "-1.0009765625"],
    [48, "1.0009765625"], [48, "1.0"], [50, "2048.0"], [50, "2052.0"]]);

check("binary16 handles subnormals, signed underflow and overflow", `
  #f16 2.98023223876953125e-8 #f16 -1e-12
  #f16 2.98023223876953125001e-8 >f64
  #f16 0.0000610053539276123046875 >f64
  #f16 65519.999999999999999 #f16 65520 #i32 -65520 >f16
`, [[50, "0.0"], [50, "-0.0"], [48, "5.960464477539063e-8"], [48, "0.00006103515625"],
    [50, "65504.0"], [50, "inf"], [50, "-inf"]]);

check("binary16 rounds after each operation and compares decoded values", `
  #f16 2048 #f16 1 + #f16 2048 - #f16 1 #f16 3 / >f64
  #f16 65504 #f16 2 * #f16 1 #f16 -0 / #f16 0 #f16 0 /
  #f16 nan dup = #f16 -1 #f16 0 < { #f16 -0 'zero } #f16 0 get
`, [[50, "0.0"], [48, "0.333251953125"], [50, "inf"], [50, "-inf"], [50, "nan"],
    [3, false], [3, true], [9, "zero"]]);

check("binary16 keeps its width and compact round-trip spelling in STOR and SAP", `
  #f16 0.1 size #f16 0.1 dup >stor dup stor> >f64
`, [[19, "2"], [50, "0.1"], [9, "#f16 0.1"], [48, "0.0999755859375"]]);

test("json> and host JSON reject non-JSON numbers, delimiters and whitespace", async () => {
  const { vm } = await runtime();
  for (const json of [
    "", "+1", "01", "-01", "1_2", "1.", ".2", "-.2", "1.e2", "1e", "-1e+", "1e1_2",
    "-inf", "+inf", "-nan", "NaN", "[0,]", "[1, \n ]", '{"k": 1,}', '{"k":[+1]}',
    "[1,,2]", "[false true]", "nullx", "tru", "\f1", "1\v", "[1,\v2]", '{"x"\f:0}',
  ]) {
    const quoted = '"' + json.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    assert.equal((await run(quoted + " json>", { browser: true })).status, "FAULT", json);
    vm.init();
    const [status, , data] = JSON.parse(vm.runJSON("'unreachable", json, 100));
    assert.equal(status[1], "FAULT", json);
    assert.deepEqual(data, [11], json);
  }
});

test("JSON rejects malformed UTF-8 bytes from STOR strings", async () => {
  for (const bytes of ["\\FF", "\\C0\\80", "\\ED\\A0\\80", "\\F0\\9F"]) {
    assert.equal((await run('"\\22' + bytes + '\\22" json>', { browser: true })).error, "invalid JSON string");
  }
});

test("JSON keeps I64 precision and accepts signed exponents, whitespace and Unicode", async () => {
  const json = ' \t[\n-9223372036854775808,9223372036854775807,9223372036854775808,' +
    '-0.5E+2,1e-3,{},[],{"é":true, "🚀" : [false, null, "\\ud83d\\ude80"]}]\r';
  const result = await run(JSON.stringify(json) + " json>", { browser: true });
  assert.equal(result.status, "HALT", result.error);
  assert.deepEqual(result.data, [[11, [32, "-9223372036854775808"], [32, "9223372036854775807"],
    [48, "9.223372036854776e+18"], [48, "-50.0"], [48, "0.001"], [12], [11],
    [12, [9, "é"], [3, true], [9, "🚀"], [11, [3, false], [2], [9, "🚀"]]]]]);
});

check("STOR keeps its own number grammar",
  "#i16 +0_12 #u8 01 #f32 +1. #f64 -.5",
  [[34, "12"], [19, "1"], [49, "1.0"], [48, "-0.5"]]);

check("JSON, STOR and SAP preserve signed zero and use the VM exponent thresholds",
  "'[-0.0,1e-7,1e-8] json>  #f64 1e17 >stor  #f32 1e9",
  [[11, [48, "-0.0"], [48, "0.0000001"], [48, "1e-8"]], [9, "#f64 1e+17"], [49, "1e+9"]], { browser: true });

check("floating zero retains its sign across extreme exponents and casts", `
  #f64 -0e1000 '-0.00e10000 json>
  #f32 -0.0e-1000 >f64 #f64 -1e-500 >f16 >f32
  #f64 1 '-0_0e+1_000 >f64 /
`, [[48, "-0.0"], [48, "-0.0"], [48, "-0.0"], [49, "-0.0"], [48, "-inf"]], { browser: true });

check("map keys and nested comparisons agree on signed zeros at every width", `
  { [ #f16 0 #f32 0 #f64 0 ] 'zero } [ #f16 -0 #f32 -0 #f64 -0 ] get
  [ #f16 -0 #f16 0 #f32 -0 #f32 0 #f64 -0 #f64 0 ] frequencies size
  [ #f16 nan ] dup = [ #f32 nan ] dup = [ #f64 nan ] dup =
`, [[9, "zero"], [33, "3"], [3, false], [3, false], [3, false]]);

check("floating division produces infinities and NaN",
  "#f64 1_000.0e-1  #f32 1 #f32 -0 /  #f64 0 #f64 0 /",
  [[48, "100.0"], [49, "-inf"], [48, "nan"]]);

check("scalar and tag serialization preserves full-width numbers across adjacent writes",
  "[ #i64 -9223372036854775808 #18446744073709551615 #f64 -0.0 #f32 16777215 ] dup >stor",
  [[11, [32, "-9223372036854775808"], [0, "18446744073709551615", [48, "-0.0"]], [49, "16777215.0"]],
   [9, "[ #i64 -9223372036854775808 #18446744073709551615 #f64 -0.0 #f32 16777215.0 ]"]]);

test("invalid numeric operations fault without trapping WebAssembly", async () => {
  for (const source of ["#i32 1 #i32 0 /", "#u8 1 #i8 2 +", "#f64 0x2", "#f32 1e_1"]) {
    assert.equal((await run(source)).status, "FAULT", source);
  }
});
