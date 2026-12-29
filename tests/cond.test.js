import { expect, test } from "vitest";
import { runtime } from "../wat/harness.mjs";

async function evaluate(source) {
  const vm = await runtime();
  vm.bootstrap();
  vm.recv(source);
  vm.advance(5000);
  const [, status, , , error, , stack, stream] = vm.snapshot();
  expect(status[1], error[1]).toBe("HALT");
  expect(stream).toEqual([11]);
  return stack;
}

test.each([
  "test [ 'yes ] [ 'no ] if",
  "test [ 'yes ] when",
  "[ [ test ] [ 'yes ] [ 'no ] ] cond",
  "[ test ] [ 'yes ] while",
  "[ test ] do-while",
])("%s rejects non-boolean conditions", async program => {
  const vm = await runtime();
  for (const value of [
    "#u8 0", "#u8 1", "#u8 2", "#u16 257", "#i64 -1", "#f64 0.25", "#f32 -0", "#f64 nan",
    "#n", "#u", "'0", "'1", '""', "#b 'a", "[ ]", "{ }", "literal unbound", "literal %7", "#0 #f",
  ]) {
    vm.vm.init();
    vm.bootstrap();
    vm.recv(program.replace("test", value));
    vm.advance(500);
    const [, status, , , error] = vm.snapshot();
    expect(status[1], value).toBe("FAULT");
    expect(error[1], value).toBe("expected boolean condition (#t or #f)");
  }
});

test("cond runs tests in order and stops at the first true result", async () => {
  expect(await evaluate(`
    #i32 0 [
      [ #i32 1 + #f ] [ "wrong branch" fault ]
      [ dup #i32 1 = ] [ "chosen" ]
      [ "late test" fault ] [ "late branch" fault ]
      [ "unexpected fallback" fault ]
    ] cond "after"
  `)).toEqual([11, [33, "1"], [9, "chosen"], [9, "after"]]);
});

test("cond runs an unpaired fallback or does nothing without one", async () => {
  expect(await evaluate(`
    "before" [ ] cond
    [ [ #f ] [ "wrong branch" fault ] ] cond
    [ [ "only" ] ] cond
    [ [ #f ] [ "wrong branch" fault ] [ "fallback" ] ] cond
  `)).toEqual([11, [9, "before"], [9, "only"], [9, "fallback"]]);
});

test("nested cond tests and bodies see the caller's stack and contexts", async () => {
  expect(await evaluate(`
    { value #i32 7 } enter
    #i32 2 value [
      [ dup #i32 8 = ] [ "wrong branch" fault ]
      [ over #i32 2 = ] [
        [ [ dup value = ] [ + <contexts size ] ] cond
      ]
    ] cond <contexts size leave <contexts size
  `)).toEqual([11, [33, "9"], [33, "2"], [33, "2"], [33, "1"]]);
});
