// Eight edges, five triangles per edge. Draw the sky and tray, the well,
// the active and ghost pieces, and the six previews in one pass.
const vertices = 8 * 5 * 3;
const instances = 2 + 200 + 8 + 24;
type Frame = Float32Array<ArrayBuffer>;
type Source = (name: string) => string;

export async function renderer(frame: Frame, source: Source, failed: (error: unknown) => void) {
  let canvas = document.querySelector("canvas")!;
  let draw: () => void;

  function fallback() {
    // A canvas cannot switch context types after WebGPU device loss.
    const next = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(next);
    canvas = next;
    return webgl(canvas, frame, source("vert"), source("frag"));
  }

  function lost() {
    try {
      draw = fallback();
      draw();
    } catch (error) { failed(error); }
  }

  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (adapter) {
      draw = await webgpu(adapter, canvas, frame, source("wgsl"), lost);
      return () => draw();
    }
  } catch (error) {
    console.warn("Falling back to WebGL.", error);
  }
  return fallback();
}

async function webgpu(adapter: GPUAdapter, canvas: HTMLCanvasElement, frame: Frame,
    code: string, lost: () => void) {
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  const depthFormat = "depth24plus";
  const count = 4;
  try {
    // Compile before claiming the canvas so WebGL can still use it on failure.
    const module = device.createShaderModule({ code });
    const blend: GPUBlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    };
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format, blend }] },
      depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "less" },
      multisample: { count },
    });
    const buffer = device.createBuffer({ size: frame.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }],
    });
    const context = canvas.getContext("webgpu");
    if (!context) throw Error("Could not open a WebGPU canvas.");
    context.configure({ device, format });
    device.onuncapturederror = () => device.destroy();

    function target(format: GPUTextureFormat) {
      const texture = device.createTexture({
        size: [canvas.width, canvas.height], format, sampleCount: count, usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      return { texture, view: texture.createView() };
    }
    let color = target(format), depth = target(depthFormat);
    device.lost.then(lost);
    return () => {
      if (color.texture.width !== canvas.width || color.texture.height !== canvas.height) {
        color.texture.destroy();
        depth.texture.destroy();
        color = target(format);
        depth = target(depthFormat);
      }
      device.queue.writeBuffer(buffer, 0, frame);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: color.view, resolveTarget: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "discard",
        }],
        depthStencilAttachment: { view: depth.view, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(vertices, instances);
      pass.end();
      device.queue.submit([encoder.finish()]);
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}

function webgl(canvas: HTMLCanvasElement, frame: Frame, vertex: string, fragment: string) {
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
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
  gl.bufferData(gl.UNIFORM_BUFFER, frame.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, buffer);
  gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, "Frame"), 0);
  return () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, frame);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, instances);
  };
}
