type Scalar = null | boolean | number | bigint | string | symbol | Uint8Array;
export type FormValue = Scalar | FormValue[] | Map<FormValue, FormValue>;
export type FormInput = Scalar | Float64Array | Float32Array | BigUint64Array | BigInt64Array |
  Uint32Array | Int32Array | Uint16Array | Int16Array | Int8Array | readonly FormInput[] |
  ReadonlyMap<FormInput, FormInput> | { readonly [name: string]: FormInput };

/** The function's declared parameter count is the word's arity. */
export type HostWords = Record<string, (...args: any[]) => FormInput | void | PromiseLike<FormInput | void>>;
export type WordResult = FormValue | undefined | Promise<FormValue | undefined>;
type WordMethods<R> = Record<string, (...args: FormInput[]) => R> & {
  /** Reserved for JS protocols. Use call() to invoke these words. */
  then?: never;
  toJSON?: never;
  /** Calls one word on a fresh stack. Zero results yield undefined, multiple results an array. */
  call(name: string, ...args: FormInput[]): R;
};

export type Session = WordMethods<WordResult>;
export type TimedSession = WordMethods<Promise<FormValue | undefined>> & {
  /** Stop the worker. Use call("close") for a Form word with that name. */
  close(): void;
};

/** Steps consumed by this invocation or resume. Only completed calls have a result. */
export type StepResult = { done: false; steps: number }
  | { done: true; steps: number; value: FormValue | undefined };

export interface ManualSession {
  /** Begin a named call after startup has finished. */
  invoke(name: string, args: readonly FormInput[], steps: number): Promise<StepResult>;
  /** Run startup or continue a paused call with a new step grant. */
  resume(steps: number): Promise<StepResult>;
  /** Roll back a paused named call. Host side effects persist. */
  cancel(): Promise<void>;
}
export type TimedManualSession = ManualSession & { close(): void };

export interface ResourceLimits {
  /** Cap per-instance Wasm memory, rounded down to 64 KiB pages. Requires bytes for saved programs. */
  maxMemoryBytes?: number;
  /** A dedicated worker and a deadline in milliseconds per operation, including each manual resume. */
  timeoutMs?: number;
}
export interface SessionOptions extends ResourceLimits {
  /** Load STORK before interpreting source. Defaults to true. */
  stork?: boolean;
  /** Hard limit across a whole named call. Defaults to 1,000,000 in automatic mode only. */
  steps?: number;
  /** Total steps for startup after STORK, including resumed execution. */
  startupSteps?: number;
  /** Return a controller paused before startup. Grant steps with resume() and invoke(). */
  manual?: boolean;
}

export type WithTimeout<O, Local, Timed> = O extends { timeoutMs: number } ? Timed
  : "timeoutMs" extends keyof O ? Local | Timed : Local;
type Automatic<O> = WithTimeout<O, Session, TimedSession>;
type Manual<O> = WithTimeout<O, ManualSession, TimedManualSession>;
export type SessionFor<O> = O extends { manual: true } ? Manual<O>
  : O extends { manual?: false } ? Automatic<O>
  : "manual" extends keyof O ? Automatic<O> | Manual<O> : Automatic<O>;
