import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap";
import { vertex, fragment, wgsl } from "./shader";
import { signalNames } from "./signals";

type Instruction = [number, number];
export type Shader = { ops: Instruction[]; source: string };

export function compile(vm: VM, compiler: string, code: string, vars?: string, webgpu = false, concert = false) {
  vm.init();
  vm.recv(0, 0, compiler);
  const input = JSON.stringify({ code, vars, signals: concert ? signalNames : undefined });
  const [status, , stack] = JSON.parse(vm.runJSON(webgpu ? "compile-wgsl" : "compile-shader", input, 500_000)!);
  if (status[1] !== "HALT" || stack.length !== 2) return;
  const [ops, body] = unpack(stack[1]) as [Instruction[], string];
  return { ops, source: webgpu ? wgsl(body, concert) : fragment(body, concert) };
}

function link(gl: WebGL2RenderingContext, body: string) {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, body]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw Error(message || "Could not link the shader.");
  }
  const uniform = (key: string) => gl.getUniformLocation(program, key);
  return { program, body, stream: uniform("stream[0]"), size: uniform("size"), clock: uniform("time"), music: uniform("music[0]") };
}

export function renderer() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return;
  gl.disable(gl.DITHER);
  let current: ReturnType<typeof link> | undefined;
  let previous: Shader | undefined;
  return async (shader: Shader, width: number, time: number, height: number, signals?: number[]) => {
    if (current?.body !== shader.source) {
      const next = link(gl, shader.source);
      if (current) gl.deleteProgram(current.program);
      current = next;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw Error("Frame too large.");
      gl.viewport(0, 0, width, height);
    }
    gl.useProgram(current.program);
    if (previous !== shader) {
      gl.uniform2fv(current.stream, shader.ops.flat());
      previous = shader;
    }
    gl.uniform2f(current.size, width, height);
    gl.uniform1f(current.clock, time / 1000);
    if (signals) gl.uniform4fv(current.music, signals);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!gl.isContextLost()) return canvas.transferToImageBitmap();
  };
}
