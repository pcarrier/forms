import type { Compiler, CompilerOptions, ProgramOptions, Signature, TypedFunction, TimedFunction } from "../index.mjs";
import type { HostWords, SessionOptions, ResourceLimits, SessionFor, WithTimeout } from "../../wat/interop.js";
export { createCompiler } from "../index.mjs";
export type { Compiler, CompilerOptions, ProgramOptions, ResultKind, Signature, TypedFunction, TimedFunction } from "../index.mjs";
export { createFrames } from "../../wat/frames.js";
export type { Session, TimedSession, ManualSession, TimedManualSession, StepResult, ResourceLimits, FormInput, FormValue, HostWords, WordResult } from "../../wat/interop.js";

/** Reuse one compiler for typed programs and shaders. */
export function getCompiler(): Promise<Compiler>;
/** Load the runtime template only when the program needs STORM. */
export function compileProgram(source: string, options?: ProgramOptions): ReturnType<Compiler["program"]>;
export function compileFunction<O extends CompilerOptions & ResourceLimits = {}>(
  source: string, signature?: Signature, options?: O): Promise<WithTimeout<O, TypedFunction, TimedFunction>>;

export interface FormOptions extends SessionOptions {
  /** Compile source with a linked VM. By default run it in the interpreter. */
  compiled?: boolean;
}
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
  const undef: typeof import("../../wat/runtime.js").UNDEF;
}
