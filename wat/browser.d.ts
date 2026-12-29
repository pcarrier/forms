import type { VM, bindWords } from "./runtime.js";

export interface BrowserVM extends VM {
  bindPage(words: Parameters<typeof bindWords>[1]): boolean;
  enableJavaScript(enabled: number): void;
  enableFetch(): boolean;
  pendingFetch(): string | null;
  advance(slot: number, steps: number): string | null;
}

export function withBrowser(vm: VM, post?: (js: string) => void): BrowserVM;
