import type { VM } from "../wat/runtime.js";
import { Type, unpack } from "./sap";
import type { Slider } from "./slider";

export type Job = {
  program: string; width?: number; height?: number; time?: number; signals?: number[];
  picture?: { setup: string; library: string; compiler?: string; renderer?: string };
};

// Evaluate the slider header once. All renderers see identical bindings,
// including any references inside branches or nested quotations.
export function prepare(vm: VM, setup: string, program: string) {
  vm.init();
  vm.recv(0, 0, setup + "\n" + program);
  vm.advance(0, 500_000);
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Could not read the shader.");
  const [code, vars, controls] = unpack(stack[1]) as [string, string, Slider[]];
  return { code, vars, controls };
}

// Canvas indices start at the top left. Sample pixel centers with the
// same upward Y axis and square units as the fragment shader.
export const pictureX = (column: number, width: number, height: number) => (2 * column + 1 - width) / height;
export const pictureY = (row: number, height: number) => (height - 2 * row - 1) / height;

// Text and self-reproducing programs still need the dynamic VM.
export function run(vm: VM, { program }: Job) {
  vm.init();
  vm.recv(0, 0, program);
  vm.advance(0, 500_000);
  const [status, error, stack] = JSON.parse(vm.result(0)!);
  if (status[1] !== "HALT") throw Error(error[1] || "Too many instructions.");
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

// One link per draft. Revoke the old URL when switching renderer or shader.
export function shaderDownload(link: HTMLAnchorElement, file?: Blob) {
  if (link.href) URL.revokeObjectURL(link.href);
  link.hidden = !file;
  if (file) {
    link.href = URL.createObjectURL(file);
    link.textContent = "Download shader.wasm · " + file.size + " bytes";
  } else link.removeAttribute("href");
}
