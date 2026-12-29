export type Signature = Record<string,
  "bool" | "u8" | "u16" | "u32" | "u64" | "i8" | "i16" | "i32" | "i64" | "f16" | "f32" | "f64" | "f64[]" | "str[]" | "u32[]">;

/** One kind for a single value, an ordered array for zero or many results. */
export type ResultKind = number | number[];
export interface Compiler {
  (source: string, signature?: Signature): { bytes: Uint8Array<ArrayBuffer>; resultKind: ResultKind };
  dynamic(source: string, runtime: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer>;
  program(source: string, loadRuntime: () => ArrayBuffer | Uint8Array | Promise<ArrayBuffer | Uint8Array>):
    Promise<{ bytes: Uint8Array<ArrayBuffer>; resultKind: ResultKind; nativeRegions?: number }>;
  shader(source: string): Uint8Array<ArrayBuffer>;
}

export function createCompiler(bytes: BufferSource): Compiler;

type Scalar = boolean | number | bigint;
type Raw = number | bigint;
type Result = Scalar | Scalar[] | Record<string, number>;
type Input = Scalar | Float64Array | Uint32Array | readonly number[] | readonly string[];

export function instantiate(bytes: BufferSource, signature: Signature, resultKind: ResultKind): {
  exports: WebAssembly.Exports;
  prepare(inputs: Record<string, Input>, options?: { capacity?: number }): {
    run(): Raw | Raw[] | undefined;
    /** Maps become objects. U32 keys are decimal property names. */
    read(raw: Raw | Raw[] | undefined): Result | Result[];
  };
};
