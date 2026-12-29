import code from "../../wasm/prism.wgsl?raw";

export async function webgpu(adapter: GPUAdapter, canvas: HTMLCanvasElement, frame: Float32Array<ArrayBuffer>, lost: () => void) {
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
    device.lost.then(lost);

    function target(format: GPUTextureFormat) {
      const texture = device.createTexture({
        size: [canvas.width, canvas.height], format, sampleCount: count, usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      return { texture, view: texture.createView() };
    }
    let color = target(format), depth = target(depthFormat);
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
      pass.draw(120, 2 + 200 + 8 + 24);
      pass.end();
      device.queue.submit([encoder.finish()]);
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}
