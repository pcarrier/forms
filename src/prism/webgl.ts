import vertex from "../../wasm/prism.vert?raw";
import fragment from "../../wasm/prism.frag?raw";

export function webgl(canvas: HTMLCanvasElement, frame: Float32Array) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: true });
  if (!gl) throw Error("Prism needs WebGPU or WebGL 2.");
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw Error(gl.getProgramInfoLog(program) || "Could not load the shaders.");
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const data = uniform("state[0]"), clock = uniform("time"), size = uniform("size");
  const board = uniform("board");
  const previews = Array.from({ length: 6 }, (_, i) => uniform(`preview[${i}]`));
  const state = new Uint32Array(frame.buffer, frame.byteOffset, 112);
  return () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1uiv(data, state);
    gl.uniform2f(size, frame[112], frame[113]);
    gl.uniform1f(clock, frame[114]);
    gl.uniform3fv(board, frame, 116, 3);
    for (let i = 0; i < previews.length; i++) gl.uniform3fv(previews[i], frame, 120 + i * 4, 3);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 120, 2 + 200 + 8 + 24);
  };
}
