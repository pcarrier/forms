import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import wabt from "wabt";

const parts = ["form", "heap", "numeric", "stor", "snapshot", "canvas", "storm"];
const source = parts.map(name => readFileSync(new URL("./" + name + ".wat", import.meta.url), "utf8")).join("\n");

// Pack UTF-8 constants into the first page after the scratch area. Expanding
// just these two shorthands keeps byte counts and offsets out of the sources.
const literals = new Map();
let offset = 1024;
const code = source.replace(/\(@(text|fail) ("(?:[^"\\]|\\.)*")\)/g, (_, op, literal) => {
  const value = JSON.parse(literal);
  if (!literals.has(value)) {
    const bytes = Buffer.from(value);
    literals.set(value, { bytes, offset });
    offset += bytes.length;
  }
  const item = literals.get(value);
  const text = "(call $str (i32.const " + item.offset + ") (i32.const " + item.bytes.length + "))";
  return op === "text" ? text : "(call $fault " + text + ")";
});
if (offset > 65536) throw Error("WAT literals exceed the first page");
const data = [...literals.values()].map(({ bytes, offset }) =>
  '(data (i32.const ' + offset + ') "' + bytes.toString("hex").replace(/../g, "\\$&") + '")'
);
const wat = [
  "(module",
  '(import "host" "postScript" (func $postScript (param i32 i32)))',
  '(import "host" "pow" (func $pow (param f64 f64) (result f64)))',
  '(import "host" "parseFloat" (func $parseFloat (param i32 i32) (result f64)))',
  '(import "host" "formatFloat" (func $formatFloat (param f64 i32 i32) (result i32)))',
  code, ...data, ")",
].join("\n");
const tools = await wabt();
const dir = new URL("../wasm/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("storm.wat", dir), wat);
try {
  const module = tools.parseWat("wasm/storm.wat", wat);
  module.resolveNames();
  module.validate();
  const { buffer } = module.toBinary({ write_debug_names: process.argv.includes("--debug") });
  writeFileSync(new URL("storm.wasm", dir), buffer);
  console.log("STORM WAT assembled (" + buffer.byteLength + " bytes)");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
