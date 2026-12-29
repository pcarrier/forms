// Original STORM rasterizer, retained only for differential testing.
import { pictureX, pictureY } from "../src/studio-run";
import { signalNames, spectrumSize } from "../src/picture/signals";

export function reference(vm, prelude, code, vars, width, height, time, signals) {
  const program = [prelude, '{   raster ( [ shade rgb <data size #i32 1 = !     [ "Leave three #f64 channels per pixel." fault ] when ] do-while ) } enter', vars, "enter def shade (", code, ") raster"].join("\n");
  vm.init();
  const pixels = new Uint8ClampedArray(width * height * 4);
  let i = 0;
  vm.bindFunctions({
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
      spectrum(x) {
        const bin = Math.max(0, Math.min(spectrumSize - 1, Math.floor(x * spectrumSize)));
        return signals[signalNames.length + bin] ?? 0;
      },
      "screen-x": () => (i % width + 0.5) / width,
    }),
  });
  vm.recv(0, 0, program);
  vm.advance(0, 500_000 + width * height * 512);
  const [status, error, stack] = JSON.parse(vm.result(0));
  if (status[1] !== "HALT" || i !== width * height || stack.length !== 1) throw Error(error[1] || "Reference failed");
  return pixels;
}
