import { createFrames } from "../wat/frames.js";

const ready = fetch(new URL("../wasm/life.wasm", import.meta.url)).then(async response => {
  if (!response.ok) throw Error("Unable to load Life (" + response.status + ")");
  return createFrames(await response.arrayBuffer(), {
    output: "canvas.present",
    words: { js: [1, args => self.postMessage({ js: args.string(0) })] },
  });
});

onmessage = async ({ data }) => {
  try {
    const next = await ready;
    const packet = await next(data?.sizes ?? data);
    self.postMessage({ packet }, { transfer: [packet.buffer] });
  } catch (error) {
    self.postMessage(error instanceof Error ? error.message : String(error));
  }
};
