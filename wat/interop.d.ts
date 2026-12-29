type Scalar = null | boolean | number | bigint | string | symbol | Uint8Array;
export type FormValue = Scalar | FormValue[] | Map<FormValue, FormValue>;
export type FormInput = Scalar | Float64Array | Float32Array | BigUint64Array | BigInt64Array |
  Uint32Array | Int32Array | Uint16Array | Int16Array | Int8Array | readonly FormInput[] |
  ReadonlyMap<FormInput, FormInput> | { readonly [name: string]: FormInput };

/** The function's declared parameter count is the word's arity. */
export type HostWords = Record<string, (...args: any[]) => FormInput | void | PromiseLike<FormInput | void>>;
export type WordResult = FormValue | undefined | Promise<FormValue | undefined>;
export type Session = Record<string, (...args: FormInput[]) => WordResult> & {
  /** Reserved for JS protocols. Use call() to invoke these words. */
  then?: never;
  toJSON?: never;
  /** Calls one word on a fresh stack. Zero results yield undefined, multiple results an array. */
  call(name: string, ...args: FormInput[]): WordResult;
};
