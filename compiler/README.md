# Form to WebAssembly

[The compiler](compile.wat) is a separate WebAssembly module written in WAT.
It reads STOR and emits a Wasm binary directly. The browser playground and
the command line choose between two outputs.

- A [typed module](#typed-programs) exports `run` and `memory`, has no imports
  and returns the final Form stack as zero or more Wasm results.
- A [general module](#general-programs) combines native Wasm with a linked
  copy of STORM. It has four host imports and can leave any number of results.

The [pixel shader](#pixel-shaders) target always compiles a typed pixel
function and a rasterizer. It imports four math functions.
All three outputs run independently of the compiler and Binaryen.

## Try it

Try the [doubling loop](https://formic.id/#compiler) in the browser to
download your first module. In JavaScript, [`form`](#javascript-interop)
opens source or a saved module. Use [`compileFunction`](#typed-functions)
to compile a calculation with known input types directly from source.
[Embedding](https://formic.id/#embedding) covers Form scripts in HTML.
The [compiler package](npm/README.md) covers Node.js and browser bundlers.
Use [STORM](../wat/npm/README.md) to interpret source or load existing
modules without installing the compiler.

To compile a file without a checkout, use pnpx.

```sh
echo 'x dup *' > square.stor
pnpx @formic.id/compiler square.stor square.wasm x=u32
```

Serve `square.wasm` alongside a page and run the [browser example](https://formic.id/#pnpx)
in a module script.

```js
import { form } from "https://formic.id/form.js";

const square = await form(fetch("square.wasm"));
console.log(square(7)); // 49
```

### Build from a checkout

Run `pnpm install` from the repository root with pnpm 12 and Node 24.
Build the compiler and its matching runtime template together.

```sh
pnpm build:compiler
pnpm compile src/examples/factorial.stor wasm/factorial.wasm
pnpm exec node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { form } from "./compiler/npm/index.mjs";
const factorial = await form(readFileSync("wasm/factorial.wasm"));
console.log(factorial()); // 2432902008176640000n
JS
```

See [npm releases](#npm-releases) to build and test a local package.

### Choose the module type

The [CLI](compile.mjs) takes a source file, an output file and optional
`name=type` arguments. Without declared inputs it tries
typed compilation first and links STORM if needed. Declaring inputs
requires typed compilation. Give each input a distinct name in argument
order and quote vector types to keep the shell from expanding brackets.

If JavaScript will call the file’s definitions after startup, use
`pnpx @formic.id/compiler --link hello.stor hello.wasm`. The output
includes STORM even for a file containing only definitions. You can
[open the compiled file as a session](https://formic.id/#link).
The same build option in JavaScript is `compileProgram(source, { link: true })`
from `@formic.id/compiler`.
Use either `--link` or typed inputs, since they use different calling conventions.

To supply your own vocabulary, use `pnpm compile --no-stork in.stor out.wasm`.
Only primitive opcodes, declared inputs and words you provide are available.
For example, `#u32 6 #u32 7 %66` multiplies two integers without STORK's
`*` binding. The same option in JavaScript is `{ stork: false }`, passed
as the third argument to `compile`, `compile.program` or `compile.dynamic`,
or the second argument to the npm package's `compileProgram`.

### Compile a function with typed inputs

This audio program takes two vectors and their lengths. It returns the
power in each frequency band as a vector of doubles.

```sh
pnpm compile benchmarks/vms/tones.stor wasm/tones.wasm \
  'samples=f64[]' count=u32 'coefficients=f64[]' bands=u32
```

The CLI validates the module and prints its path, byte count and result
kind or list of kinds. The saved module includes the signature, so the
loader can read it directly. Run this from the same checkout.

```js
import { readFileSync } from "node:fs";
import { form } from "./compiler/npm/index.mjs";

const tones = await form(readFileSync("wasm/tones.wasm"));
console.log(tones([2, 1], 2, [1, 0, -0.5], 3)); // Float64Array [7, 5, 4]
```

## JavaScript interop

The browser [entry point](../form.js) and the [npm package](npm/README.md)
both export `form`. It accepts a source string, Wasm bytes, a
`WebAssembly.Module` or a Wasm response. You can pass the Promise from
`fetch` or Node’s `readFile` directly. Pass JavaScript functions in a
plain object as the second argument.

| What to load | JavaScript | Result |
|---|---|---|
| Form source | `await form(source, words)` | Interpreted session |
| Form source compiled on demand | `await form(source, words, { compiled: true })` | Linked session |
| Inline and external scripts in HTML | `await form(words)` | Session shared by all scripts |
| A program built with `--link` | `await form(fetch("hello.wasm"), words)` | Linked session |
| A saved typed calculation | `await form(fetch("square.wasm"))` | Synchronous function |

With [HTML scripts](https://formic.id/#embedding), `form(words, options)`
reads `application/x-stor` tags in document order. For source and scripts,
`compiled` defaults to `false` and `stork` to `true`. A saved module
uses the vocabulary selected at build time. Typed modules have no host
imports. Use a session for a program that calls JavaScript.

### Typed functions

```js
import { compileFunction } from "@formic.id/compiler";

const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
const first = squares(Float64Array.of(2, 3));
console.log(squares(first)); // Float64Array [16, 81]
```

By default, calls run synchronously on the same instance. Pass
arguments in declaration order or supply one object with named inputs,
such as `squares({ xs: first })`. The same conventions apply to typed
modules opened with `form`. Numeric vectors come back as owned typed arrays,
boolean vectors as arrays and maps as JavaScript `Map` instances. F16
and F32 both use `Float32Array`. Multiple stack results return in order
in an array. The [adapter](io.mjs) copies matching typed inputs in bulk
on little-endian hosts and grows collection storage when needed. Outputs
remain valid across later calls.

With an existing compiler instance use `compile.callable(source, signature)`.
For typed bytes already in memory, use `await form(bytes)`.

### Sessions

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

The program runs once to install its definitions. Each method starts with
a fresh stack in the same STORM instance. Only the named word executes.
String arguments stay data. The call returns `undefined` for an empty
stack, a single value for one item or an array of results from bottom to
top. Use `game["high-score"]()` for a hyphenated word. Use
`game.call(name, ...args)` for names chosen at runtime or the reserved
names `call`, `then` and `toJSON`.

Use `form(source, words, { compiled: true, steps, stork })` to compile
source before opening the session. For an existing linked program use
`form(bytes, words)`.

| JavaScript input | Form value | JavaScript result |
|---|---|---|
| Number | F64 | Number for all floats and integers up to 32 bits |
| BigInt in range | U64 for nonnegative values, I64 otherwise | BigInt |
| Boolean, string, `null`, `form.undef` | Bool, Str, Null, Undef | Same type |
| `Symbol.for(name)` | Symbol | Registered symbol |
| `Uint8Array` | Bin | Owned `Uint8Array` |
| Array | Vector of values | Array |
| `Int8Array`, `Int16Array`, `Int32Array` | Vector of I8, I16 or I32 values | Array of numbers |
| `Uint16Array`, `Uint32Array` | Vector of U16 or U32 values | Array of numbers |
| `BigInt64Array`, `BigUint64Array` | Vector of I64 or U64 values | Array of BigInts |
| `Float32Array`, `Float64Array` | Vector of F32 or F64 values | Array of numbers |
| Plain object or `Map` | Map | JavaScript `Map` in insertion order |

For example, passing a typed function's `Float32Array` output to a session
creates F32 elements, even if the original calculation used F16.
Use the typed path for large numeric vectors. Sessions convert individual
elements and copy collections in both directions. Cyclic inputs and tagged
results are unsupported. If two distinct map keys would become equal
during conversion in either direction, the call throws.

### JavaScript callbacks and Promises

Each function in `words` takes `function.length` operands in stack order.
Declare parameters explicitly, as in `(x, y) => Math.hypot(x, y)`.
JavaScript counts only parameters before the first default and excludes
rest parameters. Return a value to push it or `undefined` to push nothing.
To push Form's `#u`, return `form.undef`.

```js
import { form } from "@formic.id/compiler";
import { readFile } from "node:fs/promises";

const app = await form("def fileSize ( readBytes size )", {
  readBytes: () => readFile("package.json"),
});
console.log(await app.fileSize()); // Byte count of package.json
```

By default, calls are synchronous until a callback returns a Promise. The caller
then receives a Promise. Form waits for the callback, pushes the resolved
value as data and continues with the next instruction. Here `size` sees
the file bytes. A single call can wait several times. Startup also awaits
any asynchronous words before `form` resolves. See the [browser example](https://formic.id/#async)
for a network request.

Each session handles one call at a time. Await a pending call before
starting another. Overlapping calls and reentrant callbacks throw.
Callbacks may call other sessions.

A named call commits changes to Form definitions only after its result
converts to JavaScript. The session restores the previous definitions if
the VM faults, the step budget runs out, a callback throws or rejects, or
result conversion fails. Synchronous failures throw and asynchronous
failures reject the call's Promise.

For example, if `award` updates `score` and then returns an unsupported
tagged value, `game.score()` still returns the previous score. Any
JavaScript side effects of `bonus` persist.

Linked modules include their own STORM runtime. If you linked a module
with 0.0.1, rebuild it with `--link` in 0.0.2 or later so failed result
conversions also restore the previous definitions.

### Resource limits

Pass options to `form(program, words, options)`, `form(words, options)`
for HTML scripts, or `compileFunction(source, signature, options)`.
Only ordinary sessions have a default step budget. For untrusted Form
source, use a trusted compiler and runtime and expose only the host words it needs.
Load saved Wasm only from trusted sources.

| Option | Applies to | Scope |
|---|---|---|
| `startupSteps` | Sessions | All program initialization after STORK, including scripts loaded together |
| `steps` | Sessions | Each named call, default 1,000,000 outside manual mode |
| [`manual`](#manual-stepping) | Sessions | Pause before startup and let the caller grant steps |
| `maxMemoryBytes` | Sessions and typed functions | Wasm linear memory per instance |
| `timeoutMs` | Sessions and typed functions | Wall-clock deadline per operation, including each manual slice |

Use integers from 1 through 2,147,483,647 for step counts and milliseconds.
STORM checks steps between instructions. Awaiting a callback preserves
the remaining budget. With `startupSteps` or `manual: true`, a linked program
queues its startup stream for STORM to interpret, including loops that would
otherwise run as native Wasm. Rebuild older linked modules to use these
options. Typed functions reject step budgets and manual mode.

`maxMemoryBytes` accepts whole bytes from 64 KiB through 4 GiB, rounded
down to 64 KiB pages. The limit must fit the initial memory (two pages
for STORM) and cannot raise the module's own maximum. Leave room for the library,
inputs, outputs and garbage collection. JavaScript allocations are
separate. Pass Wasm bytes or a response to set the maximum before
instantiation. A `WebAssembly.Module` already has its memory layout.
A Wasm trap closes the session.

`timeoutMs` runs the program in a dedicated worker. Loading assets and
compiling source are outside the deadline. Waiting for a host callback
counts toward it. A timeout rejects the operation and terminates the
worker. The host callback itself can keep running.

```js
import { form } from "@formic.id/compiler";

const app = await form("def square ( dup * )", {}, {
  startupSteps: 10_000, steps: 1_000,
  maxMemoryBytes: 8 * 1024 * 1024, timeoutMs: 1_000,
});
try {
  console.log(await app.square(7)); // 49
} finally {
  app.close();
}
```

Timed calls always return Promises. Close the session or typed function
when finished to release its worker. Use `app.call("close")` to invoke a
Form word named `close` in a timed session.

### Manual stepping

Pass `manual: true` to get a controller paused after STORK, before the
first instruction of your program. Use `resume(steps)` to run startup,
then `invoke(name, args, steps)` to start a word. Each grant is an integer
from 1 through 2,147,483,647. You decide when to resume and how many
steps to grant each time.

```js
import { form } from "@formic.id/compiler";

const app = await form("def square ( dup * )", {}, { manual: true });
let r = await app.resume(100);
while (!r.done) r = await app.resume(50);

r = await app.invoke("square", [7], 1);
while (!r.done) r = await app.resume(2);
console.log(r.value); // 49
```

Each operation awaits host callbacks and returns the steps used in that
slice. `{ done: false, steps }` means execution has paused until you resume
it. `{ done: true, steps, value }` gives the result, or `undefined` for
startup. To abandon a paused named call, use `await app.cancel()`. Form
restores the previous definitions. Host side effects persist.

Manual mode has no default total step limit. Explicit `startupSteps` and
`steps` remain hard limits across all slices of startup or a named call.
With `timeoutMs`, each slice gets its own deadline. Time spent waiting for
host callbacks counts. The timer stops between slices. Close the timed
controller with `app.close()` when finished.

## General programs

Without a signature the CLI tries typed compilation first. Both factorial
and recursive Fibonacci use that path. The [sum example](../src/examples/sum.stor)
reads a limit from JSON, sums the squares from zero up to that limit
and returns a map. The arithmetic and loop run in Wasm locals.

```sh
pnpm compile src/examples/sum.stor wasm/sum.wasm
pnpm exec node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import createVM from "./wat/runtime.js";

const vm = await createVM(readFileSync("wasm/sum.wasm"));
const [status, error] = JSON.parse(vm.runCompiled());
if (status[1] !== "HALT") throw Error(error[1] ?? status[1]);
console.log(vm.compiledStack()); // [ { 'sum #u64 333283335000 } ]
JS
```

In JavaScript, `await compile.program(source, loadRuntime)` returns
`{ bytes, resultKind, nativeRegions? }`. The loader returns the matching `wasm/runtime.wasm`
bytes, synchronously or in a promise. It is called only if typed compilation
reports a diagnostic, or when `link: true` explicitly requests a linked
module. A zero result kind selects the linked calling convention
above. For a linked module, `nativeRegions` counts the stretches of scalar
code emitted directly into `run`. To force every operation through STORM,
use `compile.dynamic(source, runtimeBytes)`. This returns the bytes directly.
Pass `{ mixed: true }` as a third argument to keep STORM linked while
compiling eligible regions to native Wasm. The embedding loader uses this
mode so scripts can use the page’s host bindings.

For a host that schedules work in batches, pass `{ suspend: true }`.
After the generated calls, `vm.runCompiled()` returns `null` and leaves
the remaining stream for `vm.advance(0, stepBudget)`. Check `vm.status()`
against the runtime exports `RUNNING`, `YIELDED`, `HALT` and `FAULT`.
This also applies when a mixed program
hands control back to STORM after a failed guard.

At build time [the linker](dynamic.mjs) records function indices and section
offsets from an optimized copy of STORM. The compiler holds the compacted
STORK source, so the `runtime.wasm` template needs no second copy. At
compile time [the emitter](dynamic.wat) replaces the template's `run` body
and adds the program source to a passive data segment. By default it
includes STORK and loads it before the program on each run. With
`stork: false`, the linked module omits the library entirely. Keeping an
actual instruction stream lets `literal`, `<stream` and `become` observe or
change the rest of the program.

[Mixed compilation](mixed.wat) follows known definitions and balanced
scopes at the top level. It finds sequences of scalar operations, branches
and loops whose input and output types it can prove. For instance, after
`json> 'limit get >u32`, the top value has a checked U32 type. Wasm reads
it once, runs the loop using locals and returns the sum to STORM. The
stack beneath the inputs stays in the VM. An unknown call or a possible
rewrite of the stream ends this analysis.

The generated code checks host bindings, the pending stream and the input
kind. It only removes instructions after the native code succeeds. On a
failed check, zero integer divisor or negative integer exponent, STORM
continues from the original stream, preserving any fault and its location.
Native code counts the executed instructions on the selected path.
[The build](charges.mjs) measures the cost of the STORK loop definitions
using the runtime it will link.

Other top-level instructions compile to direct calls. There are separate
[entry points](dynamic-runtime.wat) for literals, numeric operations,
other primitives and fused stack operations like `swap`. They check the
live instruction and binding. A different definition, an unknown word or
a runtime quotation goes through STORM's evaluator. STORM also runs any
remaining instructions, preserving faults, explicit halts and yields.

The linked module exports `run()`, returning a string Form pointer like
`result(0)`. [createVM](../wat/runtime.js) supplies `host.pow`, `host.word`,
`host.parseFloat` and `host.formatFloat`. Its `runCompiled()` reads the SAP
result as JSON text and `compiledStack()` prints the data stack as STOR.
Bind any host words before running. For another run with bindings,
call `vm.init()` and bind them again. To resume after a yield, use
`vm.advance(0, steps)`.

## Typed programs

`compile(source, signature = {})` requires a known final stack of up to
1,000 values. The [API](index.d.mts) returns `{ bytes, resultKind }`.
Pass `bytes` to `form` for a callable function. The `resultKind` field
is useful for inspecting the output. The [Form kind codes](../src/stork.stor)
follow stack order, with the top value last. The linked runtime has its
own marker, `resultKind === 0`.

For example, this program returns the sum of squares and the sample count.

```js
import { getCompiler, form } from "@formic.id/compiler";

const compile = await getCompiler();
const sampleTypes = { xs: "f64[]" };
const sum = compile(`
  def square ( dup * )
  #f64 0 xs size >u32 [ xs i get square + ] each-index
  xs size
`, sampleTypes);
const stats = await form(sum.bytes);
console.log(sum.resultKind); // [48, 33] (F64, I32)
console.log(stats([3, 4]));  // [25, 2]
```

### Inputs and operations

The signature maps names to `bool`, `i8`, `i16`, `i32`, `i64`, `u8`, `u16`,
`u32`, `u64`, `f16`, `f32`, `f64`, or read-only vectors `f64[]`, `u32[]`, `str[]`.
The function checks input names, types and integer ranges. Use BigInt
for 64-bit integers outside JavaScript's safe range. Numeric vectors accept
ordinary arrays or the corresponding `Float64Array` or `Uint32Array`.

- Numbers of the same kind support `+`, `-`, `*`, `/`, `<`, `<=`, `=`, `>` and
  `>=`. [Integers](integer.wat) wrap at their declared width. Integer
  division truncates toward zero. `%` gives the remainder and `/%` leaves the
  quotient followed by the remainder. Integer `^` requires a nonnegative exponent.
- [F16](half.wat) uses an f64 register. Inputs, conversions and arithmetic
  results round directly to binary16, with ties to even. This keeps
  subnormals and signed zero and avoids double rounding through f32.
- Integers and booleans support `&`, `|`, `!` and `=`. Shift counts for
  `<<` and `>>` can have any integer kind and wrap modulo the value's width.
  Signed right shifts preserve the sign.
- `kind` produces a U8 code. [`cast`](cast.wat) takes a statically known U8
  target, including the codes used by `>u32`, `>f64` and the other typed
  numeric conversions. Narrowing an integer preserves its low bits. Float
  conversions to integers truncate, saturate at the destination bounds and
  map NaN to zero. Booleans convert to zero or one. Only a boolean can cast
  to Bool.
- The compiler handles `pick` and `roll` with literal U8 depths, `drop` and
  derived words such as `dup`, `swap` and `rot` on its own stack.

### Definitions and control flow

[`def`](words.wat) binds the next name and form at top level or in a map
entered in the current quotation. Balance `enter` and `leave` in each
quotation. Words resolve names in the scopes active at the call site.
The compiler reserves STORK names when the library is enabled and
inlines immediate quotations.
[Static quotations](quotations.wat) can be assembled with `literal`,
`lpush`, `rpush`, `lpop`, `rpop`, `set` and `+`, then used by `eval`,
`dip` or `cond`. A quotation can refer to values computed at runtime.

A [directly recursive word](recursion.wat) can become a private Wasm
function when it consumes one scalar and returns one of the same kind.
Recursive calls must be conditional and preserve the scope. The compiler
forwards declared inputs and leaves the caller's other values in place.
Recursion uses the engine's Wasm call stack.

Both arms of `if` must leave the same stack height and kinds. Loops must
carry the same stack height and kinds from one iteration to the next.
All conditions take `#t` or `#f`.

- `while` runs a test that preserves its operands and adds a boolean.
- `do-while` runs the body once and repeats while its extra result is `#t`.
- `each-index` takes a U32 limit and a quotation. Inside the quotation,
  `i` runs from zero up to the limit, exclusive. Nested loops restore the
  outer bindings of `i`, `limit` and `body`.
- `each` and `map` unroll literal vectors and loop over typed vector inputs.
  `each-kv` visits a literal map's keys and values in insertion order.
  A loop over input data must keep its stack shape. A mapped input
  vector produces one F64 per element.

### Collections and limits

[`get` and `has`](access.wat) accept any integer width for vector indices.
For strings taken from `str[]`, indices address UTF-8 bytes and `get`
returns a U8. `size` returns an I32 element count or string byte length.
For numbers, `size` returns the byte width as a U8. The compiler resolves
literal vector and map lookups with known keys at compile time, including
nested lookups such as `[ { #u8 1 #u32 42 } ] #u8 0 get #u8 1 get`.

A typed program can build several collections, keep them as temporaries or
return them together. Start with `[ ]` and append F64 values with `rpush`,
or start with `{ }` and use `set`, `get` and `has` with U32 values. Each
map takes either U32 keys or Str keys from an input vector.

The compiler updates a collection in place when it has a single owner.
If another stack slot still holds the old version, the first write makes
a copy. For example, `[ ] #f64 1 rpush dup #f64 2 rpush` returns both
`[1]` and `[1, 2]`. Both arms of a branch must agree on which storage
each stack slot refers to, and each loop must preserve that assignment.
Use linked STORM for programs that change it or capture shared writable
collections inside quotations.

Literal and statically mapped vectors can return booleans or numbers of
any one kind. Intermediate static vectors can hold different kinds.

Use the [linked runtime](#general-programs) for mutual recursion, continuations,
host calls, floating-point powers, dynamic code or cast targets, changes
to a caller's scope or variable stack shapes. A missing literal key or
invalid literal index in `get` produces a compiler diagnostic. Failed
runtime lookups, integer division by zero and negative integer exponents
trap in Wasm. Running out of collection space also traps for callers
that set a fixed capacity. Use [`timeoutMs`](#resource-limits) to limit
compiled loops. The [playground](../src/toy-compiler.ts) runs them in a disposable worker.

## Linking an application

[Life](../public/life.stor) uses both compilation paths in one module.

```sh
pnpm build:compiler
pnpm compile public/life.stor wasm/life.wasm
```

The [CLI](compile.mjs) recognizes a leading `#c { form-application #u8 1 ... }`
comment. The interpreter skips it. The [reader](application.mjs) reads the
map as data and resolves paths relative to the source file. The CLI strips
the declaration before compiling. Only this build path needs Binaryen,
which the repository includes and package consumers install separately.

- `target worker` selects a suspended event loop with a small set of VM exports.
- `bindings` names a WAT module. `words` maps its native exports to U8 argument counts.
- `library` names the shared STOR source. Each entry in `kernels` adds a
  `run` vector of word names to this source. Its `inputs` map gives parameter
  names and types in call order. Quote vector types such as `"u32[]"`.

[`compileApplication`](bundle.mjs) compiles the event loop and
[the tally and the transition rule](../src/life-step.stor).
The tally takes a vector of live indices and uses a U32 map
for the scores. When `get-or + set` reads and writes the same map and
key, the compiler combines those operations into one table lookup.

The compiler embeds STORM and STORK in the event loop module with
`suspend: true`. Binaryen merges the [bindings](../src/life.wat) and the
typed functions into that module so all functions share STORM's memory.
The `form.words` custom section lists each linked
word and its arity. The host reserves the first binding slots for
them. The generated dispatcher calls those functions directly in Wasm.
Their argument is the address of the first stack slot. The result is a
Form pointer, zero for no result or −1 to yield.

Life suspends after the generated top-level calls. Its worker resumes
the remaining stream in batches with `advance`. Each generation makes
one call to `canvas.present` with the preview and counters. The page
loads only `life.wasm` and needs no compiler or additional VM download.

The [worker](../src/canvas-worker.ts) uses [`createFrames`](../wat/frames.js).
It takes linked worker bytes and an output name such as `"canvas.present"`.
The returned function accepts one JSON event of at most 508 UTF-8 bytes.
Omit it or pass `null` to advance without input. Await each call before
starting the next one. Each result is an independent, transferable
`Uint32Array`. The native output passes a U32 data pointer and element
count followed by header fields. The adapter puts the fields first in the
returned array and copies the data immediately after them.

`createFrames(bytes, { output, batchSize, steps, maxMemoryBytes })` can
limit [Wasm memory](#resource-limits) and the interpreter steps per frame.
`batchSize` controls how often the worker yields to the event loop.
`steps` covers every batch in one frame, including program initialization
in the first frame after STORK. Rebuild older worker modules to use it.
Exceeding the budget stops the frame loop. Native kernels run outside the
step count. For a wall-clock deadline, terminate the worker from the host.

To control execution within a frame, grant steps to the returned function.
Pass the event only once, at the beginning of the frame.

```js
let frame = await next.step(100, event);
while (!frame.done) frame = await next.step(250);
draw(frame.value);
```

Each result includes the number of steps used in that slice. Calling
`next()` also finishes a partial frame. The per-frame limit spans all slices.

## Pixel shaders

[Picture](../picture.html) and [Concert](../concert.html) compile every CPU
frame's pixel program with [the shader target](shader.wat). The worker
reuses the module until the source or slider values change. Use
**Download shader.wasm** to run a shader independently, or build one
with `compile.shader(source)`. The latter accepts a pixel expression
that leaves three F64 channels on the stack. The [worker](../src/picture/wasm.ts)
adds the picture library, slider values and optional music bindings.

```js
const bytes = compile.shader("x abs y abs t cos");
const { instance } = await WebAssembly.instantiate(bytes, { math: Math });
const { memory, run } = instance.exports;
const width = 640, height = 480;
const size = width * height * 4;
const pages = Math.ceil((1120 + size - memory.buffer.byteLength) / 65536);
if (pages > 0) memory.grow(pages);
run(width, height, 0.75, 0, height);
const pixels = new Uint8ClampedArray(memory.buffer, 1120, size);
```

The [rasterizer](raster.wat) imports `math.sin`, `math.cos`, `math.atan2`
and `math.log`. Its exported `run(width, height, seconds, firstRow, endRow)`
draws rows in the half-open interval [firstRow, endRow) of a positive-sized
frame. Allocate enough memory for the entire frame. Bytes 0–95 hold
[twelve F64 music inputs](../src/picture/signals.ts) in order, followed by
128 F64 frequency bins at byte 96. They start at zero. The top-left pixel
begins at byte 1120 and rows are contiguous RGBA with alpha 255. Nonfinite
color channels trap. The module needs no STORM instance.

## How it works

The compiler and interpreter share the [reader](../wat/stor.wat) at
[build time](build.mjs). Binaryen drops the interpreter entry points from
the compiler. The compiler's only import is `host.parseFloat`, shared with
the interpreter. The library comes from [stork.stor](../src/stork.stor).
Rebuild the compiler after editing STORK or the shared WAT files.

The compiler stores constants, references to Wasm locals and static
quotations on an abstract stack. At a loop it gives each live value a
local. On the back edge it reads all changed values before assigning their
destinations, so a swap cannot clobber either input. [The emitter](emit.wat)
writes standard Wasm sections. The [linker](link.mjs) orders the
[vector](vector.wat) and [map](map.wat) helpers by dependency. The emitter
copies through the last helper the program calls. Scalar arithmetic needs
only `run` and `memory`.

### Typed calling convention

This section describes the raw Wasm exports. The JavaScript `form` and
`compileFunction` APIs handle the following details automatically.

The `form.signature` custom section starts with a one-byte version,
currently 1. Each input in declaration order contributes one type byte
and a NUL-terminated UTF-8 name. A zero type byte ends the inputs. The
remaining bytes are result kinds in stack order. Keep this section when
optimizing or distributing a module so JavaScript can load it with
`form(bytes)`. Preserve `form.scratch` too when present. The
[loader](index.mjs) maps the type bytes to Form types.

`run(out, capacity, ...args)` takes two i32 parameters for scratch storage,
then one argument per declared input in signature order. Each result uses
its native Wasm type. Booleans use i32 zero or one. Integers through 32 bits
use i32 with narrow values sign- or zero-extended. The remaining scalar
types use i64, f32 or f64. The [host adapter](io.mjs) decodes signed Wasm
bit patterns for U32 and U64 and returns both 64-bit integer kinds as BigInt.

Collection arguments and results are i32 byte offsets in the exported
memory. Use little-endian fields, keep inputs and scratch storage disjoint
and grow memory before calling `run` if necessary. Input vectors start with
a U32 length and four padding bytes, then F64s, U32s or U32 string pointers.
Each string starts with its U32 byte length followed by UTF-8 bytes.

The `form.scratch` custom section contains one byte per writable region,
including temporaries and copies. If absent, pass zero for `out` and
`capacity`. Otherwise align `out` to eight bytes, then reserve the sum
of the following sizes. All regions use the same capacity.

| Byte | Layout | Bytes to reserve |
| --- | --- | --- |
| 11 | U32 length, U32 element kind (zero means F64), then `capacity` eight-byte slots | `8 + 8 * capacity` |
| 12 | U32 count, then `capacity` pairs of U32 key and value, then `capacity` U32 hash buckets | `8 + 12 * capacity` |

Vector slots hold a float as f64, a 64-bit integer as i64, or a boolean
or smaller integer in the low i32.

If any region holds a map, capacity must be a positive power of two.
Four spare bytes per map allow the module to round each region's start
down to eight-byte alignment. Map pairs follow insertion order. On return,
bit 31 of the count marks U32 keys. Otherwise the keys are pointers to
input strings. Read each collection at its returned offset. Several
results can refer to the same region.

Typed function calls allocate scratch storage automatically. If a builder
runs out of room, the adapter grows storage and retries. Typed calculations
have no host callbacks, so a retry cannot repeat a host action.

The playground’s internal [adapter](io.mjs) reads the section and allocates storage in `prepare`. Pass
`{ capacity: n }` as its second argument to specify the number of elements
or distinct keys. It rounds map capacity up to a power of two. Decode
collection results before the next run. Vectors become arrays and maps
become objects with string property names. Calling `prepare` again
replaces the inputs.

## npm releases

The website's root package stays private. Run `pnpm install --frozen-lockfile`
at the root, then pack the package you want to test.

| Package | Manifest | Build and test | Release tag |
| --- | --- | --- | --- |
| `@formic.id/compiler` | [compiler/npm](npm/package.json) | `pnpm pack:compiler` | `compiler-v<version>` |
| `@formic.id/storm` | [wat/npm](../wat/npm/package.json) | `pnpm pack:storm` | `storm-v<version>` |

Both commands install the archive in an empty directory offline and test its
public API. Find the tested archive in `wasm/formic.id-<package>-<version>.tgz`.
Run [Publish Form packages](../.github/workflows/publish-npm.yml) manually
to build a review artifact in GitHub Actions. Only a tag matching the
selected package's version publishes that archive to npm with provenance.

1. Confirm publish access to the `@formic.id` scope. If the package has
   no npm settings yet, run the workflow manually, download and unzip its
   artifact, and review the archive with `npm publish ./formic.id-compiler-0.0.1.tgz --access public --dry-run`.
   When ready for the first public release, run the same command without
   `--dry-run` from an authenticated npm session.
2. In the package settings on npmjs.com, add a
   [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for
   GitHub Actions. Use owner `pcarrier`, repository `forms`, workflow
   `publish-npm.yml`, no environment, and allow direct `npm publish`.
   Only the publish job requests an OIDC token. No npm token is stored in
   GitHub. Configure trust close to the first automated release so the
   initial validation window stays open.
3. For each new release, bump `version` in the relevant manifest,
   commit it, and push the matching tag. For version `0.0.2`, for example,
   push `compiler-v0.0.2` or `storm-v0.0.2`. The publish job downloads the tested tarball
   and runs no package scripts.

## Check and measure

```sh
pnpm test:compiler
pnpm bench:compiler
```

The benchmark runs the original [audio](../benchmarks/vms/tones.stor) and
[histogram](../benchmarks/vms/words.stor) sources. It alternates execution
order and reports the median of 120 single-job runs after 30 warmups.
It checks each result outside the timer using independent Fourier sums
and word counts. Inputs are already loaded. Compilation, instantiation
and output decoding are excluded. Compilation is measured separately on
a reusable compiler instance. The compiled programs use flat typed
buffers and reuse output storage, while STORM uses general Form values.

[The STORK comparison](stork.test.mjs) runs every case in the VM suite
through automatic compilation. It compares typed stacks, checks traps
and compares full VM snapshots for linked programs.

The mixed benchmark uses the [sum example](../src/examples/sum.stor) to
compare two linked modules. Both parse the same JSON and return the same
map. One uses STORM for every operation, the other compiles the loop into
`run`. Timing includes the entire `runCompiled()` call on an existing
instance, including VM initialization, STORK, source parsing and the
returned SAP text. It excludes compilation, instantiation and validation
of the result.

The manual stepping benchmark reports runs per second for automatic
execution and three step grants on the same linked Wasm. The startup
case opens a fresh session on a precompiled module and passes the sum
to a host callback. The named-call case reuses a session and sums the
indices from 0 to 999. After six warmup batches, the benchmark takes
the median of 20 batches of five startups or 100 calls. It includes
JavaScript calls, immediate resumes and a result check per run. Neither
case uses a worker or adds delays between grants.
