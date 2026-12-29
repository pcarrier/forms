import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap";
import { vertex, fragment } from "./shader";

export type Instruction = [number, number];

export function pack(vm: VM, compiler: string, code: string, vars?: string) {
  vm.init();
  vm.recv(0, 0, compiler);
  const [status, , stack] = JSON.parse(vm.runJSON("validated-pack", JSON.stringify({ code, vars }), 500_000)!);
  if (status[1] !== "HALT" || stack.length !== 2) return;
  return unpack(stack[1]) as Instruction[];
}

export function renderer() {
  const canvas = new OffscreenCanvas(640, 480);
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  const uniform = (key: string) => gl.getUniformLocation(program, key);
  const stream = uniform("stream[0]"), count = uniform("count"), size = uniform("size"), clock = uniform("time");
  let previous: Instruction[] | undefined;
  return (ops: Instruction[], width: number, time: number, height = width * 3 / 4) => {
    if (canvas.width < width) canvas.width = width;
    if (canvas.height < height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    if (previous !== ops) {
      gl.uniform2fv(stream, ops.flat());
      gl.uniform1i(count, ops.length);
      previous = ops;
    }
    gl.uniform2f(size, width, height);
    gl.uniform1f(clock, time / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const bytes = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return;
    for (let i = 3; i < bytes.length; i += 4) if (!bytes[i]) return;
    return new Uint8ClampedArray(bytes.buffer);
  };
}
