# Does sharing storage speed up STORM?

**Keep flat storage for ordinary programs.** Sharing helped when a program
repeatedly edited a large collection while keeping an alias. Life took 15%
longer and Beats took 38% longer. The four playground examples also slowed
down. For Stork's `map`, try the small [bulk copy change](bulk.patch) first.
At 4,096 elements it delivered 8.9× the current throughput. Sharing chunks
on top of that delivered another 1.27×. At 1,024 elements bulk copy alone won.

## What changed

The [baseline VM](https://github.com/pcarrier/forms/blob/9ab7239/wat/form.wat) already mutates unshared temporaries
in place. A second reference, even a short-lived one from `over`, marks a
collection shared. Editing it then copies the collection. This experiment
changes the representation in WebAssembly and runs the same STOR in all
three VMs. The normal build is untouched.

- **Stock** rebuilds shared vectors element by element, growing their ring
  buffers along the way. Maps already copy the entries and index in bulk.
- **Bulk** uses `memory.copy` for shared vectors with at least 32 elements,
  preserving capacity and the ring head. It still copies the whole backing
  store. Stack snapshots and `become` keep their original clone semantics.
- **Pages** adds [structural sharing](pages.patch) to Bulk. On the first
  shared edit with at least 512 bytes of backing storage, STORM divides
  the ring or ordered hash table into 128-byte chunks. A new version copies
  a directory of pointers and copies each chunk on its first write. The
  garbage collector follows shared chunks and clears their owner pointers.
  Growth returns to flat storage. The instruction stream stays flat.

This two-level prototype still copies a directory proportional to capacity.
It adds checks to common access paths, even when little storage can be shared.
It can also retain removed elements in partially drained vectors because the
collector traces whole chunks. The thresholds are experimental. The results
apply to this implementation on one Node/V8 host.

## Results

Times are milliseconds per run or Life frame. Each time is the median of
three fresh processes' medians. Ratios divide the corresponding times, so
values above 1 favor Pages. The last column gives the range of Stock/Pages
across those processes.

| Workload | Stock | Bulk | Pages | Stock/Pages | Bulk/Pages | Range |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| factorial | 0.0079 | 0.0080 | 0.0095 | 0.83× | 0.85× | 0.82–0.85 |
| prng | 0.0301 | 0.0303 | 0.0363 | 0.83× | 0.84× | 0.83–0.85 |
| fibonacci | 70.82 | 71.33 | 80.17 | 0.88× | 0.89× | 0.86–0.89 |
| fizzbuzz | 0.0388 | 0.0386 | 0.0450 | 0.86× | 0.86× | 0.85–0.87 |
| Life frame | 1.225 | 1.265 | 1.411 | 0.87× | 0.90× | 0.81–0.89 |
| Beats techno | 16.75 | 16.77 | 23.19 | 0.72× | 0.72× | 0.72–0.72 |
| Stork map 64 | 0.127 | 0.106 | 0.128 | 0.99× | 0.83× | 0.98–1.00 |
| Stork map 256 | 0.788 | 0.441 | 0.517 | 1.52× | 0.85× | 1.50–1.53 |
| Stork map 1024 | 7.488 | 2.005 | 2.129 | 3.52× | 0.94× | 3.47–3.53 |
| Stork map 4096 | 97.81 | 10.98 | 8.623 | 11.34× | 1.27× | 11.27–11.36 |
| vector fill | 1.314 | 1.325 | 1.526 | 0.86× | 0.87× | 0.86–0.88 |
| vector increment | 48.29 | 4.366 | 2.016 | 23.95× | 2.17× | 23.48–24.34 |
| vector history | 3.605 | 1.521 | 0.0381 | 94.66× | 39.93× | 84.21–96.05 |
| map fill | 1.372 | 1.370 | 1.566 | 0.88× | 0.87× | 0.77–0.88 |
| map increment | 12.27 | 12.23 | 2.667 | 4.60× | 4.59× | 4.19–4.73 |
| map history | 2.839 | 2.842 | 0.0673 | 42.18× | 42.22× | 40.48–43.12 |

### What the programs do

- The playground examples use their original sources. Life runs the default
  128 × 128 board through generations 3–52, including frame encoding and
  transfer to Node. Beats evaluates bar 0 of the techno notebook, including
  its internal `stor>` parsing. There is no DOM, audio or browser rendering.
- The [Stork](../../src/stork.stor) `map` word transforms a vector of ones
  with `[ #u8 1 + ]`. Its loop shares the vector and removes and appends
  elements. The size sweep shows when copying starts to dominate.
- The remaining programs are synthetic. Each starts with a 4,096-element
  vector or an ordered map with 4,096 existing keys. **Fill** sets each
  value to one, keeping the original and editing the new version in place.
  **Increment** reads through an alias before each write. This triggers a
  copy on each iteration even though only the first and last versions survive.
- **History** keeps all 257 versions live through 256 unrolled `dup … set`
  operations. The large ratios describe that short update loop alone.
  Automatic GC is timed. A forced collection and checks of each version's
  last changed and first unchanged values run afterward.

### Allocations

A separate [instrumented build](counters.patch) counted cumulative Wasm
allocation as the change in heap size plus bytes reclaimed. This excludes
GC scratch space. It does not measure peak or retained memory.

| Workload | Stock MB | Bulk MB | Pages MB | Automatic collections, Stock / Bulk / Pages |
| --- | ---: | ---: | ---: | ---: |
| Life, per frame | 0.659 | 0.659 | 0.659 | 7 / 7 / 7 over 50 frames |
| Beats techno | 2.04 | 1.92 | 1.85 | 0 / 0 / 0 |
| Stork map 4096 | 270.50 | 136.41 | 7.03 | 61 / 31 / 1 |
| Vector increment | 134.81 | 67.76 | 3.40 | 30 / 15 / 0 |
| Map increment | 269.09 | 269.09 | 9.75 | 57 / 57 / 2 |
| Vector history | 8.39 | 4.20 | 0.20 | 1 / 1 / 0 |
| Map history | 16.79 | 16.79 | 0.65 | 2 / 2 / 0 |

Life already builds its next board as a fresh map. The added access checks
have no allocation savings to offset them there. Beats saved about 9% of
allocation but never triggered a collection in any build.

## Reproduce

Run from the repository root with dependencies installed, Git, tar and Node 24.
The [driver](run.mjs) extracts revision `9ab7239` into a temporary directory,
applies the patches to that revision's WAT sources,
uses the normal Binaryen `-Oz` build and runs the VM tests and
[additional checks](check.mjs) for each build.

```sh
pnpm exec node benchmarks/persistent/run.mjs --raw
pnpm exec node benchmarks/persistent/run.mjs --stats
```

The timing run uses six warmups and twelve measured samples per workload
and build, cycling through all six build orders. Each sample resets the VM
and queues the same input before timing. Timings exclude compilation, host
input parsing, setup, debugger snapshots and verification. The driver
compares final VM snapshots or every Life frame byte for byte. `--raw` adds
the batch size and the three arrays of samples in Stock, Bulk, Pages order.

Measured on revision `9ab7239`, Linux x86-64, AMD Ryzen 9 7950X3D, Node
24.24.0, V8 13.6.233.17-node.66, Binaryen 134.0.0. The timing command ran
three times with `taskset -c 7`. The uninstrumented Wasm files were 15,611,
15,617 and 16,319 bytes respectively.
