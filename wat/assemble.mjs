import { readFileSync } from "node:fs";

const parts = ["form", "heap", "numeric", "stor", "snapshot", "storm"];

// Link the shared WAT sources and their pooled string literals. Each entry
// point chooses its own exports before the optimizer removes unused code.
export function assemble(extra = "") {
  const source = parts.map(name => readFileSync(new URL("./" + name + ".wat", import.meta.url), "utf8")).join("\n") + "\n" + extra;

  // Keep one UTF-8 pool above I/O scratch.
  // Shorter literals can point into longer ones.
  const base = 1024;
  const macro = /\(@(text|fail|addr|ref) ("(?:[^"\\]|\\.)*")\)/g;
  const literals = [...new Set(Array.from(source.matchAll(macro), match => JSON.parse(match[2])))];
  const pool = literals.filter(value =>
    !literals.some(other => other !== value && other.includes(value))
  ).join("");
  const bytes = Buffer.from(pool);
  if (base + bytes.length > 6144) throw Error("WAT literals overlap the program buffer");

  const code = source.replace(macro, (_, op, literal) => {
    const value = JSON.parse(literal);
    const offset = base + bytes.indexOf(value);
    if (op === "addr") return "(i32.const " + offset + ")";
    // The text and fault helpers in form.wat unpack a single constant.
    const length = Buffer.byteLength(value);
    if (length > 255) throw Error("WAT literal too long: " + literal);
    const ref = "(i32.const " + (offset * 256 + length) + ")";
    return op === "ref" ? ref : "(call $" + op + "Literal " + ref + ")";
  });
  return [
    "(module",
    '(import "host" "pow" (func $pow (param f64 f64) (result f64)))',
    '(import "host" "word" (func $word (param i32 i32) (result i32)))',
    '(import "host" "parseFloat" (func $parseFloat (param i32 i32 i32) (result f64)))',
    '(import "host" "formatFloat" (func $formatFloat (param f64 i32 i32) (result i32)))',
    code,
    '(data (i32.const ' + base + ') "' + bytes.toString("hex").replace(/../g, "\\$&") + '")',
    ")",
  ].join("\n");
}
