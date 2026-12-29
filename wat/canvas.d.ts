import type { BrowserVM } from "./browser.js";

export function withCanvas(vm: BrowserVM): BrowserVM & {
  enableCanvas(): void;
  canvasInput(json: string): void;
  stepFrame(count: number): string | null;
  nextFrame(): string | null;
};
