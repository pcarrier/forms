import type { VM } from "../../wat/runtime.js";
import { unpack } from "../sap";
import { vertex, fragment, faults } from "./shader";

type Instruction = [number, number];
export type Shader = { ops: Instruction[]; source: string };

export function compile(vm: VM, compiler: string, code: string, vars?: string) {
  vm.init();
  vm.recv(0, 0, compiler);
  const [status, , stack] = JSON.parse(vm.runJSON("compile-shader", JSON.stringify({ code, vars }), 500_000)!);
  if (status[1] !== "HALT" || stack.length !== 2) return;
  const [ops, body] = unpack(stack[1]) as [Instruction[], string];
  return { ops, source: fragment(body) };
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
  return { program, body, stream: uniform("stream[0]"), size: uniform("size"), clock: uniform("time") };
}

export function renderer() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return;
  gl.disable(gl.DITHER);
  const check = link(gl, faults);
  const query = gl.createQuery()!;
  const target = gl.createFramebuffer();
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  let current: ReturnType<typeof link> | undefined;
  let previous: Shader | undefined;
  let w = 0, h = 0;
  return async (shader: Shader, width: number, time: number, height: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    if (w !== width || h !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("Frame too large.");
      w = width;
      h = height;
    }
    if (current?.body !== shader.source) {
      const next = link(gl, shader.source);
      if (current) gl.deleteProgram(current.program);
      current = next;
    }
    gl.useProgram(current.program);
    if (previous !== shader) {
      gl.uniform2fv(current.stream, shader.ops.flat());
      previous = shader;
    }
    gl.uniform2f(current.size, width, height);
    gl.uniform1f(current.clock, time / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Keep the frame on the GPU. Only one bit comes back to the worker:
    // whether STORM needs to retry a math fault at full precision.
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.useProgram(check.program);
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    // Form's first row is at y=0. Flip on presentation for a top-left origin.
    gl.blitFramebuffer(0, 0, width, height, 0, height, width, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    const bitmap = canvas.transferToImageBitmap();
    gl.flush();
    while (!gl.isContextLost() && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (gl.isContextLost() || gl.getQueryParameter(query, gl.QUERY_RESULT)) {
      bitmap.close();
      return;
    }
    return bitmap;
  };
}
