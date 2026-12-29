import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { unpack } from "../src/sap";
import { SapView } from "../src/sap-view";
import { runtime } from "../wat/harness.mjs";

async function stack(source) {
  const vm = await runtime();
  vm.recv(source);
  vm.advance();
  const [, status, , , error, , data] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  return data;
}

test("SAP preserves integer bits and keeps safe values as ordinary numbers", async () => {
  const data = await stack(`
    #i8 -128 #u8 255 #i16 -32768 #u16 65535 #i32 -2147483648 #u32 4294967295
    #i64 -9007199254740991 #u64 9007199254740991
    [ #i64 -9007199254740993 #u64 9007199254740993 #i64 -9223372036854775808 #u64 18446744073709551615 ]
  `);
  expect(unpack(data)).toEqual([
    -128, 255, -32768, 65535, -2147483648, 4294967295, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER,
    [-9007199254740993n, 9007199254740993n, -9223372036854775808n, 18446744073709551615n],
  ]);
});

test("SAP decodes short decimal floats at the width that produced them", async () => {
  const data = await stack("#f16 0.1 #f32 0.1 #f64 0.1 #f16 6e-8 #f32 1e-45");
  expect(unpack(data)).toEqual([0.0999755859375, Math.fround(0.1), 0.1, 2 ** -24, 2 ** -149]);
});

test.each(["f16", "f32", "f64"])("SAP preserves %s special values", async kind => {
  const data = await stack(["+inf", "-inf", "nan", "-0", "0"].map(x => "#" + kind + " " + x).join(" "));
  expect(unpack(data)).toEqual([Infinity, -Infinity, NaN, -0, 0]);
});

test("inspector text includes the numeric type and original spelling when copied", async () => {
  const literals = ["#i16 -32768", "#u64 18446744073709551615", "#f16 0.1", "#f32 -0.0", "#f64 inf"];
  const [, ...values] = await stack(literals.join(" "));
  for (const [i, value] of values.entries()) {
    const html = renderToStaticMarkup(createElement(SapView, { value }));
    expect(html.replace(/<[^>]+>/g, "")).toBe(literals[i]);
  }
});
