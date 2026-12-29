import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { run as interpret } from "../wat/harness.mjs";
import { createCompiler, instantiate } from "./index.mjs";

const compile = createCompiler(readFileSync(new URL("../wasm/compiler.wasm", import.meta.url)));
const kinds = ["u8", "i8", "u16", "i16", "u32", "i32", "u64", "i64"];
const width = kind => Number(kind.slice(1));
const value = (kind, n) => width(kind) === 64 ? BigInt(n) : Number(n);
function range(kind) {
  const size = 1n << BigInt(width(kind));
  const min = kind[0] === "i" ? -size / 2n : 0n;
  return [min, min + size - 1n];
}

function build(source, signature = {}) {
  const { bytes, resultKind } = compile(source, signature);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  const module = instantiate(bytes, signature, resultKind);
  return (inputs = {}) => {
    const { run, read } = module.prepare(inputs);
    return [resultKind, read(run())];
  };
}

// Compile a parameterized operation once and compare every result, including
// its Form kind, to the same sequence of literal computations in STORM.
async function compare(kind, op, cases, other = kind) {
  const unary = op === "!";
  const execute = unary ? build("x !", { x: kind }) : build("x y " + op, { x: kind, y: other });
  const programs = cases.map(([x, y]) => unary ? `#${kind} ${x} !` : `#${kind} ${x} #${other} ${y} ${op}`);
  const { data, status, error } = await interpret(programs.join("\n"));
  assert.equal(status, "HALT", error);
  const count = op === "/%" ? 2 : 1;
  assert.equal(data.length, cases.length * count);
  cases.forEach(([x, y], i) => {
    const inputs = { x: value(kind, x) };
    if (!unary) inputs.y = value(other, y);
    if (count === 2) {
      const [[qKind, q], [rKind, r]] = data.slice(i * 2, i * 2 + 2);
      assert.deepEqual(execute(inputs), [[qKind, rKind], [value(kind, q), value(kind, r)]], programs[i]);
    } else {
      const [tag, result] = data[i];
      assert.deepEqual(execute(inputs), [tag, value(kind, result)], programs[i]);
    }
  });
}

test("integer division and remainder preserve signs, both /% outputs and MIN / -1 wrapping", async () => {
  for (const kind of kinds) {
    const [min, max] = range(kind);
    const cases = [[max, 3], [min, 3], [min, 1], [1, max], [max, max]];
    if (min < 0n) cases.push([min, -1], [max, -3], [-7, -3], [min, min]);
    for (const op of ["/", "%", "/%", "/% drop", "/% nip", "/% +"]) {
      await compare(kind, op, cases);
      assert.throws(() => build(`#${kind} 1 #${kind} 0 ${op}`)(), WebAssembly.RuntimeError);
    }
  }
});

test("bitwise operators preserve every integer width and the boolean truth tables", async () => {
  for (const kind of kinds) {
    const [min, max] = range(kind);
    const cases = [[0, max], [max, 1], [min, max], [min + 1n, 42]];
    for (const op of ["!", "&", "|"]) await compare(kind, op, cases);
  }
  for (const a of ["#t", "#f"]) {
    for (const op of ["!", "#t &", "#f &", "#t |", "#f |"]) {
      const source = a + " " + op;
      assert.deepEqual(build(source)(), (await interpret(source)).data[0], source);
    }
  }
});

test("shifts mask mixed-width counts to the value width and sign-extend signed right shifts", async () => {
  for (const kind of kinds) {
    const [min, max] = range(kind);
    const bits = width(kind);
    for (const count of kinds) {
      const [lo, hi] = range(count);
      const cases = [[min, 1], [max, 1], [1, bits - 1], [max, bits], [min, bits + 1],
        [max, hi], [min + 1n, lo], [max, 0]];
      if (lo < 0n) cases.push([1, -1], [min, -2]);
      for (const op of ["<<", ">>"]) await compare(kind, op, cases, count);
    }
  }
});

test("integer powers wrap, preserve input locals and trap on negative exponents", async () => {
  for (const kind of kinds) {
    const [min, max] = range(kind);
    await compare(kind, "^", [[0, 0], [0, max], [min, 1], [max, 2], [3, max], [min + 3n, 7]]);
    const execute = build("x dup dup ^ +", { x: kind });
    assert.equal(execute({ x: value(kind, 3) })[1], value(kind, 30));
    if (min < 0n) assert.throws(() => build(`#${kind} 2 #${kind} -1 ^`)(), WebAssembly.RuntimeError);
  }
});

test("typed integer operations reject incompatible operands", () => {
  for (const source of [
    "#i8 -1 #u8 1 /", "#u16 42 #u32 1 &", "#t #u32 1 |", "#f64 1 !", "#t #u8 1 <<",
    "#i32 1 #f >>", "#f32 1 #f32 2 /% drop", "#u8 1 #i8 2 ^",
  ]) assert.throws(() => compile(source), /kind|int/, source);
});
