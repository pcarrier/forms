import { floatText } from "../wat/runtime.js";
import { getCompiler, instantiate } from "./compiler";
import { Type } from "./sap";
import type { Reply } from "./toy-compiler";

function reply(data: Reply) {
  self.postMessage(data);
}

function format(kind: number, value: boolean | number | bigint | number[] | Record<string, number>) {
  if (typeof value === "boolean") return value ? "#t" : "#f";
  if (Array.isArray(value)) return "[ " + value.map(n => "#f64 " + floatText(n, 64)).join(" ") + " ]";
  if (typeof value === "object") {
    const entries = Object.entries(value).map(([k, v]) => JSON.stringify(k) + " #u32 " + v);
    return "{ " + entries.join(" ") + " }";
  }
  const text = typeof value === "number" && (kind === Type.F32 || kind === Type.F64)
    ? floatText(value, kind === Type.F32 ? 32 : 64) : String(value);
  return `#${Type[kind].toLowerCase()} ${text}`;
}

onmessage = async ({ data }: MessageEvent<string>) => {
  let phase = "Compilation";
  try {
    const compile = await getCompiler();
    const { bytes, resultKind } = compile(data);
    const program = instantiate(bytes, {}, resultKind);
    // Let the user save the binary even if running it traps or never returns.
    reply({ file: new Blob([bytes], { type: "application/wasm" }) });
    phase = "Execution";
    const { run, read } = program.prepare({}, { capacity: 65536 });
    reply({ text: format(resultKind, read(run())) });
  } catch (error) {
    reply({ error: true, text: `${phase} failed · ${error instanceof Error ? error.message : String(error)}` });
  }
};
