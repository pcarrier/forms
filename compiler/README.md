# Form to WebAssembly

[The compiler](compile.wat) is a separate WebAssembly module written in WAT.
It reads STOR and emits a Wasm binary directly. A standalone program
exports `run` and `memory` and has no imports. It runs without STORM,
the compiler, Binaryen or JavaScript. The [pixel shader](#pixel-shaders)
target also includes a rasterizer and imports four math functions.

## Try it

Run from the repository root with Node 24 and the project's dependencies
installed. The first command builds the compiler alone.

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

## Supported programs

The compiler expects a single result and a fixed input signature. It accepts
booleans, signed and unsigned 8/16/32/64-bit integers, F32 and F64 scalars,
and read-only vectors of F64s or strings. Use `bool`, `i8`, `u16`, `f32`,
`f64[]`, `str[]`, etc. as input types. The host checks input ranges.
Use BigInt for 64-bit values outside JavaScript's safe integer range.

- Numeric `+`, `-`, `*`, floating-point `/`, and comparisons `<`, `<=`, `=`
  require matching input kinds. Narrow arithmetic wraps at its declared width.
  Booleans support `&`, `|` and `!`.
- Literal U8 `pick` and `roll` and the STORK words built on them rearrange
  the compiler's stack. No runtime stack operations survive.
- Static maps can define words with balanced `enter` and `leave`. The
  compiler inlines immediate quotations and supports `eval` of known vectors.
  It reserves STORK names. It lowers the library's `while` to a Wasm loop.
  Its test must preserve the operands and add a boolean. Its body must
  preserve stack height and types. Both arms of `if` must agree on their
  result stack. Branches may change the height.
- `get` reads vectors by U32 index. The result can be a scalar, a single
  F64 vector built with `rpush`, or a single Str-to-U32 map built with
  `has`, `get` and `set`. Updates require exclusive ownership of the output.
  The compiler rejects writes that would change a live earlier version.

This is an experimental subset for trusted source. Unsupported operations
such as continuations, runtime code construction, recursion and host calls
fail compilation. Bounds errors, missing keys and exhausted output capacity
trap at runtime. Compiled loops have no step budget or debugger. Use STORM
for interactive stepping or general Form programs.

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

### Calling convention

`run(out, capacity, ...args)` receives an eight-byte-aligned output address,
a capacity in elements and one argument per declared input in order.
Scalars use their Wasm types. Booleans and integers up to 32 bits use
i32. Supply narrow values already sign- or zero-extended. Scalar results
use the same conventions. For scalar-only programs pass zero for both
output arguments. The [host adapter](io.mjs) handles allocation and decoding.

Collections use byte offsets into the module's memory. Use disjoint input
and output storage, and grow memory before calling `run` if needed.

- A vector has a U32 length, four padding bytes, then F64s or U32 string
  pointers. Each string starts with its U32 byte length followed by UTF-8.
- Vector outputs need `8 + capacity * 8` bytes. A map needs a power-of-two
  capacity and `4 + capacity * 12` bytes. It stores a U32 count, space for
  insertion-ordered pairs of string pointers and U32 values, then a hash
  table. Keys borrow the original strings.
- Collection results return the output address. Read them before another
  run. Each call to `prepare` replaces the previous inputs. Set the optional
  second argument to `{ capacity: n }` to reserve a larger output.

## Check and measure

```sh
node wat/build.mjs
node --test compiler/test.mjs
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
