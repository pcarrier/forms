export interface VM {
  init(): void;
  collect(): void;
  deFault(slot: number): void;
  enableJavaScript(enabled: number): void;
  enableFetch(): void;
  enableCanvas(): void;
  /** Synchronous functions take 0–255 F64s (function.length). False if already bound. */
  bindFunctions(words: Record<string, (...args: number[]) => number | boolean | void>): boolean;
  /** 0 running, 1 fault, 2 halt, 3 yielded. */
  status(): number;
  recv(slot: number, mode: number, text: string): void;
  recvJSON(slot: number, text: string): void;
  /** Clear data, queue one JSON literal then trusted code, and return [status, error, data].
   * With drain, return the command batch in place of data and consume it. */
  runJSON(program: string, json: string, steps: number, drain?: boolean): string | null;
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
