export type Signature = Record<string,
  "bool" | "u8" | "u16" | "u32" | "u64" | "i8" | "i16" | "i32" | "i64" | "f16" | "f32" | "f64" | "f64[]" | "str[]" | "u32[]">;

/** One kind for a single value, an ordered array for zero or many results. */
export type ResultKind = number | number[];
export type CompilerOptions = {
  /** Resolve STORK words and include the library in linked modules. Defaults to true. */
  stork?: boolean;
};
export type ProgramOptions = CompilerOptions & {
  /** Always link STORM to keep definitions available for later calls. */
  link?: boolean;
};
export interface Compiler {
  /** Compile once and reuse the typed program as a JavaScript function. */
  callable(source: string, signature?: Signature, options?: CompilerOptions & { maxMemoryBytes?: number }): TypedFunction;
  (source: string, signature?: Signature, options?: CompilerOptions): { bytes: Uint8Array<ArrayBuffer>; resultKind: ResultKind };
  /** Link STORM unconditionally. */
  dynamic(source: string, runtime: ArrayBuffer | Uint8Array, options?: CompilerOptions & {
    /** Compile guarded native regions. */
    mixed?: boolean;
    /** Leave the remaining stream for the host to resume with advance(). */
    suspend?: boolean;
  }): Uint8Array<ArrayBuffer>;
  program(source: string, loadRuntime: () => ArrayBuffer | Uint8Array | Promise<ArrayBuffer | Uint8Array>, options?: ProgramOptions):
    Promise<{ bytes: Uint8Array<ArrayBuffer>; resultKind: ResultKind; nativeRegions?: number }>;
  shader(source: string, options?: CompilerOptions): Uint8Array<ArrayBuffer>;
}

export function createCompiler(bytes: BufferSource): Compiler;

type Scalar = boolean | number | bigint;
type Raw = number | bigint;
type Result = Scalar | Scalar[] | Record<string, number>;
type Input = Scalar | Float64Array | Uint32Array | readonly number[] | readonly string[];
type NumericVector = Uint8Array | Uint16Array | Uint32Array | BigUint64Array
  | Int8Array | Int16Array | Int32Array | BigInt64Array | Float32Array | Float64Array;
type CallResult = Scalar | boolean[] | NumericVector | Map<string | number, number>;

type Output = CallResult | CallResult[];

/** Accept positional arguments in declaration order or an object of named inputs.
 * The returned typed arrays and maps remain valid across calls. */
interface Callable<R> {
  (...args: Input[]): R;
  (inputs?: Record<string, Input>, options?: { capacity?: number }): R;
}

export type TypedFunction = Callable<Output>;
export type TimedFunction = Callable<Promise<Output>> & {
  /** Stop the worker and reject any pending call. */
  close(): void;
};

/** Whether the module carries a typed Form signature. */
export function isTypedProgram(bytes: BufferSource | WebAssembly.Module): boolean;
/** Recover a typed function directly from a compiled Form module. */
export function loadFunction(bytes: BufferSource | WebAssembly.Module): TypedFunction;

export function instantiate(bytes: BufferSource | WebAssembly.Module, signature: Signature, resultKind: ResultKind): {
  exports: WebAssembly.Exports;
  call: TypedFunction;
  prepare(inputs: Record<string, Input>, options?: { capacity?: number }): {
    run(): Raw | Raw[] | undefined;
    /** Maps become objects. U32 keys are decimal property names. */
    read(raw: Raw | Raw[] | undefined): Result | Result[];
  };
};
