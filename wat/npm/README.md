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
or set the interpreter budget per method call (`steps`, default 1,000,000).

## Run saved WebAssembly

Pass bytes or a fetch response to `form`. A linked program opens a
session. A typed module loads as a function.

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
frame before sending another event.

Custom loaders can import the assets at `@formic.id/storm/storm.wasm`
and `@formic.id/storm/stork.stor`.
