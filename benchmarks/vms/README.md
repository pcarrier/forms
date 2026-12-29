# STORM and JSS

All STORM builds run the same Form programs with their own STORK libraries.
[JSS](https://github.com/indent-com/jss/tree/v0.2.0) runs the JavaScript
functions from [workloads.mjs](workloads.mjs) in QuickJS-NG 0.16.2 compiled
to WebAssembly.

* [Word counts](words.stor) builds a frequency map from the editor's word
  tokens for ten Beats pieces. The runner compares all 222 counts from
  2,994 tokens with an independent grouping of the same words.
* [Touch-tone detection](tones.stor) computes Goertzel power for all eight
  DTMF frequencies in 100 ms of 8 kHz PCM. The signal mixes the two tones
  for 5 with a quieter 440 Hz tone. The runner checks each power against a
  direct Fourier sum with a relative tolerance of `1e-8`.

## Measurements on December 29, 2026

Median milliseconds per job with the 25th and 75th percentiles in brackets.
The machine ran Linux on a Ryzen 9 7950X3D with Node v24.24.0 pinned to
logical CPU 10. Lower times are faster.

| Implementation | Word counts | Touch-tone power |
| --- | ---: | ---: |
| STORM WAT with compact values | 0.334 [0.328, 0.343] | 0.445 [0.441, 0.459] |
| JSS 0.2.0 inline | 0.443 [0.434, 0.452] | 0.500 [0.489, 0.511] |
| STORM WAT `d08fc95` | 0.678 [0.657, 0.718] | 0.906 [0.882, 0.960] |
| STORM Nim `c3e74c7` | 51.50 [50.87, 52.01] | 142.23 [139.52, 145.75] |

The table pools three fresh Node processes. Each rotates execution order
for 10 warmups and 40 measured rounds. For audio, the three STORM medians
were 0.444, 0.444 and 0.449 ms. The corresponding JSS medians were 0.514,
0.494 and 0.492 ms. STORM used less time in 115 of 120 paired audio rounds.

The runner checks every result outside the timer. VM startup, input preparation,
parsing and result transfer are excluded. The timed interval covers one
`advance` on STORM or one inline `sandbox.call` on JSS. Normal allocation
and garbage collection are included.

WAT and JSS execute eight jobs per call to amortize dispatch. The slower
Nim interpreter executes one job per call. In a separate 40-round run
with `BATCH=1`, the respective
word and audio medians were 0.340 and 0.453 ms for current STORM, 0.705
and 0.917 ms for prior WAT, and 0.610 and 0.652 ms for JSS.

## Memory

Each row starts with a fresh VM. Values are peak Wasm linear memory in KiB
before result serialization and forced collection. They exclude JS memory.
The first row only loads STORK. The next two run one job at a time, keeping
the inputs and clearing the data stack between jobs. Life advances 32 frames.

| Workload | WAT `d08fc95` | Compact values |
| --- | ---: | ---: |
| STORK | 1,024 | 128 |
| Audio × 32 | 4,416 | 1,920 |
| Words × 32 | 4,672 | 1,920 |
| Life × 32 | 6,272 | 4,224 |

## Reproduce

Use the repository root with its JS dependencies installed. The original
Nim VM came from the last main commit as of December 27, 2026. This is a
rebuild with Nim 2.4.4, jsony 1.1.6 and Emscripten 6.0.9. The extra linker
flags from `02c74cf` produce a standalone loader with this Emscripten
version. The runner also executes a [native control](native.nim) built
with GCC 15.3.0. The table covers only the interpreters.

```sh
pnpm build:wat
tmp=$(mktemp -d)
pnpm --dir "$tmp" add --ignore-scripts @indent-com/jss@0.2.0
git clone --branch 1.1.6 --depth 1 https://github.com/treeform/jsony.git "$tmp/jsony"
git clone --local --no-checkout . "$tmp/old"
(
  cd "$tmp/old"
  git checkout --detach c3e74c7
  mkdir -p wasm
  nim c --path:"$tmp/jsony/src" --passL:'-sSIDE_MODULE=0 --no-entry -Os' \
    --out:wasm/formicid.js src/wasm/formicid.nim
)
nim c -d:release --out:"$tmp/native" benchmarks/vms/native.nim

# Optional comparison against the preceding WAT revision.
mkdir "$tmp/previous"
git archive d08fc95 | tar -xf - -C "$tmp/previous"
ln -s "$PWD/node_modules" "$tmp/previous/node_modules"
pnpm exec node "$tmp/previous/wat/build.mjs"
pnpm exec node benchmarks/vms/memory.mjs "$tmp/previous/wasm/storm.wasm" wasm/storm.wasm

for run in 1 2 3; do
  RAW=1 taskset -c 10 pnpm exec node benchmarks/vms/run.mjs "$tmp/old" \
    "$tmp/node_modules/@indent-com/jss/dist/node.js" "$tmp/native" "$tmp/previous"
done
```

Omit the last argument to skip the second WAT build. Adjust or omit
`taskset -c 10` for your machine. The runner prints individual timings
with `RAW=1`. Set `BATCH=1` to measure single calls.

## Archived modules

The [article](https://nothing.pcarrier.com/posts/storm/) links to these
exact binaries. Nim embeds the revision and build time, so rebuilding can
change the compressed size slightly.

| Module | Build | Bytes | Brotli bytes |
| --- | --- | ---: | ---: |
| [Nim](https://formic.id/benchmarks/storm-nim.wasm) | `c3e74c7`, release with a browser loader | 288,659 | 67,915 |
| [Nim, timed](https://formic.id/benchmarks/storm-nim-os.wasm) | `c3e74c7`, linked with `-Os` | 239,736 | 65,339 |
| [WAT before tuning](https://formic.id/benchmarks/storm-d08fc95.wasm) | `d08fc95` | 15,601 | 7,339 |
| [WAT after tuning](https://formic.id/benchmarks/storm-compact.wasm) | Compact values | 16,613 | 7,981 |

For the first row I ran `nimble build -d:release --passL:-sSIDE_MODULE=0 --passL:--no-entry`
with jsony installed. The Brotli sizes use the smallest output across the
modes and window sizes in [vite.config.ts](../../vite.config.ts).
