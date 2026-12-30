import type { bindWords } from "./runtime.js";

interface NextFrame {
  /** Run to the next frame yield, continuing any unfinished step. */
  (event?: unknown): Promise<Uint32Array<ArrayBuffer>>;
  /** Grant one slice of STORM execution and report the steps consumed.
   * Only pass an event at the start of a frame. Resume with next.step(steps) or next(). */
  step(steps: number, event?: unknown): Promise<
    { done: false; steps: number } | { done: true; steps: number; value: Uint32Array<ArrayBuffer> }
  >;
}

/** Each call resumes the same program and returns a transferable frame.
 * Pass one JSON event of at most 508 UTF-8 bytes, or omit it to advance.
 * Await each frame before requesting the next one. */
export function createFrames(bytes: BufferSource, options: {
  output: `${string}.${string}`;
  words?: Parameters<typeof bindWords>[1];
  /** Automatic steps per batch before yielding to the event loop. Defaults to 500,000. */
  batchSize?: number;
  /** Total STORM steps per frame across all batches and slices. Includes startup on the first frame.
   * Exhausting the budget stops this instance. Native code and host callbacks are unmetered. */
  steps?: number;
  /** Maximum Wasm linear memory in bytes, rounded down to whole 64 KiB pages. */
  maxMemoryBytes?: number;
}): Promise<NextFrame>;
