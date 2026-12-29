import type { VM } from "../wat/runtime.js";
import { Type, unpack } from "./sap";
import type { Slider } from "./slider";

export type Job = {
  program: string; width?: number; height?: number; time?: number;
  picture?: { setup: string; library: string; compiler?: string; webgpu?: boolean };
};

// Evaluate the slider header once. Both renderers see identical bindings,
// including any references inside branches or nested quotations.
export function prepare(vm: VM, setup: string, program: string) {
  vm.init();
  vm.recv(0, 0, setup + "\n" + program);
  vm.advance(0, 500_000);
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Could not read the shader.");
  const [code, vars, controls, source] = unpack(stack[1]) as [string, string, Slider[], string];
  return { code, vars, controls, program: source };
}

// Canvas indices start at the top left. Sample pixel centers with the
// same upward Y axis and square units as the fragment shader.
export const pictureX = (column: number, width: number, height: number) => (2 * column + 1 - width) / height;
export const pictureY = (row: number, height: number) => (height - 2 * row - 1) / height;

// In picture mode the only host functions read coordinates, do math or
// write to the next pixel of a private buffer. The Form program drives the loop.
export function run(vm: VM, { program, width = 0, height = width * 3 / 4, time = 0 }: Job) {
  vm.init();
  const pixels = new Uint8ClampedArray(width * height * 4);
  let i = 0;
  if (width) vm.bindFunctions({
    x: () => pictureX(i % width, width, height),
    y: () => pictureY(Math.floor(i / width), height),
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
  // Count full STORK expansions per pixel, including cached roll and pick pairs.
  vm.advance(0, Math.min(0x7fffffff, 500_000 + width * height * 512));
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Too many instructions.");
  if (width) {
    if (i !== width * height || stack.length !== 1) throw Error("Leave three #f64 channels per pixel.");
    return pixels;
  }
  if (stack.length !== 2 || stack[1][0] !== Type.Str) throw Error("Leave one string on the stack.");
  return stack[1][1] as string;
}
