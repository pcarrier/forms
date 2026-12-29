import { HALT, type VM } from "../../wat/runtime.js";
import type { Compiler } from "../compiler";

// Compile only the shipped Form helper. Each sketch still runs in STORM.
export function penPrelude(compile: Compiler, stork: string, series: string) {
  const { bytes } = compile(series + "\ndegrees ~series~ leave", { degrees: "f64" });
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  const run = exports.run as (out: number, capacity: number, degrees: number) => number;
  const words = { "~series~": (degrees: number) => run(0, 0, degrees) };
  // The compiler resolved the operators in STORK. For debugger replay,
  // wrap the quotation in <contexts rpop enter … leave so sketch-local
  // definitions (even of those three words) cannot change its arithmetic.
  const replay = series + `
    <contexts #u8 0 get '~series~ >sym
    over over get immediate>
    [ %35 %25 %8 drop ] swap + [ leave ] + >immediate
    set leave enter`;
  return (vm: VM, compiled: boolean) => {
    vm.recv(0, 0, stork);
    if (compiled) {
      // Install the binding above STORK, just like the original definition.
      vm.advance(0, -1);
      if (vm.status() !== HALT) throw Error(vm.error() || "Could not load STORK.");
      if (!vm.bindFunctions(words)) throw Error("Could not bind the pen's sine series.");
    } else {
      vm.recv(0, 0, replay);
    }
  };
}
