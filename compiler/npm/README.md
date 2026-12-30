# Form compiler

Compile [Form](https://formic.id/) to WebAssembly from Node.js or a browser
bundler. The package includes the compiler, the STORK standard library and
the matching STORM runtime. Only the optional worker application linker
needs a separate dependency, `binaryen@134.0.0`.

```sh
pnpm add @formic.id/compiler
```

## Call Form and JavaScript

```js
import { form } from "@formic.id/compiler";

const source = 'def greet ( "Hello, " swap upper + )';
const words = { upper: name => name.toUpperCase() };
const app = await form(source, words);
console.log(app.greet("Ada")); // Hello, ADA
```

`form` runs the source once and opens a session. Each method calls a Form
word on a fresh stack in the same session. JavaScript supplies ordinary
functions for Form to call. The number of declared parameters determines
how many operands each function takes. Returning `undefined` pushes
nothing. Return `form.undef` to push Form's `#u`. A method returns
`form.undef` for `#u` and `undefined` for an empty stack.

The default interpreter loads the STORK vocabulary. To compile the same
source first, use `await form(source, words, { compiled: true })`.
To omit STORK, pass `stork: false` in the same options object.
In an HTML page the [browser loader](https://formic.id/#embedding)
also accepts `await form(words)` to run `application/x-stor` script tags.

### Asynchronous words

```js
import { readFile } from "node:fs/promises";
import { form } from "@formic.id/compiler";

const app = await form("def fileSize ( readBytes size )", {
  readBytes: () => readFile("package.json"),
});
console.log(await app.fileSize()); // Byte count of package.json
```

By default, calls are synchronous until a word returns a Promise. The caller then
receives a Promise and Form resumes with the resolved value. A rejection
rejects the call. Await the result before making another call in this
session. The [browser example](https://formic.id/#async) uses the same
mechanism for network requests.

## Compile a file

With pnpm you can run the compiler without adding a dependency.

```sh
echo 'x dup *' > square.stor
pnpx @formic.id/compiler square.stor square.wasm x=u32
```

Load the saved file as a function. The `form.signature` custom section
records the input names, types and result kinds.

```js
import { readFile } from "node:fs/promises";
import { form } from "@formic.id/compiler";

const square = await form(readFile("square.wasm"));
console.log(square(7)); // 49
```

In a browser use `const square = await form(fetch("square.wasm"))`.
With the package installed locally, `pnpm exec formc` accepts the same
arguments as `pnpx @formic.id/compiler`.

To keep a file's definitions available for later calls, download
[hello.stor](https://formic.id/hello.stor) and run
`pnpx @formic.id/compiler --link hello.stor hello.wasm`.

```js
import { readFile } from "node:fs/promises";
import { form } from "@formic.id/compiler";

const words = { random: Math.random };
const missions = await form(readFile("hello.wasm"), words);
console.log(missions.greet("Ada"));
```

The linked module includes STORM. You can use the same `words` and
`missions.greet("Ada")` with [source or HTML scripts](https://formic.id/#precompiled).

## Compile a program

```js
import { compileProgram, form } from "@formic.id/compiler";

const { bytes } = await compileProgram("#u32 6 #u32 7 *");
const answer = await form(bytes);
console.log(answer()); // 42
```

Save `bytes` as a standalone `.wasm` file. This program has no imports.
For a file of definitions, use `compileProgram(source, { link: true })`
to get the same behavior as `--link`.

STORK supplies names such as `*` and `dup`. To provide your own vocabulary,
run `pnpm exec formc --no-stork in.stor out.wasm` or pass `{ stork: false }` to
`compileProgram`. The same multiplication becomes
`await compileProgram("#u32 6 #u32 7 %66", { stork: false })`.
Linked programs then start without STORK and omit its bytes.

## Pass inputs from JavaScript

```js
import { compileFunction } from "@formic.id/compiler";

const square = await compileFunction("x dup *", { x: "f64" });
console.log(square(7)); // 49

const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
const values = squares(Float64Array.of(2, 3));
console.log(values); // Float64Array [4, 9]
console.log(squares(values)); // Float64Array [16, 81]
```

Pass arguments in declaration order or as one object, such as `square({ x: 7 })`.
The function returns a single value or an array of stack results in order.
Numeric vectors become typed arrays (F16 and F32 use `Float32Array`).
Boolean vectors become arrays of booleans. Maps become JavaScript
`Map` instances with the original number or string keys. You can keep
the results across calls. The adapter manages collection storage.
Typed compilation throws if it cannot determine the stack shape.

## Keep state across calls

```js
import { form } from "@formic.id/compiler";

const game = await form(`
  def score #f64 0
  def award ( bonus score + dup [ def score ] swap rpush eval )
`, { bonus: points => points * 2 });

console.log(game.award(3)); // 6
console.log(game.award(4)); // 14
console.log(game.score());  // 14
```

Use `game.call(name, ...args)` for names chosen at runtime or the reserved
names `then`, `call` and `toJSON`. Numbers become F64, `Uint8Array` becomes
binary data and maps return as JavaScript `Map` objects. Results are
independent of later calls.

If a method faults, runs out of steps, or calls a JavaScript function
that throws or rejects, the session restores the previous Form definitions.
This also applies if the result cannot be converted to JavaScript.
For example, if `award` returns an unsupported tagged value after updating
`score`, the score stays unchanged. JavaScript side effects persist.

## Set resource limits

```js
import { compileFunction } from "@formic.id/compiler";

const square = await compileFunction("x dup *", { x: "f64" }, {
  maxMemoryBytes: 8 * 1024 * 1024,
  timeoutMs: 1_000,
});
try {
  console.log(await square(7)); // 49
} finally {
  square.close();
}
```

Both `compileFunction(source, signature, options)` and
`form(program, words, options)` accept these limits.

- `timeoutMs` runs the program in a dedicated worker. Startup and each call
  get separate deadlines, excluding loading and compilation. Await every
  call and use `.close()` when done. A timeout rejects the operation and
  terminates the worker. A host callback already in progress can continue.
- `maxMemoryBytes` caps Wasm memory per instance, rounded down to whole
  64 KiB pages. JavaScript allocations are separate. For saved programs,
  pass bytes or a response. A `WebAssembly.Module` already has its memory
  layout. A Wasm trap closes a Form session.

Sessions also accept `startupSteps` for initialization after STORK and
`steps` per named call (default 1,000,000 outside manual mode). Neither
budget resets when a host word returns a Promise. Setting `startupSteps` runs the program's
initialization in the interpreter even for linked modules. Rebuild older
linked modules to use this option. Typed functions reject both step options.

Use these limits with a trusted runtime and compiler. Only load Wasm you trust.

For applications like [Life](https://formic.id/life), `createFrames` wraps
a compiled worker module in an async function. It accepts `maxMemoryBytes`
and a `steps` budget per frame across batches. Rebuild older worker modules
to limit steps. Await each frame before sending another event.
To pause within a frame, use `let r = await next.step(100, event)` on the
returned function. While `!r.done`, resume with `r = await next.step(250)`.
The completed frame is in `r.value`.
See the [interop guide](https://github.com/pcarrier/forms/tree/main/compiler#javascript-interop)
for value conversions and the worker input and output format.

## Choose how many steps to run

`manual: true` returns a controller paused after STORK, before startup.

```js
import { form } from "@formic.id/compiler";

const app = await form("def square ( dup * )", {}, { manual: true });
let r = await app.resume(100);
while (!r.done) r = await app.resume(50);

r = await app.invoke("square", [7], 1);
while (!r.done) r = await app.resume(2);
console.log(r.value); // 49
```

Each `invoke` or `resume` awaits host callbacks and reports the steps used
in that slice. When you get `{ done: false, steps }`, resume when ready.
`{ done: true, steps, value }` gives the result, or `undefined` for startup.
`await app.cancel()` rolls back a paused named call. Host side effects persist.

Grant 1 to 2,147,483,647 steps at a time. Manual mode has no default total.
Explicit `steps` and `startupSteps` still cap the whole call or startup.
`timeoutMs` covers each slice including callback waits, excluding idle
pauses. Use `app.close()` when done with a timed controller. Rebuild older
linked modules for manual mode. Typed functions cannot be stepped.

## Saving and loading modules

Preserve the `form.signature` and `form.scratch` custom sections when
optimizing a typed module. Recompile older modules to include a signature.

Linked modules include their own STORM runtime. Rebuild older programs
with `--link` to support asynchronous callbacks. If you linked a module
with 0.0.1, rebuild it with 0.0.2 or later so failed result conversions
also restore the previous definitions.

`compileProgram` tries typed compilation first. When a program needs
STORM, the compiler links the runtime into the output. Pass JavaScript
functions to `form` when you load it.

```js
import { compileProgram, form } from "@formic.id/compiler";

const { bytes } = await compileProgram("input [ dup * ] map show");
await form(bytes, {
  input: async () => [3, 4],
  show: values => console.log(values), // [9, 16]
});
```

For custom builds, `await getCompiler()` returns a reusable compiler.
Browser bundlers must resolve `new URL(..., import.meta.url)` for Wasm
assets. To supply the bytes yourself, use `createCompiler(compilerBytes)`
and `await compile.program(source, () => runtimeBytes)`. The package
exports `./compiler.wasm` and `./runtime.wasm` for these loaders.

See the [compiler guide](https://github.com/pcarrier/forms/tree/main/compiler)
for supported types, pixel shaders and the Wasm calling conventions.
For compiled loops, use [`timeoutMs`](#set-resource-limits) to bound execution time.
