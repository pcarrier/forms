import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assemble } from "./assemble.mjs";

const wat = assemble();
const dir = new URL("../wasm/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("storm.wat", dir), wat);
const optimizer = fileURLToPath(import.meta.resolve("binaryen/bin/wasm-opt"));
execFileSync(process.execPath, [
  optimizer, "storm.wat", "--quiet", "-o", "storm.wasm",
  "--enable-bulk-memory", "--enable-multivalue", "--enable-sign-ext", "--enable-nontrapping-float-to-int",
  // Limit inlining of larger helpers and reuse locals to keep the optimized VM compact.
  ...(process.argv.includes("--debug") ? ["-g"] :
    ["-O3", "--flexible-inline-max-function-size=6", "--coalesce-locals-learning"]),
], { cwd: dir, stdio: "inherit" });
console.log("STORM WAT assembled (" + statSync(new URL("storm.wasm", dir)).size + " bytes)");
