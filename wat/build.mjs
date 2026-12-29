import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const parts = ["form", "heap", "numeric", "stor", "snapshot", "canvas", "storm"];
const source = parts.map(name => readFileSync(new URL("./" + name + ".wat", import.meta.url), "utf8")).join("\n");

// Keep one UTF-8 pool above I/O scratch and the symbol epochs.
// Shorter literals can point into longer ones.
const base = 1024;
const macro = /\(@(text|fail|addr|ref) ("(?:[^"\\]|\\.)*")\)/g;
const literals = [...new Set(Array.from(source.matchAll(macro), match => JSON.parse(match[2])))];
const pool = literals.filter(value =>
  !literals.some(other => other !== value && other.includes(value))
).join("");
const bytes = Buffer.from(pool);
if (base + bytes.length > 4096) throw Error("WAT literals overlap the host arguments");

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
const wat = [
  "(module",
  '(import "host" "postScript" (func $postScript (param i32 i32)))',
  '(import "host" "pow" (func $pow (param f64 f64) (result f64)))',
  '(import "host" "invoke" (func $invoke (param i32) (result i32)))',
  '(import "host" "parseFloat" (func $parseFloat (param i32 i32) (result f64)))',
  '(import "host" "formatFloat" (func $formatFloat (param f64 i32 i32) (result i32)))',
  code,
  '(data (i32.const ' + base + ') "' + bytes.toString("hex").replace(/../g, "\\$&") + '")',
  ")",
].join("\n");

const dir = new URL("../wasm/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("storm.wat", dir), wat);
const optimizer = fileURLToPath(import.meta.resolve("binaryen/bin/wasm-opt"));
execFileSync(process.execPath, [
  optimizer, "storm.wat", "--quiet", "-o", "storm.wasm",
  "--enable-bulk-memory", "--enable-multivalue", "--enable-sign-ext", "--enable-nontrapping-float-to-int",
  // Limit inlining of larger helpers and reuse locals to keep the optimized VM compact.
  ...(process.argv.includes("--debug") ? ["-g"] :
    ["-O3", "--flexible-inline-max-function-size=10", "--coalesce-locals-learning"]),
], { cwd: dir, stdio: "inherit" });
console.log("STORM WAT assembled (" + statSync(new URL("storm.wasm", dir)).size + " bytes)");
