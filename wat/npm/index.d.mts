import type { TypedFunction, TimedFunction } from "../../compiler/index.mjs";
import type { HostWords, SessionOptions, SessionFor, WithTimeout } from "../interop.js";
export type { TypedFunction, TimedFunction } from "../../compiler/index.mjs";
export { createFrames } from "../frames.js";
export type { Session, TimedSession, ManualSession, TimedManualSession, StepResult, ResourceLimits, FormInput, FormValue, HostWords, WordResult } from "../interop.js";

export type FormOptions = SessionOptions;
type Binary = BufferSource | WebAssembly.Module | Response;
/** Open Form source or the current document's application/x-stor scripts. */
export function form<O extends FormOptions = {}>(source: string, words?: HostWords, options?: O): Promise<SessionFor<O>>;
export function form<O extends FormOptions = {}>(words?: HostWords, options?: O): Promise<SessionFor<O>>;
/** Only linked programs accept host bindings. Otherwise inspect typeof the result. */
export function form<W extends HostWords = {}, O extends FormOptions = {}>(
  program: Binary | PromiseLike<Binary>, words?: W, options?: O):
  Promise<SessionFor<O> | (O extends { manual: true } ? never : keyof W extends never ? WithTimeout<O, TypedFunction, TimedFunction> : never)>;
export namespace form {
  /** Form's #u. Returning JavaScript undefined from a host word pushes nothing. */
  const undef: typeof import("../runtime.js").UNDEF;
}
