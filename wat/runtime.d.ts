export interface VM {
  init(): void;
  collect(): void;
  deFault(slot: number): void;
  enableJavaScript(enabled: number): void;
  enableFetch(): void;
  enableCanvas(): void;
  /** Reserve 1 to 2^25 numeric slots. Only the first host binding applies until init(). */
  enableFields(count: number): void;
  /** The view expires on init() or any call that grows Wasm memory. */
  fields(): Float64Array;
  /** 0 running, 1 fault, 2 halt, 3 yielded. */
  status(): number;
  recv(slot: number, mode: number, text: string): void;
  recvJSON(slot: number, text: string): void;
  advance(slot: number, steps: number): string | null;
  displayVM(slot: number): string | null;
  result(slot: number): string | null;
  /** Bind names in order to host opcodes 128 through 255. Only the first host binding applies until init(). */
  bindCommands(names: string[]): void;
  /** Drain a SAP vector of [zero-based U8 command index, ...args], or null if unbound. */
  takeCommands(): string | null;
  canvasInput(text: string): void;
  stepFrame(count: number): string | null;
  nextFrame(): string | null;
}

export default function createVM(bytes?: BufferSource, post?: (js: string) => void): Promise<VM>;
