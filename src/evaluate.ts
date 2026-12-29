import type { VM } from "../wat/runtime.js";
import { unpack } from "./sap.ts";

export { unpack };

// Only shipped code runs on the main thread. Send drafts and URL inputs
// to the VM as inert JSON, separate from the word that handles them.
export function createController(vm: VM, stork: string, workspace: string) {
  vm.recv(0, 0, stork + "\n" + workspace);
  return function run<T>(word: string, data: object = {}, drain = false): T {
    // A textarea selection can split a surrogate pair. Replace just the
    // unpaired halves before sending a UTF-8 string to the JSON reader.
    let json = JSON.stringify(data);
    if (/\\ud[89a-f]/i.test(json)) {
      json = JSON.stringify(data, (_, v) => typeof v === "string" ? v.replace(/[\uD800-\uDFFF]/gu, "�") : v);
    }
    const [status, error, stack] = JSON.parse(vm.runJSON(word, json, 500000, drain)!);
    if (status[1] !== "HALT") throw Error(error[1] || "Workspace instruction limit.");
    return (drain ? unpack(stack) : stack[1] && unpack(stack[1])) as T;
  };
}
