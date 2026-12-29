import type { VM } from "../wat/runtime.js";
import { Type } from "./sap";

export type Job = {
  program: string; width?: number; time?: number;
  gpu?: { code: string; compiler: string };
};

// In picture mode the only host functions read coordinates, do math or
// write to the next pixel of a private buffer. The Form program drives the loop.
export function run(vm: VM, { program, width = 0, time = 0 }: Job) {
  vm.init();
  const height = width * 3 / 4;
  const pixels = new Uint8ClampedArray(width * height * 4);
  let i = 0;
  if (width) vm.bindFunctions({
    x: () => (2 * (i % width) + 1 - width) / width,
    y: () => (2 * Math.floor(i / width) + 1 - height) / width,
    t: () => time / 1000,
    sin: Math.sin, cos: Math.cos, atan2: Math.atan2, sqrt: Math.sqrt,
    abs: Math.abs, floor: Math.floor, log: Math.log,
    rgb(red, green, blue) {
      if (i >= width * height) throw Error("Too many pixels.");
      if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) {
        throw Error("Each channel must be finite.");
      }
      const j = i++ * 4;
      pixels[j] = red * 255;
      pixels[j + 1] = green * 255;
      pixels[j + 2] = blue * 255;
      pixels[j + 3] = 255;
      return i < width * height;
    },
  });
  vm.recv(0, 0, program);
  vm.advance(0, 500_000 + width * height * 256);
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Too many instructions.");
  if (width) {
    if (i !== width * height || stack.length !== 1) throw Error("Leave three #f64 channels per pixel.");
    return pixels;
  }
  if (stack.length !== 2 || stack[1][0] !== Type.Str) throw Error("Leave one string on the stack.");
  return stack[1][1] as string;
}
