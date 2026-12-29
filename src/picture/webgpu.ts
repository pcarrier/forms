import type { Shader } from "./gpu";
import { maxOps } from "./shader";
import { signalCount } from "./signals";

export async function renderer() {
  const gpu = navigator.gpu;
  if (!gpu || typeof OffscreenCanvas === "undefined") return;
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext("webgpu");
  if (!context) return;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return;
  const device = await adapter.requestDevice();
  let failure: Error | undefined;
  device.lost.then(info => { failure = Error(info.message || "WebGPU device lost."); });
  device.onuncapturederror = event => { failure = Error(event.error.message); };
  const format = gpu.getPreferredCanvasFormat();
  context.configure({ device, format });

  const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const frame = new Float32Array(4 + signalCount);
  const params = uniform(frame.byteLength), stream = uniform(maxOps * 16);
  // Bind both uniforms even if the program uses no literal operands.
  const buffers = [params, stream];
  const layout = device.createBindGroupLayout({
    entries: buffers.map((_, binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, buffer: {} })),
  });
  const group = device.createBindGroup({
    layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });

  async function link(source: string) {
    const module = device.createShaderModule({ code: source });
    const pipeline = await device.createRenderPipelineAsync({
      layout: pipelineLayout,
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format }] },
    });
    return { source, pipeline };
  }

  let current: Awaited<ReturnType<typeof link>> | undefined;
  let previous: Shader | undefined;
  return async (shader: Shader, width: number, time: number, height: number, signals?: number[]) => {
    try {
      if (failure) throw failure;
      const limit = device.limits.maxTextureDimension2D;
      if (width > limit || height > limit) throw Error("Frame too large.");
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (current?.source !== shader.source) current = await link(shader.source);
      if (previous !== shader) {
        const words = new Float32Array(maxOps * 4);
        shader.ops.forEach((op, i) => words.set(op, i * 4));
        device.queue.writeBuffer(stream, 0, words);
        previous = shader;
      }
      frame[0] = width;
      frame[1] = height;
      frame[2] = time / 1000;
      if (signals) frame.set(signals, 4);
      device.queue.writeBuffer(params, 0, frame, 0, signals ? frame.length : 4);

      const commands = device.createCommandEncoder();
      const pass = commands.beginRenderPass({
        colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(current.pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([commands.finish()]);
      return canvas.transferToImageBitmap();
    } catch (error) {
      // The worker retires this backend on failure and retries in WebGL.
      context.unconfigure();
      device.destroy();
      throw error;
    }
  };
}
