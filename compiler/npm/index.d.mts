import type { Compiler, ProgramOptions } from "../index.mjs";
import type { HostWords, Session } from "../../wat/interop.js";
export { createCompiler } from "../index.mjs";
export type { Compiler, CompilerOptions, ProgramOptions, ResultKind, Signature, TypedFunction } from "../index.mjs";
export { createFrames } from "../../wat/frames.js";
export type { Session, FormInput, FormValue, HostWords, WordResult } from "../../wat/interop.js";

/** Reuse one compiler for typed programs and shaders. */
export function getCompiler(): Promise<Compiler>;
/** Load the runtime template only when the program needs STORM. */
export function compileProgram(source: string, options?: ProgramOptions): ReturnType<Compiler["program"]>;
export function compileFunction(...args: Parameters<Compiler["callable"]>): Promise<ReturnType<Compiler["callable"]>>;

export interface FormOptions {
  /** Compile source with a linked VM. By default run it in the interpreter. */
  compiled?: boolean;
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
  Promise<keyof W extends never ? Session | ReturnType<Compiler["callable"]> : Session>;
export namespace form {
  /** Form's #u. Returning JavaScript undefined from a host word pushes nothing. */
  const undef: typeof import("../../wat/runtime.js").UNDEF;
}
