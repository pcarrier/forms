import type { Compiler, ProgramOptions } from "../index.mjs";
import type { Session, SessionOptions } from "../../wat/interop.js";
export * from "../index.mjs";
export { createFrames } from "../../wat/frames.js";
export type { Session, SessionOptions, FormInput, FormValue } from "../../wat/interop.js";
export { default as createVM, bindWords, RUNNING, FAULT, HALT, YIELDED, YIELD, UNDEF,
  type Status, type VM } from "../../wat/runtime.js";

/** Reuse one compiler for typed programs and shaders. */
export function getCompiler(): Promise<Compiler>;
/** Load the runtime template only when the program needs STORM. */
export function compileProgram(source: string, options?: ProgramOptions): ReturnType<Compiler["program"]>;
export function compileFunction(...args: Parameters<Compiler["callable"]>): Promise<ReturnType<Compiler["callable"]>>;

/** Compile source once or open linked Wasm. STORK selection applies only to source. */
export function createSession(program: string | BufferSource, options?: SessionOptions & { stork?: boolean }): Promise<Session>;
