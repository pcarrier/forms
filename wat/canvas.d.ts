import type { BrowserVM } from "./browser.js";

export function withCanvas(vm: BrowserVM): BrowserVM & {
  enableCanvas(extra?: Parameters<BrowserVM["bindPage"]>[0]): void;
  canvasInput(json: string): void;
  stepFrame(count: number): string | null;
  nextFrame(): string | null;
};
