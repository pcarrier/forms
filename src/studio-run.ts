import type { VM } from "../wat/runtime.js";
import { Type, unpack } from "./sap";
import type { Slider } from "./slider";
import { signalNames, spectrumSize } from "./picture/signals";

export type Job = {
  program: string; width?: number; height?: number; time?: number; signals?: number[];
  picture?: { setup: string; library: string; compiler?: string; renderer?: string };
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

// The Form program drives the loop. Concert adds read-only audio inputs
// after the usual coordinates, math functions and pixel sink.
export function run(vm: VM, { program, width = 0, height = width * 3 / 4, time = 0, signals }: Job,
  progress?: (pixels: number) => void) {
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
    ...(signals && {
      ...Object.fromEntries(signalNames.map((name, j) => [name, () => signals[j]])),
      spectrum(x: number) {
        const bin = Math.max(0, Math.min(spectrumSize - 1, Math.floor(x * spectrumSize)));
        return signals[signalNames.length + bin] ?? 0;
      },
      "screen-x": () => (i % width + 0.5) / width,
    }),
  });
  vm.recv(0, 0, program);
  // A native frame can exceed the signed 32-bit limit of one advance.
  // Renew the worker timeout only while the shader is producing pixels.
  let budget = 500_000 + width * height * 512;
  while (budget > 0) {
    const steps = Math.min(budget, 64_000_000), before = i;
    vm.advance(0, steps);
    if (vm.status() !== 0) break;
    budget -= steps;
    if (i > before && budget > 0) progress?.(i);
  }
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Too many instructions.");
  if (width) {
    if (i !== width * height || stack.length !== 1) throw Error("Leave three #f64 channels per pixel.");
    return pixels;
  }
  if (stack.length !== 2 || stack[1][0] !== Type.Str) throw Error("Leave one string on the stack.");
  return stack[1][1] as string;
}

export type Pixels = ImageBitmap | Uint8ClampedArray<ArrayBuffer>;
export function draw(target: HTMLCanvasElement, pixels: Pixels, width: number) {
  const height = pixels instanceof Uint8ClampedArray ? pixels.length / (4 * width) : pixels.height;
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = target.getContext("2d", { willReadFrequently: false })!;
  if (pixels instanceof Uint8ClampedArray) ctx.putImageData(new ImageData(pixels, width), 0, 0);
  else {
    ctx.drawImage(pixels, 0, 0);
    pixels.close();
  }
}
