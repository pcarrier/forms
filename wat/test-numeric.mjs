import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./harness.mjs";

async function run(source) {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(source);
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  return { status: status[1], error: error[1], data: data.slice(1) };
}

function check(name, source, expected) {
  test(name, async () => {
    const { status, error, data } = await run(source);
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

test("narrow literals must fit the signed or unsigned 32-bit parser before wrapping", async () => {
  const { data } = await run("#i8 -2147483648 #i16 2147483647 #u8 4294967295");
  assert.deepEqual(data, [[35, "0"], [34, "-1"], [19, "255"]]);
  for (const source of ["#i8 -2147483649", "#i16 2147483648", "#u8 4294967296"]) {
    assert.equal((await run(source)).status, "FAULT", source);
  }
});

check("shifts mask the count and preserve signedness",
  "#u8 1 #i32 9 <<  #i8 -32 #i32 2 >>  #u8 255 #i32 2 >>",
  [[19, "2"], [35, "-8"], [19, "63"]]);

check("casts extend signed integers, wrap unsigned values and truncate floats",
  "#i8 -1 >u64  #u64 18446744073709551615 >i64  #f32 -1.5 >i8",
  [[16, "18446744073709551615"], [32, "-1"], [35, "-1"]]);

check("binary32 formatting breaks ties to even and checks both sides of powers of two",
  "#f16 2278752.25  #f32 0.000244140625  #f32 1.262177448353619e-29",
  [[50, "2278752.2"], [49, "0.00024414062"], [49, "1.2621775e-29"]]);

check("JSON, STOR and SAP preserve signed zero and use the VM exponent thresholds",
  "'[-0.0,1e-7,1e-8] json>  #f64 1e17 >stor  #f32 1e9 >sap",
  [[11, [48, "-0.0"], [48, "0.0000001"], [48, "1e-8"]], [9, "#f64 1e+17"], [9, '[49,"1e+9"]']]);

check("floating division produces infinities and NaN",
  "#f64 1_000.0e-1  #f32 1 #f32 -0 /  #f64 0 #f64 0 /",
  [[48, "100.0"], [49, "-inf"], [48, "nan"]]);

check("scalar and tag serialization preserves full-width numbers across adjacent writes",
  "[ #i64 -9223372036854775808 #18446744073709551615 #f64 -0.0 #f32 16777215 ] dup >sap swap >stor",
  [[9, '[11,[32,"-9223372036854775808"],[0,"18446744073709551615",[48,"-0.0"]],[49,"16777215.0"]]'],
   [9, "[ #i64 -9223372036854775808 #18446744073709551615 #f64 -0.0 #f32 16777215.0 ]"]]);

test("invalid numeric operations fault without trapping WebAssembly", async () => {
  for (const source of ["#i32 1 #i32 0 /", "#u8 1 #i8 2 +", "#f64 0x2", "#f32 1e_1"]) {
    assert.equal((await run(source)).status, "FAULT", source);
  }
});
