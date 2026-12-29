import createVM, { HALT } from "../wat/runtime.js";

// A native loop skips the STORK plumbing around its quotations. Measure
// that work against this build's STORK, including the final failed test.
// The emitter already counts the arguments, word lookup and quotation.
export async function loopCharges(bytes, library) {
  const vm = await createVM(bytes);
  const position = () => Number(JSON.parse(vm.displayVM(0))[2][1]);
  function run(source) {
    vm.recv(0, 0, source);
    vm.advance(0, 10000);
    if (vm.status() !== HALT) throw Error("Cannot measure STORK loop in " + source);
    return position();
  }
  function steps(source) {
    vm.init();
    const before = run(library);
    return run(source) - before;
  }
  const test = steps("#u32 0 dup #u32 0 <") - steps("#u32 0");
  const increment = steps("#u32 0 #u32 1 +") - steps("#u32 0");
  const measure = (name, source, args, body, first = 0) => {
    const start = steps(source(first));
    const initial = start - steps(args) - 2;
    const extra = steps(source(first + 1)) - start - body;
    return `(global $${name}Base i32 (i32.const ${initial - first * (body + extra)}))
            (global $${name}Step i32 (i32.const ${extra}))`;
  };
  return [
    measure("each", n => `#u32 ${n} [ ] each-index`, "#u32 0 [ ]", 0),
    measure("while", n => `#u32 0 [ dup #u32 ${n} < ] [ #u32 1 + ] while`,
      "#u32 0 dup #u32 0 < [ ] [ ]", increment + test),
    measure("do", n => `#u32 0 [ #u32 1 + dup #u32 ${n} < ] do-while`,
      "#u32 0 [ ]", increment + test, 1),
  ].join("\n");
}
