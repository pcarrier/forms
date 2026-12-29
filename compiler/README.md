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

Run from the repository root with Node 24 and the project's dependencies
installed. Build the compiler and its matching runtime template together.

```sh
node compiler/build.mjs
node compiler/compile.mjs src/examples/factorial.stor wasm/factorial.wasm
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
const { instance } = await WebAssembly.instantiate(readFileSync("wasm/factorial.wasm"));
console.log(instance.exports.run(0, 0)); // 2432902008176640000n
JS
```

The [CLI](compile.mjs) takes a source file, an output file and optional
`name=type` arguments. With no arguments after the output file, it tries
typed compilation first and links STORM if needed. Declaring inputs
requires typed compilation. Give each input a distinct name in argument
order and quote vector types to keep the shell from expanding brackets.

```sh
node compiler/compile.mjs benchmarks/vms/tones.stor wasm/tones.wasm \
  'samples=f64[]' count=u32 'coefficients=f64[]' bands=u32
```

The CLI validates the module and prints its path, byte count and result
kind or list of kinds. Keep the signature and the reported kinds to use
the [JavaScript adapter](io.mjs) with the saved binary.

To compile and run the same audio program from JavaScript, create a compiler
once and reuse it across programs. Each program can run on multiple inputs.

```js
import { readFileSync } from "node:fs";
import { createCompiler, instantiate } from "./compiler/index.mjs";

const compile = createCompiler(readFileSync("wasm/compiler.wasm"));
const signature = { samples: "f64[]", count: "u32", coefficients: "f64[]", bands: "u32" };
const source = readFileSync("benchmarks/vms/tones.stor", "utf8");
const { bytes, resultKind } = compile(source, signature);
const program = instantiate(bytes, signature, resultKind);
const { run, read } = program.prepare({
  samples: [2, 1], count: 2, coefficients: [1, 0, -0.5], bands: 3,
});
console.log(read(run())); // [7, 5, 4]
```

## General programs

Without a signature the CLI tries typed compilation first. Both factorial
and recursive Fibonacci use that path. The [sum example](../src/examples/sum.stor)
reads a limit from JSON, sums the squares from zero up to that limit
and returns a map. The arithmetic and loop run in Wasm locals.

```sh
node compiler/compile.mjs src/examples/sum.stor wasm/sum.wasm
node --input-type=module <<'JS'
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
reports a diagnostic. A zero result kind selects the linked calling convention
above. For a linked module, `nativeRegions` counts the stretches of scalar
code emitted directly into `run`. To force every operation through STORM,
use `compile.dynamic(source, runtimeBytes)`. This returns the bytes directly.

At build time [the linker](dynamic.mjs) records function indices and section
offsets from an optimized copy of STORM. At compile time [the emitter](dynamic.wat)
replaces the template's `run` body and adds the source in a passive data
segment. Each run reads STORK and the source into a fresh VM. Keeping an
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
Pass both fields and the same signature to `instantiate`. The
[Form kind codes](../src/stork.stor) follow stack order, with the top
value last. The linked runtime has its own marker, `resultKind === 0`.

| Final stack | `resultKind` | `run()` in JavaScript | `read(run())` |
| --- | --- | --- | --- |
| Empty | `[]` | `undefined` | `[]` |
| One value | One numeric kind code | A number or BigInt | The decoded value |
| Several values | Array of kind codes | Array of raw results | Array of decoded values |

For example, this program returns the sum of squares and the sample count.
It uses the same `compile` and `instantiate` as the audio example.

```js
const sampleTypes = { xs: "f64[]" };
const sum = compile(`
  def square ( dup * )
  #f64 0 xs size >u32 [ xs i get square + ] each-index
  xs size
`, sampleTypes);
const stats = instantiate(sum.bytes, sampleTypes, sum.resultKind);
const job = stats.prepare({ xs: [3, 4] });
console.log(sum.resultKind);       // [48, 33] (F64, I32)
console.log(job.read(job.run()));  // [25, 2]
```

### Inputs and operations

The signature maps names to `bool`, `i8`, `i16`, `i32`, `i64`, `u8`, `u16`,
`u32`, `u64`, `f16`, `f32`, `f64`, or read-only vectors `f64[]`, `u32[]`, `str[]`.
`prepare` checks the supplied names, types and integer ranges. Use BigInt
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
The compiler reserves STORK names and inlines immediate quotations.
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
runtime lookups, integer division by zero, negative integer exponents and
exhausted collection capacity trap in Wasm. Compiled loops have no step
budget. The [playground](../src/toy-compiler.ts) runs them in a disposable worker.

## Linking an application

[Life](../public/life.stor) uses both compilation paths in one module.
The [build](build.mjs) compiles its event loop with STORM, then compiles
[the tally and the transition rule](../src/life-step.stor) as typed
functions. The tally takes a vector of live indices and uses a U32 map
for the scores. When `get-or + set` reads and writes the same map and
key, the compiler combines those operations into one table lookup.

The [linker](bundle.mjs) gives every function access to STORM's memory.
Binaryen merges the program, the [bindings](../src/life.wat) and the
typed functions. The `form.words` custom section lists each linked
word and its arity. The host reserves the first binding slots for
them. The generated dispatcher calls those functions directly in Wasm.
Their argument is the address of the first stack slot. The result is a
Form pointer, zero for no result or −1 to yield.

Life suspends after the generated top-level calls. Its worker resumes
the remaining stream in batches with `advance`. Each generation makes
one call to `canvas.present` with the preview and counters. The page
loads only `life.wasm` and needs no compiler or additional VM download.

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

The adapter reads the section and allocates storage in `prepare`. Pass
`{ capacity: n }` as its second argument to specify the number of elements
or distinct keys. It rounds map capacity up to a power of two. Decode
collection results before the next run. Vectors become arrays and maps
become objects with string property names. Calling `prepare` again
replaces the inputs.

## Check and measure

```sh
node wat/build.mjs
node compiler/build.mjs
node --test compiler/*.test.mjs compiler/test.mjs
node compiler/bench.mjs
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

The final benchmark uses the [sum example](../src/examples/sum.stor) to
compare two linked modules. Both parse the same JSON and return the same
map. One uses STORM for every operation, the other compiles the loop into
`run`. Timing includes the entire `runCompiled()` call on an existing
instance, including VM initialization, STORK, source parsing and the
returned SAP text. It excludes compilation, instantiation and validation
of the result.
