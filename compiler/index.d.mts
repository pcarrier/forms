export type Signature = Record<string,
  "bool" | "u8" | "u16" | "u32" | "u64" | "i8" | "i16" | "i32" | "i64" | "f32" | "f64" | "f64[]" | "str[]">;

export interface Compiler {
  (source: string, signature?: Signature): { bytes: Uint8Array<ArrayBuffer>; resultKind: number };
  shader(source: string): Uint8Array<ArrayBuffer>;
}

export function createCompiler(bytes: BufferSource): Compiler;

type Scalar = boolean | number | bigint;
type Input = Scalar | Float64Array | readonly number[] | readonly string[];

export function instantiate(bytes: BufferSource, signature: Signature, resultKind: number): {
  exports: WebAssembly.Exports;
  prepare(inputs: Record<string, Input>, options?: { capacity?: number }): {
    run(): number | bigint;
    read(raw: number | bigint): Scalar | number[] | Record<string, number>;
  };
};
