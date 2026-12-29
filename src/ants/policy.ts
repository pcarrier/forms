import type { VM } from "../../wat/runtime.js";
import { Type, type Sap } from "../sap";

export const MAX_SOURCE = 4096;
export const sensors = ["carrying?", "smell-food?", "trail?", "blocked?", "curious?"];
export const actions = [
  "homeward", "leave-trail", "toward-food", "follow-trail", "wander", "left", "right", "forward",
];
const vocabulary = actions.map(word => `${word} "${word}"`).join(" ");

// Start the debugger and the compiler at the same instruction. Every decision
// gets fresh stacks, even after a fault or a partially stepped program.
export function prepare(vm: VM, stork: string, source: string, mask: number) {
  if (new TextEncoder().encode(source).length > MAX_SOURCE) throw Error("Use up to 4 KiB of Form code.");
  if (source.includes("\0")) throw Error("Remove the null character from the program.");
  const inputs = sensors.map((word, i) => word + (mask & (1 << i) ? " #t" : " #f")).join(" ");
  vm.deFault(0);
  vm.recv(0, 1, "[ [ ] [ ] [ ] ] %12");
  vm.advance(0, 2);
  vm.recv(0, 0, `${stork}\n{ ${vocabulary} } %8 { ${inputs} } %8`);
  vm.advance(0, -1);
  vm.deFault(0); // Mark the VM running again after the bootstrap halted.
  vm.recv(0, 0, source);
}

// Sensors are the only inputs. Evaluate every possible combination before
// applying an edit, so even a rarely taken branch must work for the colony.
export function compile(vm: VM, stork: string, source: string): string[][] {
  return Array.from({ length: 1 << sensors.length }, (_, mask) => {
    prepare(vm, stork, source, mask);
    vm.advance(0, 4096);
    const [, status, , , error, , stack] = JSON.parse(vm.displayVM(0)!);
    if (status[1] !== "HALT") throw Error(error[1] || "Use at most 4096 instructions per decision.");
    if (stack.length - 1 > 16) throw Error("Leave at most 16 actions on the stack.");
    return stack.slice(1).map((value: Sap) => {
      if (value[0] !== Type.Str || !actions.includes(value[1])) {
        throw Error("Leave only ant actions on the stack.");
      }
      return value[1];
    });
  });
}
