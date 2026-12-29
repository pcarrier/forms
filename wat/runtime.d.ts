export const YIELD: unique symbol;
export const UNDEF: unique symbol;
export function roundHalf(value: number): number;
export function floatText(value: number, bits: 16 | 32 | 64): string;
export function parseFloatText(text: string, kind: number): number;

type Value = typeof UNDEF | null | boolean | number | bigint | string | Uint8Array | { stor: string };
type Kept = { keep: number };
type Result = Value | { json: string | Kept } | Kept | typeof YIELD | void;

interface Arguments {
  kind(index: number): number;
  value(index: number): Value;
  keep(index: number): Kept;
  integer(index: number): number | bigint;
  string(index: number): string;
  sap(index: number): string;
  /** Copy map keys in insertion order. Every key must be U32. */
  u32Keys(index: number): Uint32Array;
}

/** Borrow arguments only during the callback. Return a literal, YIELD or nothing. */
export function bindWords(vm: VM, words: Record<string, [number, (args: Arguments) => Result]>): boolean;

export interface VM {
  readonly memory: WebAssembly.Memory;
  init(): void;
  collect(): void;
  /** Wasm linear memory and heap bytes in use, including uncollected allocations. */
  memoryUsage(): { linear: number; heap: number };
  deFault(slot: number): void;
  /** Synchronous functions take 0–255 F64s (function.length). False if already bound. */
  bindFunctions(words: Record<string, (...args: number[]) => number | boolean | void>): boolean;
  /** 0 running, 1 fault, 2 halt, 3 yielded. */
  status(): number;
  error(): string;
  recv(slot: number, mode: number, text: string): void;
  recvJSON(slot: number, text: string): void;
  /** Clear data, queue one JSON literal then trusted code, and return [status, error, data].
   * With drain, return the command batch in place of data and consume it. */
  runJSON(program: string, json: string, steps: number, drain?: boolean): string | null;
  /** Only on modules compiled with the linked runtime. Returns the SAP result. */
  runCompiled(): string;
  /** Stack as a STOR vector after runCompiled(). */
  compiledStack(): string;
  advance(slot: number, steps: number): void;
  displayVM(slot: number): string | null;
  result(slot: number): string | null;
  /** Bind names in order to host opcodes 128 through 255. Only the first host binding applies until init(). */
  bindCommands(names: string[]): void;
  /** Drain a SAP vector of [zero-based U8 command index, ...args], or null if unbound. */
  takeCommands(): string | null;
}

export default function createVM(bytes?: BufferSource, imports?: WebAssembly.Imports): Promise<VM>;
