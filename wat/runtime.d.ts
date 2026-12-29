export interface VM {
  init(): void;
  collect(): void;
  deFault(slot: number): void;
  enableJavaScript(enabled: number): void;
  enableFetch(): void;
  enableCanvas(): void;
  recv(slot: number, mode: number, text: string): void;
  advance(slot: number, steps: number): string | null;
  displayVM(slot: number): string | null;
  canvasInput(text: string): void;
  stepFrame(count: number): string | null;
  nextFrame(): string | null;
}

export default function createVM(bytes?: BufferSource, post?: (js: string) => void): Promise<VM>;
