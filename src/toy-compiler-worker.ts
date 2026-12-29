import { withBrowser } from "../wat/browser.js";
import createVM, { floatText } from "../wat/runtime.js";
import { compileProgram, instantiate } from "./compiler";
import { fetchForm } from "./fetch";
import { Type } from "./sap";
import type { Reply } from "./toy-compiler";

function reply(data: Reply) {
  self.postMessage(data);
}

async function runWithStorm(bytes: Uint8Array<ArrayBuffer>) {
  const vm = withBrowser(await createVM(bytes));
  vm.enableFetch();
  const initial = vm.runCompiled();
  // The host inserts the literal reply ahead of the suspended program.
  // Resume the same instance so the program can issue further requests.
  const first = vm.pendingFetch();
  for (let request = first; request; request = vm.advance(0, -1)) {
    vm.recv(0, 1, await fetchForm(request));
  }
  const [status, error, stack] = JSON.parse(first ? vm.result(0)! : initial);
  if (status[1] !== "HALT") throw Error(error[1] || status[1]);
  // SAP vectors start with the kind. Unwrap only a single result so a
  // program returning one vector stays distinct from a stack of values.
  if (stack.length === 1) return { text: "Empty stack" };
  const text = vm.compiledStack();
  if (stack.length !== 2) return { text: "Stack " + text };
  // Keep the STOR spelling, but display multiline strings with their
  // original spacing so text drawings survive escaping and wrapping.
  const [, [kind, value]] = stack;
  const multiline = kind === Type.Str && value.includes("\n") ? value : undefined;
  return { text: text.slice(2, -2), multiline };
}

function runTyped(bytes: Uint8Array<ArrayBuffer>, kind: number | number[]) {
  const program = instantiate(bytes, {}, kind);
  const { run, read } = program.prepare({}, { capacity: 65536 });
  const raw = run();
  const value = read(raw);
  if (Array.isArray(kind)) {
    if (!kind.length) return "Empty stack";
    if (!Array.isArray(raw) || !Array.isArray(value)) throw Error("Invalid Wasm result stack");
    return "Stack [ " + kind.map((k, i) => format(k, raw[i], value[i], program.exports)).join(" ") + " ]";
  }
  return format(kind, raw as number | bigint, value as Result, program.exports);
}

type Scalar = number | bigint | boolean;
type Result = Scalar | Scalar[] | Record<string, number>;

function format(kind: number, raw: number | bigint, value: Result, exports: WebAssembly.Exports): string {
  if (typeof value === "boolean") return value ? "#t" : "#f";
  if (Array.isArray(value)) {
    const view = new DataView((exports.memory as WebAssembly.Memory).buffer);
    const element = view.getUint32((Number(raw) >>> 0) + 4, true) || Type.F64;
    return value.length ? "[ " + value.map(n => format(element, raw, n, exports)).join(" ") + " ]" : "[ ]";
  }
  if (typeof value === "object") {
    // JS object keys lose both the U32 tag and insertion order. Recover
    // numeric keys from the packed pairs when the header marks them.
    const map = new DataView((exports.memory as WebAssembly.Memory).buffer, Number(raw) >>> 0);
    const header = map.getUint32(0, true);
    const keys = header >>> 31
      ? Array.from({ length: header & 0x7fffffff }, (_, i) => map.getUint32(4 + i * 8, true))
      : Object.keys(value);
    const entries = keys.map(k => (typeof k === "number" ? "#u32 " + k : JSON.stringify(k)) + " #u32 " + value[k]);
    return entries.length ? "{ " + entries.join(" ") + " }" : "{ }";
  }
  const text = typeof value === "number" && kind >= Type.F64 && kind <= Type.F16
    ? floatText(value, kind === Type.F16 ? 16 : kind === Type.F32 ? 32 : 64) : String(value);
  return `#${Type[kind].toLowerCase()} ${text}`;
}

onmessage = async ({ data }: MessageEvent<string>) => {
  let phase = "Compilation";
  try {
    const { bytes, resultKind, nativeRegions } = await compileProgram(data);
    const includesStorm = resultKind === 0;
    // Let the user save the binary even if running it traps or never returns.
    reply({ file: new Blob([bytes], { type: "application/wasm" }), includesStorm, nativeRegions });
    phase = "Execution";
    reply(includesStorm ? await runWithStorm(bytes) : { text: runTyped(bytes, resultKind) });
  } catch (error) {
    reply({ error: true, text: `${phase} failed · ${error instanceof Error ? error.message : String(error)}` });
  }
};
