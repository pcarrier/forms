# STORM

Run [Form](https://formic.id/) in Node.js or a browser bundle. This
package includes the STORM virtual machine and the STORK standard library.

```sh
pnpm add @formic.id/storm
```

## Call Form from JavaScript

```js
import { form } from "@formic.id/storm";

const source = 'def greet ( "Hello, " swap upper + )';
const words = { upper: name => name.toUpperCase() };
const app = await form(source, words);
console.log(app.greet("Ada")); // Hello, ADA
```

`form` runs the source once. Each method starts with a fresh stack and
keeps the session's definitions. A method returns `undefined` for an empty
stack, a single value for one item or an array for several.

Each JavaScript callback takes one operand per declared parameter.
Returning `undefined` pushes nothing. Use `form.undef` for Form's `#u`
in either direction.

A callback can return a Promise. Await the result before calling another
word in the same session.

```js
import { readFile } from "node:fs/promises";
import { form } from "@formic.id/storm";

const app = await form("def fileSize ( readBytes size )", {
  readBytes: () => readFile("package.json"),
});
console.log(await app.fileSize()); // Byte count of package.json
```

In an [HTML page](https://formic.id/#embedding), `await form(words)`
runs inline and external `application/x-stor` scripts in document order.
Pass options after `words` to skip the standard library (`stork: false`)
or limit the program's resources.

If a method faults, runs out of steps, or calls a JavaScript function
that throws or rejects, the session restores the previous Form definitions.
This also applies if the result cannot be converted to JavaScript, for
example when a method returns a tagged value. JavaScript side effects persist.

## Limit a session

```js
import { form } from "@formic.id/storm";

const app = await form("def square ( dup * )", {}, {
  startupSteps: 10_000,
  steps: 1_000,
  maxMemoryBytes: 8 * 1024 * 1024,
  timeoutMs: 1_000,
});
try {
  console.log(await app.square(7)); // 49
} finally {
  app.close();
}
```

`startupSteps` limits initialization after STORK. `steps` limits each
named call and defaults to 1,000,000 outside manual mode. Waiting for
a callback preserves the remaining steps. With `startupSteps`, even linked programs start in
the interpreter. Rebuild older linked modules to use this option.
Typed functions reject both step options.

`maxMemoryBytes` caps the instance's Wasm memory in whole 64 KiB pages,
rounded down. JavaScript allocations are separate. For saved programs,
pass bytes or a response. A `WebAssembly.Module` already has its memory
layout. A Wasm trap closes the session.

`timeoutMs` runs the program in a dedicated worker. Startup and each call
get separate deadlines, excluding loading and compilation. Always await
timed calls and use `.close()` when done. A timeout rejects the operation
and terminates the worker. A host callback already in progress can continue.
These limits assume a trusted runtime and compiler. Only load Wasm you trust.

## Choose how many steps to run

`manual: true` returns a controller paused after STORK, before startup.

```js
import { form } from "@formic.id/storm";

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

## Run saved WebAssembly

Pass bytes or a fetch response to `form`. A linked program opens a
session. A typed module loads as a function.

Linked modules include their own STORM runtime. If you linked a module
with 0.0.1, rebuild it with `@formic.id/compiler` 0.0.2 or later so failed
result conversions also restore the previous definitions.

```js
import { form } from "@formic.id/storm";

const square = await form(fetch("square.wasm"));
console.log(square(7)); // 49
```

See [how to build square.wasm](https://formic.id/#pnpx). For
`compileFunction` or `form(source, words, { compiled: true })`, install
[@formic.id/compiler](https://www.npmjs.com/package/@formic.id/compiler).
It includes the same runtime.

For [worker applications](https://github.com/pcarrier/forms/tree/main/compiler#linking-an-application),
`createFrames` wraps a compiled module in an async function. Await each
frame before sending another event. Pass `maxMemoryBytes` to cap Wasm memory
or `steps` to limit a whole frame across batches. Rebuild older worker
modules for frame step limits.
To pause within a frame, use `let r = await next.step(100, event)` on the
returned function. While `!r.done`, resume with `r = await next.step(250)`.
The completed frame is in `r.value`.

Custom loaders can import the assets at `@formic.id/storm/storm.wasm`
and `@formic.id/storm/stork.stor`.
