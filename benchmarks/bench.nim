# From the repository root: nim r -d:release --path:src benchmarks/bench.nim
import std/[algorithm, deques, monotimes, strutils, times], best, form, sap, stor, storm

const examples = staticRead("../src/examples.ts")
const stork = staticRead("../src/stork.stor")
let prelude = stork.parse.parse[0]

template measure(label: string, iterations: int, body: untyped) =
  block:
    var samples: array[7, int64]
    body # Warm up before timing.
    for sample in samples.mitems:
      let start = getMonoTime()
      for i in 0 ..< iterations:
        body
      sample = (getMonoTime() - start).inNanoseconds
    samples.sort()
    echo label, " median: ", samples[3].float / iterations.float / 1000, " us"

proc benchmark(name: string, iterations: int, expected: uint64) =
  # Read the playground's literal programs once, outside the timed loop.
  let marker = name & ": `"
  let start = examples.find(marker)
  doAssert start >= 0, "Missing example: " & name
  let first = start + marker.len
  let program = examples[first ..< examples.find('`', first)].parse.parse[0]
  var vm = initVM()
  vm.addr.stream_in(prelude)
  vm.addr.advance()
  measure(name, iterations):
    vm.data.clear
    vm.addr.tuck_in(program)
    vm.addr.advance()
    doAssert vm.status == HALT, vm.fault
    doAssert vm.data.len == 1 and vm.data[0].u64 == expected

  if name == "fibonacci":
    let stacks = [vm.contexts.reform, vm.data.reform, vm.stream.reform].reform
    let bytes = stacks.sap.len
    measure("SAP stacks", 2000):
      doAssert stacks.sap.len == bytes

benchmark("factorial", 200, 2432902008176640000'u64)
benchmark("fibonacci", 1, 75025'u64)

let pushes = ("[ ] " & "#u8 1 %24 ".repeat(4000)).parse.parse[0]
var vm = initVM()
measure("build a 4000-element vector", 5):
  vm.data.clear
  vm.addr.stream_in(pushes)
  vm.addr.advance()
  doAssert vm.status == HALT and vm.data.len == 1 and vm.data[0].vec.len == 4000
