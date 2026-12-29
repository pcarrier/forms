import { readFileSync } from "node:fs";
import { createCompiler } from "../compiler/index.mjs";
import { compileRaster } from "../src/picture/wasm";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const library = readFileSync("src/picture/library.stor", "utf8");

export function raster({ code, vars }, concert = false) {
  return compileRaster(compile, library, code, vars, concert);
}
