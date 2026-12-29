import type { TypedFunction } from "../../compiler/index.mjs";
import type { HostWords, Session } from "../interop.js";
export type { TypedFunction } from "../../compiler/index.mjs";
export { createFrames } from "../frames.js";
export type { Session, FormInput, FormValue, HostWords, WordResult } from "../interop.js";

export interface FormOptions {
  /** Load STORK before interpreting source. Defaults to true. */
  stork?: boolean;
  /** Interpreter steps allowed per named call. Defaults to 1,000,000. */
  steps?: number;
}
type Binary = BufferSource | WebAssembly.Module | Response;
/** Open Form source or the current document's application/x-stor scripts. */
export function form(source: string, words?: HostWords, options?: FormOptions): Promise<Session>;
export function form(words?: HostWords, options?: FormOptions): Promise<Session>;
/** Only linked programs accept host bindings. Otherwise inspect typeof the result. */
export function form<W extends HostWords = {}>(program: Binary | PromiseLike<Binary>, words?: W, options?: FormOptions):
  Promise<keyof W extends never ? Session | TypedFunction : Session>;
export namespace form {
  /** Form's #u. Returning JavaScript undefined from a host word pushes nothing. */
  const undef: typeof import("../runtime.js").UNDEF;
}
