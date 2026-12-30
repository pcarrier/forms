import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { createCompiler } from "../compiler/index.mjs";
import { prismProgram } from "../src/prism/build.mjs";
import { run as interpret } from "../wat/harness.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const { source, signature } = prismProgram("viewport");
const viewport = compile.callable(source, signature);

test.each([
  [390, 1, 390],
  [1001, 1, 1001],
  [1920, 2, 960],
  [1001, 2, 500],
  [1, 2, 0],
  [0, 1, 0],
])("Prism draws a %d-pixel canvas for %d players", async (width, players, split) => {
  const geometry = viewport({ width, players });
  expect(geometry).toEqual([8 * 5 * 3, 2 + 10 * 20 + 4 * (2 + 5 + 1) + 4, split]);
  const inputs = `{ width #u32 ${width} players #u32 ${players} } enter`;
  const { status, error, data } = await interpret(inputs + "\n" + source + " leave");
  expect(status, error).toBe("HALT");
  expect(data.map(([, value]) => Number(value))).toEqual(geometry);
});
