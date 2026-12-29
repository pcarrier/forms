import type { bindWords } from "./runtime.js";

/** Each call resumes the same program and returns a transferable frame.
 * Pass one JSON event of at most 508 UTF-8 bytes, or omit it to advance.
 * Await each frame before requesting the next one. */
export function createFrames(bytes: BufferSource, options: {
  output: `${string}.${string}`;
  words?: Parameters<typeof bindWords>[1];
  /** Steps per batch before yielding to the event loop. Defaults to 500,000. */
  batchSize?: number;
}): Promise<(event?: unknown) => Promise<Uint32Array<ArrayBuffer>>>;
