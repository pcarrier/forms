type Scalar = null | boolean | number | bigint | string | symbol | Uint8Array;
export type FormValue = Scalar | FormValue[] | Map<FormValue, FormValue>;
export type FormInput = Scalar | Float64Array | Uint32Array | readonly FormInput[] |
  ReadonlyMap<FormInput, FormInput> | { readonly [name: string]: FormInput };

export interface SessionOptions {
  /** The function's declared parameter count is the word's arity. */
  words?: Record<string, (...args: any[]) => FormInput | void>;
  /** Interpreter steps allowed per named call. Defaults to 1,000,000. */
  steps?: number;
}
export interface Session {
  /** Calls one word on a fresh stack. Zero results yield undefined, multiple results an array. */
  call(name: string, ...args: FormInput[]): FormValue | undefined;
}

export function createSession(bytes: BufferSource, options?: SessionOptions): Promise<Session>;
