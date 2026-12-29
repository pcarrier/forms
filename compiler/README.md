# Form to WebAssembly

[The compiler](compile.wat) is a separate WebAssembly module written in WAT.
It reads STOR and emits a Wasm binary directly. The browser playground and
the command line choose between two outputs.

- A [typed module](#typed-programs) exports `run` and `memory`, has no imports
  and returns a single result.
- A [general module](#general-programs) links STORM into the program. It
  has four host imports and can leave any number of results.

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

Specify named inputs in argument order to compile the existing audio program.

```sh
node compiler/compile.mjs benchmarks/vms/tones.stor wasm/tones.wasm \
  'samples=f64[]' count=u32 'coefficients=f64[]' bands=u32
```

Alternatively, compile and run from JavaScript. Reuse a compiler for multiple
programs and a program for multiple inputs.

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

Without a signature the CLI tries typed compilation first. For example,
the factorial above uses the typed path. Recursive Fibonacci needs STORM.

```sh
node compiler/compile.mjs src/examples/fibonacci.stor wasm/fibonacci.wasm
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import createVM from "./wat/runtime.js";

const vm = await createVM(readFileSync("wasm/fibonacci.wasm"));
const [status, error] = JSON.parse(vm.runCompiled());
if (status[1] !== "HALT") throw Error(error[1] ?? status[1]);
console.log(vm.compiledStack()); // [ #u64 75025 ]
JS
```

In JavaScript, `await compile.program(source, loadRuntime)` returns
`{ bytes, resultKind }`. The loader returns the matching `wasm/runtime.wasm`
bytes, synchronously or in a promise. It is called only if typed compilation
reports a diagnostic. A zero result kind selects the linked calling convention
above. Use `compile.dynamic(source, runtimeBytes)` to request that binary
directly, for example to bind host words or inspect faults.

At build time [the linker](dynamic.mjs) records function indices and section
offsets from an optimized copy of STORM. At compile time [the emitter](dynamic.wat)
replaces the template's `run` body and adds the source in a passive data
segment. Each run reads STORK and the source into a fresh VM. Keeping an
actual instruction stream lets `literal`, `<stream` and `become` observe or
change the rest of the program.

Each top-level instruction compiles to a direct call. There are separate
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

Calling `compile(source, signature)` directly or declaring CLI inputs
requires a single result and a fixed input signature. This path accepts
booleans, signed and unsigned 8/16/32/64-bit integers, F32 and F64 scalars,
and read-only vectors of F64s, U32s or strings. Use `bool`, `i8`, `u16`, `f32`,
`f64[]`, `u32[]`, `str[]`, etc. as input types. The host checks input ranges.
Use BigInt for 64-bit values outside JavaScript's safe integer range.

- Numeric `+`, `-`, `*`, floating-point `/`, and comparisons `<`, `<=`, `=`
  require matching input kinds. Narrow arithmetic wraps at its declared width.
  U32 also supports `/`, `%` and `/%`. Booleans support `&`, `|` and `!`.
- Literal U8 `pick` and `roll` and the STORK words built on them rearrange
  the compiler's stack. No runtime stack operations survive.
- Static maps can define words with balanced `enter` and `leave`. The
  compiler inlines immediate quotations and supports `eval` of known vectors.
  It reserves STORK names. It lowers the library's `while` to a Wasm loop.
  Its test must preserve the operands and add a boolean. Its body must
  preserve stack height and types. Both arms of `if` must agree on their
  result stack. Branches may change the height.
- `get` reads vectors by U32 index. The result can be a scalar, a single
  F64 vector built with `rpush`, or a single map with Str or U32 keys and
  U32 values built with `has`, `get` and `set`. All accesses must agree
  on the key type. Updates require exclusive ownership of the output.
  The compiler rejects writes that would change a live earlier version.

The typed entry point rejects continuations, runtime code construction,
recursion and host calls. Bounds errors, missing keys, integer division by
zero and exhausted output capacity trap at runtime. Compiled loops have no
step budget. Run untrusted programs in a disposable worker as in the
[playground](../src/toy-compiler.ts).

[Life](../src/life.ts) uses `u32[]` for the live cells and a U32-to-U32
map for the sparse tally. It [compiles the same Form words](../src/life-step.stor)
that the debugger interprets. The worker precomputes the eighteen possible
transitions once and reuses the tally module's memory across frames.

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
writes standard Wasm sections and links the [vector](vector.wat) and
[map](map.wat) helpers assembled at build time. Output code includes
these helpers even in programs that use only scalars.

### Typed calling convention

`run(out, capacity, ...args)` receives an eight-byte-aligned output address,
a capacity in elements and one argument per declared input in order.
Scalars use their Wasm types. Booleans and integers up to 32 bits use
i32. Supply narrow values already sign- or zero-extended. Scalar results
use the same conventions. For scalar-only programs pass zero for both
output arguments. The [host adapter](io.mjs) handles allocation and decoding.

Collections use byte offsets into the module's memory. Use disjoint input
and output storage, and grow memory before calling `run` if needed.

- A vector has a U32 length, four padding bytes, then F64s, U32s or U32 string
  pointers. Each string starts with its U32 byte length followed by UTF-8.
- Vector outputs need `8 + capacity * 8` bytes. A map needs a power-of-two
  capacity and `4 + capacity * 12` bytes. It stores a U32 count, space for
  insertion-ordered pairs of keys and U32 values, then a hash table.
  Bit 31 of the count marks U32 keys. Otherwise keys point at the original
  input strings.
- Collection results return the output address. Read them before another
  run. Each call to `prepare` replaces the previous inputs. Set the optional
  second argument to `{ capacity: n }` to reserve a larger output.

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
