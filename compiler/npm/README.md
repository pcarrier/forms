# Form compiler

Compile [Form](https://formic.id/) to WebAssembly from Node.js or a browser
bundler. The package includes the compiler, the STORK standard library and
the matching STORM runtime. Only the optional worker application linker
needs a separate dependency, `binaryen@134.0.0`.

```sh
pnpm add @formic.id/compiler
```

## Compile a file

With pnpm you can run the compiler without adding a dependency.

```sh
echo 'x dup *' > square.stor
pnpx @formic.id/compiler square.stor square.wasm x=u32
```

Or use the installed `formc` command with npm.

```sh
echo '#u32 6 #u32 7 *' > answer.stor
npx formc answer.stor answer.wasm
```

For a typed input, put `x dup *` in `square.stor` and run
`npx formc square.stor square.wasm x=f64`. The command prints the
result kind or reports that it linked STORM.

## Compile a program

```js
import { compileProgram } from "@formic.id/compiler";

const { bytes } = await compileProgram("#u32 6 #u32 7 *");
const { instance } = await WebAssembly.instantiate(bytes);
console.log(instance.exports.run(0, 0)); // 42
```

Save `bytes` as a standalone `.wasm` file. This program has no imports.
The two zeroes tell `run` that it needs no scratch space for collections.

STORK supplies names such as `*` and `dup`. To provide your own vocabulary,
run `npx formc --no-stork in.stor out.wasm` or pass `{ stork: false }` to
`compileProgram`. The same multiplication becomes
`await compileProgram("#u32 6 #u32 7 %66", { stork: false })`.
Linked programs then start without STORK and omit its bytes.

## Pass inputs from JavaScript

```js
import { compileFunction } from "@formic.id/compiler";

const square = await compileFunction("x dup *", { x: "f64" });
console.log(square({ x: 7 })); // 49

const squares = await compileFunction("xs [ dup * ] map", { xs: "f64[]" });
const values = squares({ xs: Float64Array.of(2, 3) });
console.log(values); // Float64Array [4, 9]
console.log(squares({ xs: values })); // Float64Array [16, 81]
```

The function returns a single value or an array of stack results in order.
Numeric vectors become typed arrays (F16 and F32 use `Float32Array`).
Boolean vectors become arrays of booleans. Maps become JavaScript
`Map` instances with the original number or string keys. You can keep
the results across calls. Pass `{ capacity: n }` as a second argument
to reserve space for larger collections.

For saved modules use `instantiate(bytes, signature, resultKind).call(inputs)`.
For repeated runs with the same inputs, `prepare` keeps the inputs in Wasm
and returns `run` and `read`. Save the signature and result kind alongside
the Wasm file.
Typed compilation throws if it cannot determine the stack shape.

## Keep a session and call JavaScript

```js
import { createSession } from "@formic.id/compiler";

const game = await createSession(`
  def score #f64 0
  def award ( bonus score + dup [ def score ] swap rpush eval )
`, { words: { bonus: points => points * 2 } });

console.log(game.call("award", 3)); // 6
console.log(game.call("award", 4)); // 14
console.log(game.call("score"));    // 14
```

Pass source or precompiled `--link` bytes. Each synchronous call executes
one named word on a fresh stack with the same definitions. JavaScript
functions take their declared parameters in stack order. Return a value
to push it or return `undefined` for no result. Numbers become F64,
`Uint8Array` becomes binary data and maps return as JavaScript `Map` objects.
Results are independent of later calls. The default interpreter budget is
one million steps per call, configurable with `steps`.

For applications like [Life](https://formic.id/life), `createFrames` wraps
a compiled worker module in an async function. Await each frame before
sending another event. See the [interop guide](https://github.com/pcarrier/forms/tree/main/compiler#javascript-interop)
for value conversions and the worker input and output format.

## Run a dynamic program

`compileProgram` tries typed compilation first. When a program needs
STORM, it links the runtime into the output and returns `resultKind: 0`.
Use `createVM(bytes)` to provide the four host imports. Bind any custom
words before calling `runCompiled()`.

```js
import { compileProgram, createVM, bindWords, HALT } from "@formic.id/compiler";

const { bytes } = await compileProgram("input json> [ dup * ] map");
const vm = await createVM(bytes);
bindWords(vm, { input: [0, () => "[3,4]"] });
vm.runCompiled();
if (vm.status() !== HALT) throw Error(vm.error() || "Program suspended");
console.log(vm.compiledStack()); // [ [ #i64 9 #i64 16 ] ]
```

For a file of definitions that JavaScript will call later, use
`pnpx @formic.id/compiler --link hello.stor hello.wasm` or
`compileProgram(source, { link: true })`. This keeps STORM and the definitions
in the output. The [compiler guide](https://formic.id/#link) shows how
to pass the resulting bytes to `createSession`. The [HTML example](https://formic.id/#precompiled)
uses the same file with `runWasm`.

Compare `vm.status()` with the exported constants `RUNNING`, `FAULT`,
`HALT` and `YIELDED`. Return `YIELD` from a binding to pause the VM.
When the status is `YIELDED`, await the pending work in JavaScript and
call `vm.advance(0, stepBudget)` to continue.

Browser bundlers must resolve `new URL(..., import.meta.url)` for Wasm
assets. To supply the bytes yourself, use `createCompiler(compilerBytes)`
and `await compile.program(source, () => runtimeBytes)`. The package
exports `./compiler.wasm` and `./runtime.wasm` for these loaders. To link
STORM even when the whole program could compile to a typed module, use
`compile.dynamic(source, runtimeBytes, { mixed: true })`. It returns
the Wasm bytes directly. For a host that runs in batches, add
`suspend: true` to the options. Then `vm.runCompiled()` returns `null`
after the generated calls and `vm.advance(0, stepBudget)` resumes the
remaining instructions.

See the [compiler guide](https://github.com/pcarrier/forms/tree/main/compiler)
for supported types, pixel shaders and the Wasm calling conventions.
Compiled loops have no execution budget. Run untrusted code in a worker
you can terminate.
