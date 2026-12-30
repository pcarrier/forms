# formic.id

[Notes](notes.md) · [Language reference on formic.id](https://formic.id/)

- [A first program](https://formic.id/#form) · [STOR syntax](https://formic.id/#stor) · [STORK vocabulary](https://formic.id/#stork)
- [npm](https://formic.id/#npm) · [Compiler](https://formic.id/#compiler) · [JavaScript interop](https://formic.id/#interop) · [Embedding in HTML](https://formic.id/#embedding)
- [Host bindings](https://formic.id/#host) · [STORM virtual machine](https://formic.id/#storm) · [BEST text tokens](https://formic.id/#best) · [BEAST binary tokens](https://formic.id/#beast)

## Running Form in the browser

Use Node.js 24 and pnpm 12. With Nix, run `nix develop` or approve the
repository’s `.envrc` once with `direnv allow` to load the shell on entry.
Run `pnpm install --frozen-lockfile`, then `pnpm dev`.
The STORM VM is written in WebAssembly Text (WAT). The build assembles
it with Binaryen. Run `pnpm build` for the static site in `dist/` and
`pnpm preview` to serve it locally. Restart the dev server after editing WAT.

The [experimental Form compiler](compiler/README.md) is a separate Wasm
module. It compiles [programs in the interactive VM](#compiling-form-to-webassembly),
the pen’s sine function in Shapes, distance calculations in the ant colony,
[Life](#how-life-advances), the rules of [Prism](src/prism/game.stor), spectrograms in
Beats and Concert, and WebAssembly shaders in Picture and Concert.

Open **Demos** on the [homepage](https://formic.id/) to browse eleven
playgrounds grouped by topic. The language reference follows below.

Copy the address bar to share a playground. The URL fragment updates as
you change examples, code and settings. Edits replace the current history
entry. Following a story choice in Text adds an entry so Back still
retraces the story. The interactive VM keeps its input and stack local.
Prism keeps the current game local too.

- `/prism` is a falling-crystal puzzle with SRS rotations, hold,
  a landing ghost, piece previews, T-spins, combos and back-to-back
  scoring. Use **J** and **K** to move, **D** to rotate counterclockwise,
  **F** to rotate clockwise, **L** to soft drop, **C** to hold and
  **Space** to hard drop. Choose a start level
  from 1–15 before playing. On a gamepad, **A** and **B** rotate, **Up**
  drops and either trigger holds. Pause with **Enter** or **Start**.
  In Solo, tap the left half of the board to rotate counterclockwise or
  the right half to rotate clockwise. Press and hold for a quarter second
  to soft drop until you lift your finger or the piece locks. Drag sideways
  to move. Swipe down to hard drop or up to hold a piece. Start each
  gesture with a fresh touch.

  Use the arrow keys or D-pad to select a setting with up and down,
  then adjust with left and right. You can also drag
  the volume sliders. **M** toggles music and **S** toggles effects.
  In the pause menu, gamepad **X** and **Y** do the same. Each channel
  remembers its last nonzero volume when muted.
  The original theme, *Five Colours*, loops every 40 bars at 150 BPM.
  Levels 4, 8 and 12 add offbeat chords, an arpeggio and a shaker.
  A pulsing bass warns when either stack reaches the top five rows.
  It fades out on pause and back in on resume. Pieces tap softly on contact.
  Hard drops make a stronger impact. Clearing more rows extends the
  [chime](src/prism/effects.stor). Hard drops send out a shockwave and
  cleared crystals shatter. With reduced motion enabled, both effects
  disappear and the T-spin, combo and back-to-back captions stay in place.

  **Options** (**O** or press the left stick before play) and pause open
  the same menu. The ghost and hold
  are on by default, with a five-piece preview. You can turn either off
  and preview 0–5 pieces without losing progress. Turning hold back on
  restores any stored piece. Use **Enter**, **Start** or **A** to apply
  these settings and resume. **Shuffle** deals all seven shapes once
  per bag by default. **Random** draws each piece independently, so
  shapes can repeat. To switch during play, choose **Restart**.
  In Solo, the **Key bar** hides when you use a gamepad and returns on a keypress
  or tap. Set it to **Off** to keep it hidden. This preference stays on
  your device and leaves keyboard shortcuts enabled.

  Hold a movement key, direction or on-screen button to repeat it.
  **Move delay** (DAS) sets the wait before the first repeat (250 ms).
  **Repeat** (ARR) sets the interval between horizontal moves and
  **Soft drop** sets the interval between rows (both 80 ms by default).
  Apply these settings to save them on this device. Both players use
  the same timings and challenge links leave them unchanged.

  Mix the **Pieces** styles (Gems, Arcade, Neon or Orbs) with any
  **Scene** (Sunset, Aurora, City or Black). Both boards, the landing
  ghost, Hold and Next use the selected style. Apply or resume to keep
  the look on this device. Closing the menu cancels the preview.

  Select **Versus** to play side by side. Connect a gamepad and press a
  button. With one gamepad, Player 1 uses the keyboard and Player 2 uses
  the pad. With two, each player uses a pad. Changing controllers pauses
  the match. A shared three-second countdown starts or resumes play.
  Both players start at the same level with the same sequence.
  Clear two, three or four rows at once to send one, two or four garbage
  rows. Attacks cancel incoming rows first. A clear delays any remaining
  garbage until you lock a piece without clearing a row. The last player
  standing wins. If both top out together, the round is a draw.

  Versus defaults to best of three. Choose **Best of** 1, 3 or 5 before
  playing, or restart to change the format. Each win fills a diamond
  beside the player's name. Draws leave the score unchanged. Press
  **Enter** or **Start** for the next round or a rematch after the series.
  **R** or **Back** resets the series. A fixed seed repeats the same deal
  every round. **Auto** gives both players a fresh deal each round.

  To compete on the same sequence, enter a seed from 0 to 4294967295
  before playing and choose **Apply**. **Auto** picks a fresh seed on
  each replay. **Copy link** shares the current seed, starting level and
  options, even mid-game. For example, try [seed 42 at level 3 with
  one preview](https://formic.id/prism#seed=42&level=3&next=1).

  The [Prism build](src/prism/build.mjs) links typed Form functions
  into one standalone `prism.wasm`. Both boards live in the same memory.
  Each [turn](src/prism/turn.stor) routes the input to the players,
  applies the [rules](src/prism/game.stor) and
  [resolves](src/prism/resolve.stor) both attacks together.
  Form also handles [controllers](src/prism/devices.stor),
  [settings](src/prism/settings.stor), [challenge links](src/prism/link.stor),
  [layout](src/prism/layout.stor) and [music timing](src/prism/transport.stor).
  STORM generates the [keyboard bindings](src/prism/controls.stor) and
  [WGSL and GLSL shaders](src/prism/shader.stor) in Wasm custom sections.
  At build time, [Five Colours](src/prism/music.stor) and the effects run
  through Beats. A [sequencer](src/prism/sequence.stor) in Wasm combines
  reusable rhythm and pitch patterns for seven voices and four
  [adaptive parts](src/prism/accents.stor) on a swung clock.
  JavaScript connects the module to browser events, the DOM,
  Web Audio and the [renderer](src/prism/renderer.ts). WebGPU and WebGL read
  a 576-byte buffer containing the game state, clock and layout for each
  board, drawing both halves of a Versus match on one canvas.
- [`/concert`](https://formic.id/concert) pairs the Beats notebook with a
  live shader. Load [Jam](https://formic.id/concert#preset=jam) and press
  **play** to watch the kick drum open a spiral of petals.
- `/picture` compiles Form to WGSL, GLSL or WebAssembly. Change `dusk` to `sea` in
  [Plasma](src/picture/plasma.stor), press **Play** and adjust the rings.
- `/beats` is a live coding notebook with a prefilled, editable
  [Form library](src/beats/library.stor). Use **Load example…** or add a block.
  The playhead follows the music in the code. Each pattern shows the current
  and next bars above the block controls, stacked on narrow screens.
- `/plot` draws fourteen editable Form sketches with a programmable pen.
  In [Vortex](src/plot/vortex.stor), change the angle from 91° to 90°
  to unwind the pinwheel into a square spiral. Press **Trace** to watch
  the pen or drag the timeline to see any stroke.
- `/text` runs nine editable generators. Follow the calls in
  [Night shift](src/text/night.stor), solve [Alibi](src/text/alibi.stor) or
  draw a [night train map](src/text/metro.stor). The word `link` takes the
  story so far, a caption and a destination seed. Each choice reopens the
  current draft at that seed, so you can share a scene or go back a turn.
- `/ants` starts with 220 ants running [Forage](public/forage.stor).
  Drop food, draw walls or move the nest.
  Yellow crumbs travel home along the glowing pheromone trails. Choose
  **Inspect** and click an ant to pause the colony and step through its
  next decision in the VM. Escape closes the inspector.
- `/life` runs [Conway’s Game of Life](public/life.stor) in a worker.
  The default board is 128 × 128 cells at 4 px
  per cell. Width and height each range from 9 to 4096. Resizing keeps the
  overlapping area. Scale changes the cell size from 1 to 24 px without
  changing the board. Speed defaults to ∞ (unbounded). The slider also
  supports 1–20 generations per second. The URL remembers
  [width, height and scale](https://formic.id/life#width=512&height=256&scale=2).

  The page limits both dimensions of the viewing area to the page width.
  Press **F** or choose **fullscreen** to enlarge a small board to fit
  the screen. A larger board scrolls at your chosen scale. **Controls**
  opens the sliders. Press Escape or choose **Exit** to return.
  On large scrolling boards the browser draws only the visible area.

  Life generates its starting board by scattering templates with a seeded
  generator in Form. Reloading repeats the first arrangement. Reset generates
  another one. Select a template and click to place its top-left corner.
  Both placement and evolution wrap horizontally and vertically. White cells
  survive and yellow cells die. Blue cells will be born on the next step
  and do not count toward the current population.

  The **Sources** section below the board links to the Form programs, page
  markup and styles, browser code, VM and compiler.
- `/factory` gives you eight orders to fill using six stack operations.
  The top crate is on the right. Select `swap` then `dup` for the first order.
  The [factory](src/factory/workspace.stor) runs each operation in STORM.
  The URL keeps the active order and the words on its tape.
- `/yourself` compares a program with its output. The [quine](src/yourself/quine.stor)
  reproduces all 33 bytes. **Run output** feeds the result back as the next
  program. Try [Tick tock](src/yourself/clock.stor) and add a third word.
- `/toy` opens the interactive VM with examples, stepping and stack inspection.
  Choose **compile & run Wasm** with **factorial** for a module with no
  imports or **fibonacci** for a recursive program that includes STORM.
  Choose **download .wasm** to save either one.
  Try [fizzbuzz](src/examples/fizzbuzz.stor) to see how `cond` handles
  numbers divisible by both three and five.
  Select **rule90** and **submit to STORM** to grow a Sierpiński triangle in the
  Data column. Change the seed or try rule 110. **rule30** downloads
  Rule 30 as a [CBOR program](public/rule30.cbor). Both examples fetch
  the same [Form renderer](public/automaton.stor) and run with page
  JavaScript disabled.

### Editing Form

Type part of a word or press Ctrl+Space to see suggestions. Use ↑ and ↓
to choose, Tab to insert or Esc to dismiss. Enter inserts a newline
unless you opened the list explicitly or moved through it. You can also
click a suggestion. Try `floor` in Beats to find `four-on-the-floor`.

The [editor](src/editor.ts) combines the page’s vocabulary with names
from VM scopes where available. It recognizes `def`, maps followed by
`enter` and slider declarations in unfinished code without running it.
In Beats, definitions run before the music. Earlier blocks contribute
names to later ones, including edits you haven’t played yet.

On a touchscreen, tap a word with an editable definition, then tap
**Definition**. Follow more words and use **Back** to retrace your steps.
With a keyboard, use F12 on the word or Ctrl-click or Command-click it.
Shift+F12 goes back one jump. Editing a definition preserves the trail.
Use **×** to clear it.

Expand a file in **Sources** to see it with syntax highlighting. The arrow
opens the original file. The VM playground previews `rule30.cbor` as a
STOR byte literal.

Production builds minify bundled JavaScript with Oxc and CSS with Lightning
CSS. After Vite inserts examples and source links, `html-minifier-terser`
minifies each page, including inline styles and scripts. Source previews
and the public ES modules for embedding keep their original contents.

Life shows a single bar for the whole application. It counts the compiled
Form program once, in `life.wasm`. Prism uses its own [stylesheet](src/prism.css)
and skips the source viewer. Its [source files](src/prism) are in this repository.

Pages that load STORM separately show two bars. **Page** counts the page
code, examples and editable STOR blocks. **Runtime** includes the VM,
workers, the debugger where available and optional modules. On `/toy`,
`/plot`, `/ants`, `/beats`, `/picture` and `/concert` it includes `storm.wasm` and
`compiler.wasm`. Only `/toy` also counts the `runtime.wasm` template for
programs that include STORM.

Each bar shows the language mix. TS/JS includes TSX. The build counts
compiled Wasm in place of WAT source and compresses each file separately
with Brotli at quality 11. The totals exclude third-party dependencies
and files listed under **Build tools**.

Open **Interactive VM debugger** at the bottom of `/beats`, `/concert` or `/plot` to
inspect the running page’s VM. Expand entries in **Contexts**, **Data**
and **Stream**. Set an instruction count and press **step** to advance.
On `/beats` and `/concert`, the debugger shows the most recent
bar. **Step** replays a finished bar from the start. **Run** finishes it.
On `/plot`, step through the most recent sketch to see SVG strokes accumulate
on the data stack beside the pen's position and heading.

### Form a picture

Each pixel program leaves three `#f64` values on the stack in red, green,
blue order. A channel at 0 is dark and 1 is full brightness. The origin is
in the center. The bottom edge is `y = −1` and the top edge is `y = 1`.
Both axes use half the frame height as one unit. At 4∶3 the horizontal
edges are `x = ±4/3`. Samples sit at pixel centers. `angle` increases
counterclockwise from the positive x-axis.
The clock `t` counts seconds continuously in either direction. A shader
can define its own loop. Enter a signed time directly or drag the
20-second scrubber, which follows playback. Links store signed milliseconds.

Declare a [slider](src/picture/controls.stor) at the top of the program.
Give it a name, minimum, maximum, step, optional unit and a default of type `#f64`.

```stor
[ rings 1 50 1 ] #f64 12 slider
r rings * t - prism
```

The browser tries [WebGPU](src/picture/webgpu.ts) with WGSL first, then
[WebGL 2](src/picture/gpu.ts) with GLSL, then WebAssembly. Choosing WebGL 2
skips WebGPU. Choosing WebAssembly skips both GPU renderers.
The active renderer appears beside the selector.

For either GPU renderer, STORM runs a [compiler written in Form](src/picture/pack.stor)
in a worker. It resolves words against [STORK](src/stork.stor), the
[picture library](src/picture/library.stor) and the slider bindings.
It expands immediate definitions, inlines quotations for `eval` and emits
native branches for `if` and `when`. Both paths must leave the same stack
types. Try [Eclipse](src/picture/eclipse.stor) for nested branches or
[Loom](src/picture/loom.stor) to see `when` alternate the threads.

Open **Inside the shader** on a GPU renderer to see the packed instructions
and the [generated shader](src/picture/shader.ts). Each stack slot becomes
a local variable. The compiler checks literal U8 depths for `pick` and
`roll` and emits assignments between those variables. In [`x dup y`](https://formic.id/picture#code=x+dup+y),
`dup` becomes `s1 = s0;`. Slider values travel as uniforms, so moving a
slider reuses the pipeline.

Both GPU renderers draw one triangle in a single pass using native 32-bit math.
They skip per-pixel domain checks and error readbacks. Division by zero,
a negative square root or a nonpositive logarithm can produce different
colors on different GPUs.
The GPU compiler allows 160 packed instructions, 16 stack slots, 16
nested calls and 512 steps across all the paths it checks.

Select **WebAssembly** to render on the CPU with 64-bit floats. The
worker uses [`compiler.wasm`](compiler/README.md) to compile the pixel
program, including named definitions, slider values, branches and math
words. For example, `r t - prism` uses the library definition of `r`
to compute the distance from the center and `prism` to produce the three
channels. If the shader cannot compile, the worker reports an error.
There is no interpreter fallback. The gallery thumbnails use the same
compiler. Open **Inside the shader** to download the
[compiled module](compiler/README.md#pixel-shaders).

The generated module includes a [rasterizer](compiler/raster.wat) that
computes pixel coordinates, runs the shader and writes RGBA bytes to
memory. It imports `sin`, `cos`, `atan2` and `log` from the host. A
nonfinite color channel traps. Finite channels are clamped to 0–1 and
rounded to the nearest byte, with ties going to the even value.

Press **F** for fullscreen. **Auto** framing fills the screen.
**Resolution** defaults to 100%, one sample per device pixel. Pick a
smaller percentage or a fixed pixel width to change the resolution of
both the live picture and its PNG.

### Form shapes

The sliders are part of the program. Try this in the editor.

```stor
[ angle 0 360 0.1 "°" ] #f64 91 slider
[ lines 1 50000 1 ] #u32 280 slider

lines [
  i #u32 1 + forward
  angle turn
] repeat
```

In the quotation before [`slider`](src/plot/sliders.stor), give a name,
minimum, maximum, step and optional unit. The typed default determines
the variable's type. Use `#f64` for decimals, `#i32` for signed integers or
`#u32` for nonnegative integers. Changing a declaration restores its default.
Other edits keep the current slider values.

The pen starts facing up. `repeat` counts from zero in `i`. Each pass draws
a longer line and turns clockwise. Negative angles turn left. In
[Canopy](src/plot/canopy.stor), `branch` saves the pen, runs a quotation,
then restores the position and heading while keeping the new strokes.

`subdivide` takes two quotations and reads a `#u32` named `depth`.
At zero it runs the first quotation. Otherwise it runs the second with
`depth` reduced by one, restoring the old value when the quotation returns.
Each recursive call in the same block sees the same depth.

Try [Koch](src/plot/koch.stor) at 85° or give the [Sierpiński triangle](src/plot/gasket.stor)
a 7° twist. [Carpet](src/plot/carpet.stor) outlines the holes in a square.
[Crystal](src/plot/crystal.stor) and [Fern](src/plot/fern.stor) combine
`subdivide` with `branch` to place smaller copies. [Hilbert](src/plot/hilbert.stor)
and [Gosper](src/plot/gosper.stor) use two mutually recursive words to draw
one continuous path. [Lévy C](src/plot/levy.stor) builds a quotation by
doubling it with each fold, then draws the curve with one `eval`.
[Dragon](src/plot/dragon.stor) reaches 131,072 strokes at 17 folds.

The [pen library](src/plot/pen.stor) calculates rotations and emits SVG
path segments in a worker with browser bindings disabled. The worker
compiles the [sine series](src/plot/series.stor) once and binds the
generated Wasm function as `~series~` in STORM. Opening the debugger
replays the sketch with the same Form source so you can step through
the angle reduction and each term of the polynomial.

The [workspace](src/plot/workspace.stor) keeps a draft per example, fits the
drawing, controls playback and prepares shared links. The worker validates
and joins the strokes into one path and transfers offsets for seeking. The
workspace fits all the gallery thumbnails in one call. Edits run live with
limits of 4 KiB and 2,147,483,647 VM instructions per sketch. The browser
stops an unresponsive drawing worker after two minutes. A failed edit leaves the
last drawing visible. **Reset** restores the selected example.
The address bar tracks the selected sketch, code edits, sliders and ink.
Press **F** or use the fullscreen button beside the timeline. **Controls**
lets you switch sketches, move sliders and change ink in fullscreen.
**Save SVG** downloads the complete drawing even while tracing.

### Form an ant colony

Switch examples while the colony runs. [Couriers](public/couriers.stor)
take two steps per tick. [Orbits](public/orbits.stor) spiral around the
nest, [Lace](public/lace.stor) traces loops, and [Weave](public/weave.stor)
turns away from fresh trails. Each example keeps its own edits until you
reload the page or open a shared colony. Press **Apply** or Ctrl/Command +
Enter to run an edit. **Restore code** brings back the selected example.

The simulation compiles [`distance2`](public/colony.stor) once. Ants and
terrain brushes call the same Wasm function to compute squared distance
between points. Policy edits run separately in STORM.

The map ranges from 256 × 192 to 1536 × 1024 in steps of 32. Resizing
scales the map, ants and trails together. Set the population to 1–2,000.
Speed starts at 30 ticks per second. Choose 1–20, 30, 60, 120, 240 or
slide all the way right to ∞ to run as fast as the browser allows.
Opening the current URL starts a fresh colony with the edited map, population,
speed, trail visibility, behavior settings and applied program. Trail history,
individual ants and delivery counts stay local.

Try **Lace** with curiosity at 0% and a turn angle of 5°.
Increase curiosity to make the ants switch direction. Adjust stride to
change the size of the loops and evaporation to change how long they last.

STORK’s [`cond`](src/stork.stor) takes a block of alternating tests and
actions. The tests run in order on the caller’s stack. The first true
test runs its action and skips the rest. A final unpaired block runs if
all tests fail. Without it, execution continues after `cond`.

```stor
[
  [ carrying? ]   [ homeward leave-trail ]
  [ smell-food? ] [ toward-food ]
  [ wander ]
] cond
forward
```

### Running the colony

[colony.stor](public/colony.stor) runs every tick in STORM. First all
ants sense the same food, walls and trails. Then the trails fade and
the ants execute their actions in order. `homeward` steers toward the
nest when the path is clear. Behind a wall it steers toward a visible
waypoint along a detour. The ants lay trails as they move.
[terrain.stor](public/terrain.stor) handles brush strokes, moving the
nest, resizing the map and freeing ants trapped in new walls.

Each ant has five boolean inputs. When you apply an edit, an isolated
VM [checks the program](src/ants/policy.ts) with all 32 combinations.
The colony receives only the resulting quotations of known action words.
A failed edit leaves the previous program running. The inspector replays
the selected ant’s inputs in a separate VM.

The [simulation worker](src/ants-simulation.ts) owns a `Float64Array` for
ant records, food and grids. It binds [field operations](src/ants/fields.ts)
and [grid queries](src/ants/grid.ts) only to the colony VM. One
[`scan` call](src/ants/world.ts) per ant finds the closest visible food,
samples scent in three directions and checks for an obstacle ahead.
The colony reads shared settings once per tick and carries the random
seed and steering noise on the STORM stack between actions.
The worker also builds the waypoint map and resamples walls and scent
when the map changes size. The browser
sends input and timing changes to the worker and draws snapshots as
the display refreshes. The worker keeps at most one snapshot in flight.

### Running Life

The [worker](src/canvas-worker.ts) loads one `life.wasm`. The first
comment in [life.stor](public/life.stor) tells the [compiler](compiler/README.md#linking-an-application)
which [typed rules](src/life-step.stor) and [canvas bindings](src/life.wat)
to include. They share one memory with STORM and STORK.

The Life worker and the interactive VM’s [browser adapter](wat/browser.js) bind `js`.
The word consumes one source string and posts it to the page for execution.
On `/toy`, check **allow page JavaScript** to enable it for **submit to STORM**.
Calling it while disabled faults. The separate compilation worker has no
`js` binding.

The first `js` instruction in [life.stor](public/life.stor) installs the
canvas and input handlers once through the [page](src/stor.ts). Scripts
run with the page’s privileges, so only enable them for trusted input.

The page sends one control event or click at a time. The worker calls
`await next(event)` on the same [frame adapter](wat/frames.js) for each
update. The adapter handles event encoding and step budgets. During normal
playback the only Wasm call into JavaScript is `canvas.present`. The
worker transfers one buffer containing seven 32-bit fields (population,
columns, rows, scale, generation, speed and signed delay) followed by
the colored cells. The [page](src/life.ts) formats the labels from the
header and reads the cells in place.

| Linked word | Stack effect | Behavior |
| --- | --- | --- |
| `canvas-event` | `→ event` | Take the waiting event or return `#u`. |
| `life-step` | `board cols rows scale generation fps delay → next` | Compute the next board and send the preview of this transition. |
| `yield-frame` | `→` | Suspend until the worker resumes the program. A delay of zero resumes immediately and −1 waits for input. |
| `life-resize` | `board old-cols cols rows → board` | Crop the packed board and translate live indices. |
| `life-edit` | `board stamp toggle? → board` | Add a pattern or toggle a single cell. |

The [general canvas adapter](wat/canvas.js) still supports rectangles and
labels for programs run directly in STORM, including the test reference.

### How Life advances

The starting board maps each live cell’s row-major `#u32` index to `#t`. In
[life-step.stor](src/life-step.stor), `tally` gives one point to each
of a live cell’s eight neighbors and nine points to the cell itself.
Rows and columns wrap independently. Empty cells score 0–8 and live cells
score 9–17. An empty cell surrounded by eight neighbors scores 8, while an
isolated live cell scores 9.

The [Wasm adapter](src/life.wat) runs `transition` on all 18 possible scores
to build a lookup table. For each preview, `life-step` passes the live
indices to the compiled tally as a `u32[]`. The adapter
looks up each score and returns the next board as a binary sequence of
live indices. It reuses the tally’s hash buckets as temporary storage.

| Score | State | Preview | Next board |
| --- | --- | --- | --- |
| 3 | 1 | Blue birth | Live |
| 9–10 or 13–17 | 2 | Yellow death | Empty |
| 11–12 | 3 | White survivor | Live |

Other scores leave the cell empty and produce no entry. The worker transfers
one 32-bit word per colored cell to the page. The low two bits encode the
state and the remaining bits hold the cell index. At unbounded speed the
canvas draws the latest preview once per display refresh. The population
label counts the current board. The
[worker tests](tests/life-worker.test.js) compare the starting board with
a [Form implementation](wat/life-reference.stor) and each generation with a
[cell-by-cell reference](tests/life-reference.js).

### Fetching programs in the playground

Use **submit to STORM** for programs that fetch data. The playground’s
[`fetch` binding](src/fetch.ts) takes a URL string or a
map with a `'url` string. It yields while the worker makes a same-origin
GET without credentials or redirects. The map accepts three optional keys.

| Key | Value |
| --- | --- |
| `'headers` | Map of header names to values, both strings |
| `'timeout` | Nonnegative integer in milliseconds, including time spent reading the body |
| `'max-bytes` | Nonnegative integer limiting the body after HTTP decompression and before STOR escaping or base64 encoding |

By default, the playground sets no timeout or size limit. It buffers
the response in memory. With `'max-bytes`, it cancels the download as
soon as a chunk pushes the byte count over the limit.

Success returns a map with a U16 `'status` and a `'body`. The body is
UTF-8 text or binary for `application/cbor+form`. Invalid requests,
network failures, unsuccessful HTTP responses, decoding errors and
exceeded limits return a map such as `{ 'error "HTTP 404 for /missing" }`.
Execution continues with that map on the stack.

Try this in the playground. It gives the byte count or the error message.
Lower `'max-bytes` to `#u32 10` to try the error path.

```stor
{ 'url '/automaton.stor 'timeout #u32 5000 'max-bytes #u32 65536 } fetch
dup 'error has [ 'error get ] [ 'body get size ] if
```

The [rule30 example](src/examples/rule30.stor) defines a small `cbor>` decoder
for arrays of unsigned integers and tag-6 instructions. The bytes
`86 18 1e 01 c6 18 2f c6 18 51 01 c6 18 4d` encode
`[ #u64 30 #u64 1 %47 %81 #u64 1 %77 ]`. Here `#u64 1 %47` swaps the
rule number and the shift count. The renderer runs this quotation for
each three-cell neighborhood to select one bit of the rule.

### Form a concert

[Form a concert](https://formic.id/concert) opens with a silent starter kit and
[Bloom](src/concert/bloom.stor). Click **play Jam** to watch the kick
open the petals. Try [Wormhole](https://formic.id/concert#preset=jam&light.preset=wormhole)
for a twisting wire tunnel or [Liquid](https://formic.id/concert#preset=jam&light.preset=liquid)
for flowing ribbons of color. Switch to **Scope**, **Tide**, **Prism**, **Orbit**
or **Flare** while the music plays. Each shader has a **speed** slider.
Set it to zero so only the sound moves the picture.

[Spectrum](https://formic.id/concert#preset=jam&light.preset=spectrum) displays
128 LED columns by default, one per FFT bin, from bass on the left to
treble on the right. Lower **bands** for wider columns. Adjust **gain**
to fit the meter to the mix and **ripple** to distort its reflection.

Choose **fullscreen** or press F outside the editor to fill the screen.
To bring your own piece over from Beats, choose **Open in Form a concert**.
The URL tracks the score, shader, sliders, renderer and resolution.

Open **Edit shader** and replace the program with `kick bass hat`.
Each kick flashes red, the bass adds green and the hi-hat adds blue.
Try `low mid high` to follow the sound of the whole mix. Concert exposes
the [stage](src/concert/stage.stor) clock, note triggers and frequency data
to the shader.

- `phase` runs from 0 to 1 over the bar. `beat` counts quarter notes
  within it, including fractions. `t` counts seconds since playback began.
- `kick`, `snare`, `hat`, `air`, `bass`, `chord` and `pluck` jump to 1 on
  each hit and fade to 0 at different rates.
- `low`, `mid` and `high` give peak levels from 0 to 1 in three bands
  spanning 0–220 Hz, 220 Hz–2 kHz and 2–12 kHz.
- `screen-x` runs from 0 at the left edge to 1 at the right edge, regardless
  of the aspect ratio. Try `screen-x spectrum dup dup` for a grayscale meter.
- `spectrum` reads one of the first 128 bins of the 512-point FFT and
  returns a level from 0 to 1. Its input runs from 0 to 1, clamped at
  the ends. At a 48 kHz sample rate each bin spans 93.75 Hz. Try
  `#f64 0.01 spectrum #f64 0.1 spectrum #f64 0.5 spectrum` to drive red,
  green and blue from three frequencies.

Concert uses the same renderer order as Picture. It tries WebGPU, then
WebGL 2, then WebAssembly. All three default to one sample per device
pixel. Lower **Resolution** if a frame takes too long. The browser passes
changing signals to GPU shaders as uniforms. Expand **Compiled shader**
to see the generated GPU code. WebAssembly uses the same `compiler.wasm`
as Picture, with the additional signal words and FFT bins available to
the compiled shader. **Edit shader** offers a `shader.wasm` download.
STORM still runs the music program.

### Form beats

Beats starts with an empty score. **Play** runs the clock so you can
add patterns while it plays. **Play Jam** loads and starts an example
in one click. Select **Blank** to return to your draft.

Try [Jam](https://formic.id/beats#preset=jam). Press **play** and **expand**
to watch the notes light up in the code. Replace the first `X` in the kick
with `[ x x ]` and press Ctrl or Command + Enter. The current and next bars
sit above each block’s title and controls, even when paused or folded.
The next bar slides in from the right on the downbeat. When the two bars
won’t fit side by side, the next bar appears below and slides up instead.

In [Chiptune](https://formic.id/beats#preset=chiptune), open **Air** and
watch the code as you play. The chosen branch and phrase stay marked.
Yellow follows each hit and lavender follows written rests. The notebook
records choices in Form, so `choose` can distinguish even identical
alternatives. A shift moves the cursor back to the original character.
In [Jungle](https://formic.id/beats#preset=jungle), the snare uses
`splice` to append an eight-step ending. The cursor moves from the first
phrase to that ending, or follows one full-bar fill every eighth bar.
The hat uses `euclid`, `shift` and `lace`. A generated rest pulses on
`euclid`. When `lace` swaps one rest for another, the cursor moves to
the dot in the phrase that supplied it.

Source tracking runs automatically in the [notebook](src/beats/notebook.stor).
The score worker records branch and phrase selections, including choices
inside helpers. In the [music library](src/beats/library.stor), `gather`
takes a vector of phrases, a vector of zero-based positions in their
concatenation and the name of the calling word. It plays and records the
same positions. Use `#i32 -1` for a generated rest. See
[Orbit](src/beats/orbit.stor) for a custom word that moves three groups
of notes around in 7/8. The [editor](src/beats/pulse.ts) maps the recorded
positions to text once per bar for each expanded block. If it can’t
match a computed pattern to source notes, it flashes the voice on each hit.

Both pages open on **Blank** unless a shared link specifies a piece.
Use **Load example…** to switch pieces. The menu keeps each draft
until you leave the page. **Blank** starts silent with a
tempo slider, A minor and a kit of seven sounds. Choose **+ block** and
pick **Groove · Night drive**, then press **play**. Playback starts at
100% volume.

In Beats and Concert, click the bar counter, type a number and press
Enter to jump there, even during playback. Escape cancels the edit.
Use **‹** and **›** to follow the score’s previous and next bars.
**Pause** keeps the bar you hear. **Play** starts it again from its
first beat. **Rewind** goes to bar 0 and keeps playing if you were
already playing. Concert has the same controls in fullscreen.

Use **+** above any music block to insert there. **+ block** appends
at the end of the music. Type to filter the [81 premade blocks](src/beats/blocks.stor)
by title or code. Try `hat swing` or `supersaw`. Use ↑ and ↓ to choose
a match and Enter to insert and run it, or pick **Write your own**
to open an empty editor.
When several blocks set the same instrument, the last pattern plays.
The others stay visible as dimmed previews. Follow the link on a dimmed
pattern or instrument to find the block that took over.

Open **words…** to search the [music reference](src/beats/reference.stor)
by name, category or example. Each entry shows its stack signature and
a playable block for **Blank**. Use **+ block** on an example to run it
in your piece. For help in the editor, tap a word and choose **?** or
press F1 with the cursor on it. Ctrl + Space suggests completions and
shows the selected word’s comment and, when available, its stack
signature. Tab accepts the suggestion. Hover over a word, move the caret
into it or tap it to read the comment where you’re using the word.

Each block starts folded to its first line. The supplied blocks start
with a `#c` comment. Click the title to expand the code, edit it and
press Ctrl or Command + Enter to run it. To follow a word into a folded
block, tap it and choose **Definition**, press F12 or Ctrl/Command-click it.
Keep following definitions, then use **Back** or Shift + F12 to retrace
your steps.
Select an expression first to inspect its value without changing the loop.
Escape returns to the live result. Add Shift to run the whole program.
Successful edits take effect on the next bar. Beats allows one million
STORM steps per bar. If an edit fails or exceeds that budget, the last
good loop keeps playing. The URL stores edits, new blocks and their
positions in the URL fragment.

Expand a block and choose **remove** to discard it. Beats clears scheduled
audio and rebuilds the current bar from the remaining submitted code.
Other drafts stay intact. If a surviving block needs a deleted definition,
playback stops and the editor opens the error. Links remember removals.
The two bootstrap blocks that load STORK and the notebook stay in place.

Click a voice to mute it. Shift-click to solo it, or turn on **solo**
and tap the voice. Click **all** to restore the full mix. These listening
controls reset on a preset change and stay out of shared links. Use
Alt + Enter to toggle playback and Ctrl or Command + . to pause.

Choose a piece to edit its tempo, scale, progression and sections. Each
pattern has its own playhead. The instrument blocks show the layers that
make each sound. Compare the gain envelope with the spectrogram beside it.
The graph shows the first hit in that bar, including its pitch, dynamics,
layer delays and release. A voice with no new hit gets a **reference**
note for auditioning only. The duration label and gain envelope cover the
entire patch. The browser renders up to seven seconds of the spectrum
offline. For longer sounds the shaded portion and **FFT** label show the
time range sampled, skipping any initial silence. Move the
pointer over a spectrogram to read the time in milliseconds and frequency
in hertz. The logarithmic scale runs from 20 Hz at the bottom to 16 kHz
at the top. Tap the graph or its play button to audition the instrument.
This works during playback too and leaves the bar counter alone.

The browser supplies FFT samples for each column. A
[compiled Form loop](src/beats/band.stor) interpolates between samples
at the lower edge of a frequency band, then keeps the strongest signal
through the rest of the band. Each preview has its own Wasm memory.

#### Patterns that fit the bar

Use nested Form vectors to subdivide a beat. Try these together in
**blank**. Each inner group occupies one slot of the outer group.

```stor
[ X [ x x ] . X ] seq kick
[ [ . X . X ] [ . X [ . x ] X ] ] alt snare
[ [ x x x ] "X.X.X.X.X.X.X.X." ] stack hat
[ 1 5 6 3 ] two slow bass
[ 1 3 5 [ 8 6 ] ] two fast four every [ rev ] when pluck
```

- `seq` fits one sequence into the bar. `alt` chooses the next sequence
  each bar. `stack` plays sequences together on one voice, including
  simultaneous notes. Try `[ [ 1 3 5 ] [ 8 . ] ] stack pluck`.
- `fast` repeats a sequence within one bar. `slow` stretches it across
  bars. Both take a positive factor. Try `[ 1 ] #u32 128 slow bass` with
  an ADSR to sustain one note across 128 bars.
- `rev` reverses each bar. `one shift` rotates it one step to the left.
  `harmony` transposes each note to follow the progression.
  `seven #u32 35 degrade` uses decision seven to give each hit a 35%
  chance of dropping out.

A plain string plays one character per sixteenth. Patterns keep fractional
timing, so `[ 1 3 5 ] seq` plays three evenly spaced notes in a straight
4/4 bar. With swing, each hit keeps its position within the lengthened
or shortened step. Each step can start up to 16 patches across all
voices, each with up to six layers. The VM also has a per-bar work budget.

Each colored rectangle spans the written note. Overlapping notes occupy
separate rows. Double edges mark a note continuing over a bar line.
A continuation carries into the next preview without a second attack.
For example, `[ 1 5 ] five slow bass` holds the 1 for two and a half
bars before the 5 starts. The actual sound can end earlier or later
depending on `ms`, `gate` and the release time.

Inspect `[ 1 3 5 ] seq #f64 0 #f64 1 query` to see the events in the
first bar. Each event is a vector of start time, end time and a string
such as `"1"`. Times are `#f64` values measured in bars from the start
of the piece. To build a pattern, pass a quotation to `pattern`. It reads
`from` and `until` and returns one vector of events. Include starts at
`from` and exclude starts at `until`. An event can end after `until`.
During playback Beats queries one bar at a time. This quotation doubles
the hi-hat speed every other bar.

```stor
[ [ X x x ] seq from >u32 two % one = [ two fast ] when
  from until query ] pattern hat
```

Pattern a sound setting with a vector of numbers. `per-step` advances
on every step, including rests, and continues across bar lines. `per-hit`
advances only when the voice plays and starts over each bar. Try this
after the pluck pattern above.

```stor
saw [ #u32 1200 #u32 900 #u32 3100 ] per-step lowpass
  [ #f64 -0.65 #f64 0.65 ] per-hit pan
  #f64 0.12 gain #u32 230 ms
'pluck patch!
```

#### Build a synth

Try this in a new block in **Blank**. Three bells ring across seven
equal divisions of the bar. A second voice plays a fifth above each bell
and moves across the stereo field.

```stor
"358" three seven euclid-in pluck
fm-bell 'pluck patch!
drift-pad four above
  sine #f64 0.3 osc #f64 0.4 'gain mod
'pluck layer!
```

`patch!` replaces an instrument’s sound and leaves the notes in place.
`layer!` adds to the sound already there. Both take a single layer or
a vector such as `layers fm-bell mix drift-pad four above mix`. An
instrument can use six layers with a combined peak gain of up to 0.5.
For a separate instrument preview per block, put each `patch!` in its
own block. The last assignment in a block supplies its preview.

Open the [sound definitions](src/beats/sound.stor) to see how the bell,
pad and `grain` are made. Here’s a patch built from a sine wave. Change
the ratio from 2.01 to 2 for a more harmonic sound, then try changing
the modulation depth from 1.5 to 5.

```stor
[ 1 [ 5 8 ] 3 2 ] seq pluck
sine #f64 2.01 #f64 1.5 fm
  triangle #f64 0.6 osc #f64 0.9 'index mod
  #f64 0.14 gain #u32 8 #u32 240 #f64 0.4 #u32 460 adsr
  #f64 0.8 gate #f64 0.35 room
'pluck patch!
```

- A bare wave such as `sine 'pluck patch!` plays for 320 ms at 0.08
  gain. Use `gain` to set the peak level.
- Pitched waves follow the note. `sine #u32 220 osc` fixes the frequency
  at 220 Hz. Use the same `osc` for a slow sweep or an audio-rate signal.
  `fm` adds a sine modulator at the carrier frequency times the ratio
  (0.01–64). The index (0–32) multiplies the modulator frequency to give
  the peak frequency deviation in hertz.
- `adsr` takes attack and decay in milliseconds, a sustain level from
  0 to 1 and release in milliseconds. `gate` holds the key for a fraction
  of the written note (above 0 through 1, default 1). In the example the
  nested 5 and 8 each last half as long as the 1. Swing changes their
  timing too. A short note releases from the level it reached. Sounding
  notes keep the clock of the attack, even across a tempo change.
  For fixed one-shots use
  `attack`, `hold` and `ms`. The last of `ms` and `adsr` selects the envelope.
- `mod` takes the layer, an oscillator, a signed amount and a destination.
  Add up to eight routes to one layer. Each starts with the note. Use
  `per-hit` or `per-step` on a rate or depth to change it between notes.
  `#f64 5.2 #f64 0.3 tremolo` and `#f64 0.4 #f64 0.7 autopan` are shortcuts
  for sine modulation of gain and pan.

| Destination | What the amount controls | Maximum magnitude |
| --- | --- | ---: |
| `'pitch` | Detune in cents, including the FM pair | 1200 |
| `'frequency` | Carrier offset in Hz, pitched waves only | 96000 |
| `'index` | FM index offset, requires `fm` | 32 |
| `'cutoff` | Filter frequency offset in Hz | 96000 |
| `'resonance` | Filter Q offset | 20 |
| `'gain` | Variation around unity before the envelope | 1 |
| `'pan` | Stereo position offset | 1 |
| `'room` | Reverb send offset | 1 |

Try [Drone](https://formic.id/beats#preset=drone) to hear the parts
together. Raise **pressure** for more overtones, sweep **ratio** slowly
through 2, then turn **drift** up to pull the pitches apart. **grains**
sets how many short slices of seeded noise play in each bar. Open **Air**
to see how the patch scatters their start times, pan and filter frequency.

#### Live controls

Every preset has a tempo slider from 40 to 240 BPM in one-BPM steps.
Any block can declare a [slider](src/plot/sliders.stor). Try this in
the first block of **blank**, then run `four-on-the-floor` below it.

```stor
[ tempo 40 240 1 bpm ] #u32 120 slider
[ shuffle 50 70 1 ] #u32 54 slider
tempo bpm A minor shuffle swing
```

Give the control a name, minimum, maximum, step and optional unit. The
default sets its type (`#u32`, `#i32` or `#f64`). Use the name in this
block or any later one. Drag the slider or enter a number to rerun the
last successful program without submitting unfinished edits. New sounds
take effect on the next unscheduled note. Changes to the clock or master
effects wait for the next bar. The URL includes your settings.
Changing a declaration restores its default.

#### Singing a line

Choose **voices** in `/beats` and change the words before `chant`
or `sing`. Each note takes one syllable. A rest leaves the text in place.
Separate syllables with hyphens to guide the English spelling rules.
Inspect `"hello, world" lyric-words` to see how a line will split.
The words light up in time with the audio. The meters show the preview's
peak spectrum when paused and the vocal output during playback.

Try this as a new block in **blank**. Swap `sing` for `chant` to send
the same line through the vocoder.

```stor
"1...3...5...3..." chord
saw #f64 0.5 pitch "we are the sound" sing
  #u32 24 vibrato #f64 0.94 legato
  #f64 0.22 gain #u32 290 hold #u32 390 ms
'chord patch!
```

`vibrato` sets the pitch variation in cents. It fades in after the
attack. Try `zero vibrato` for a steady pitch. `legato` limits the length
of a syllable to a fraction of the time until the next note or bar line,
including swing. The layer's `ms` still limits long notes. Edit
`weak-words` to change how much the singer leans on words like “to”.

`sing` shapes a pitched source with three moving resonances. `chant`
uses a separate synthesized voice to control the gain of each carrier
band. The **diction** slider sets `clarity` from 0 to 1. At zero you hear
the vocoder with synthetic consonants. Raise it to mix in the same notes
through the moving vowel filters. Try `#f64 0.7 clarity` after `chant`.
Change the modulator pitch with `#u32 135 mod-hz` or the channel
frequencies with `bands`. Both voices synthesize consonants with timed
resonances and filtered noise. Pronunciation is approximate. Edit
`dictionary` or `divisions` in the [lyric blocks](src/beats/lyrics.stor)
to teach the instrument a word. For a vowel glide without words, try
`saw ah oo #u32 220 formant` or `saw oh ee #u32 310 vocode`.

Try **Voice · Supersaw vocoder**. The word `supersaw` expands to
`saw #u32 16 unison`. Five saws spread across the stereo field at
−16, −7, 0, +7 and +16 cents. Their sum feeds one vocoder.
Use `#f64 0.5 pitch` to lower the whole bank one octave and
`#f64 0 clarity` after `chant` to hear it entirely through the vocoder.
To pick new lyrics each bar, give `choose` a vector and a decision number,
as in `[ "I can hear the sea" "Way up in the sky" ] seven choose chant`.

For two independent singers, insert **Voice · Two vocoders in harmony**.
Each layer has its own lyrics, modulator and meter. Assign the first
singer with `'chord patch!` and add the second with `'chord layer!`.
To give the singers different rhythms, put one on `chord` and the other
on `pluck` with `'pluck patch!`. Up to six vocal layers can start
in one step across all instruments.

#### Patterns and instruments

In **blank**, keep the first block in A minor. Choose **+ block** and
**Write your own**. Enter these lines for a groove in 7/8 grouped as
2 + 2 + 3.

```text
seven eight meter #u32 57 swing
"1164" progression
"X...X...X....." kick
"..x.X" hat
"1.....5.1...5." harmony bass
"3...5.....8..." pluck
#u32 20 loop
```

Each step is a sixteenth note. The default 4/4 bar has 16 steps.
`seven eight meter` gives 14. A bar can hold 1 to 64 steps. A nonempty
string repeats continuously across bar lines. Here the five-step hat
pattern starts on a different step of its phrase each bar. It lines up
with the four-bar progression again after 20 bars. Use any positive bar
count with `loop`, or leave it out to keep the bar counter advancing.

Swing sets the first sixteenth's share of each pair as a percentage.
Use `#u32 50 swing` for straight time and `#u32 67 swing` for a triplet feel.
The bar length stays constant. With an odd number of steps, as in
`five sixteen meter`, the last sixteenth stays straight.

A period is a rest, `x` plays a drum and `X` accents it. Bass, chord and
pluck use scale degrees 1 through 8. In A minor, `"1164" progression`
gives A, A, F, D, one root per bar. Only parts that use `harmony` follow
those roots. Here the bass moves while the pluck keeps its original notes.
Try `D dorian`, `E phrygian` or `A "2122122" scale` for custom semitone steps.
Add a block for `'hat mute`, `'pluck three '8 hit`, or a new
definition such as `{ spiral ( seven rotating-arp ) } enter spiral`.

Move **seed** in the first block of a generative piece for a new take.
The slider binds the word `seed` directly. For a fixed seed in your own
program, try `#u32 89 seed!`. The URL includes slider values.
The [toy PRNG](src/examples/prng.stor) and the generative pieces use the same
`xorshift64*` from [STORK](src/stork.stor). A choice depends on the seed,
bar and a decision number. Revisit a bar and you get the same notes. Give
two parts the same decision number and they can agree on a fill.
The [Beats library](src/beats/library.stor) shadows STORK’s stack word
`roll`. In Beats, `one nine roll` uses decision one to choose a number
from zero through eight.

Try these blocks in **blank** after the tempo and scale.

```text
#u32 89 seed!

"x.X." [ "x.Xx" "x.X." "xxX." ] five choose + twice hat

[ "1164" "6134" "1147" ] four one held progression

"X..." "......x." two #u32 40 lace kick

three [ #i32 1 #i32 -2 #i32 2 ] five nine walk five euclid harmony pluck
```

`choose` picks an answer for this bar. `held` keeps a choice for four
bars here. `lace` fills gaps in the kick with a 40% chance of each pickup.
`walk` starts on degree three and picks intervals until it has five notes,
reflecting at the scale boundaries. `euclid` spaces them across the bar.

- [Drone](src/beats/drone.stor) layers FM bass, filtered saws, sliding
  calls and noise grains. Seven swells drift through four sections in D Phrygian.
- [Techno](src/beats/techno.stor) walks from a new chord tone every four
  bars, rotating the lead against a snare roll that builds into the drop.
- [Voices](src/beats/voices.stor) trades a vocoded call with a sung answer
  over syncopated bass and four-part keyboard chords. Try the **warmth**
  slider during the quieter keyboard break.
- [Dub](src/beats/dub.stor) trades bass hooks and answers, sometimes
  cutting the band out to let the tape echoes ring.
- [Glass](src/beats/glass.stor) moves five hammers around nineteen bells
  on a 13-step cycle. Extra notes slip in as the pad swells.
- [Jungle](src/beats/jungle.stor) splices the drum break and sub together
  at 168 bpm, dropping into half time before bringing back the whistle.
- [Bossa](src/beats/bossa.stor) pairs a two-bar clave with rolled nylon-string
  sevenths. A flute answers the opening phrase over a walking bass bridge.
- [Funk](src/beats/funk.stor) sets a swinging horn line against clipped wah
  chords, then clears space for a stop-time bass solo and a shout chorus.
- [Chiptune](src/beats/chiptune.stor) chooses a new five-note ladder for
  each stage. The end of each level sends the lead on a walk down the scale.
- [Orbit](src/beats/orbit.stor) shifts the accents in 7/8 from 2 + 2 + 3
  to 3 + 2 + 2. The reed melody, percussion and strings line up again
  after 495 bars while the accompaniment keeps changing.
- [Jam](src/beats/jam.stor) plays six voices in D minor. Try changing
  the five-step bass filter cycle against the reversing bass phrase.

In the sound blocks, `two above` adds a diatonic third, `three behind` delays a layer by
three steps and `echoes` mixes two progressively softer stereo repeats.
Edit a layer’s signal path in STOR with `route`. In **blank**, open
**Starter kit**. On the pluck layer, insert `#f64 0.4 room [ 'gain 'pan 'room ] route` before `mix`
to hear only the reverb. Add `'out` after `'room` inside the brackets
to hear the direct sound too.

Each bar runs in STORM from the editable [STORK](src/stork.stor) and
[notebook evaluator](src/beats/notebook.stor) onward. The evaluator gives
each block the current score and the zero-based `bar` number. It records
previews and shows the top value of a calculation. The
[musical vocabulary](src/beats/library.stor) defines scales, rhythms and
harmony. [perform](src/beats/perform.stor) maps degrees to frequencies
and compiles hits with the [sound definitions](src/beats/sound.stor).
Each oscillator or noise layer has gain, pitch and filter cutoff curves.
The [inline plot](src/beats/plots.stor) and [Web Audio](src/synth.ts) read
the same gain curve. Try replacing the final `'exponential` in `gain-curve`
with `'linear` and running that block to see and hear the difference.
Each ramp takes a shape, an end time in seconds from the start of the layer
and a target value. A `'set` holds the previous value until that time.

The seed also determines the noise in the drums and the stereo reverb.
Try `noise #f64 0.25 noise-at` to start a layer a quarter of the way
through the noise buffer. STORM generates the sample tables, envelopes
and master transfer curve. The browser expands the tables at the audio
device’s sample rate. Edit `spectrum-rows`,
`low-hz` or `palette` to change the spectrogram.

A separate VM runs the [workspace](src/beats/workspace.stor). It builds
the block and preview views, handles shortcuts and shared links, tracks
selections and schedules playback. It treats drafts
as text so you can still share a program with a syntax error. There’s room
for 64 blocks and 64 KiB beyond the size of the shipped library. The
workspace counts UTF-8 bytes before quoting the blocks.

The music worker evaluates each edit with browser bindings disabled.
The debugger shows this instance. An isolated instance of the same STORM
module runs the [score reader](src/beats/score.stor) to check the timing,
previews and audio graph. The worker passes the result to the reader
as inert JSON alongside the block count and inspection flag. JavaScript
can skip decoding and re-encoding the whole score. The workspace switches
to a successful edit at the next bar. If an edit fails, the last good
program keeps playing.

Edit `master-nodes` in [sound.stor](src/beats/sound.stor) to change the
mix. For example, send `'clip` to `'reverb` and `'reverb` to `'speakers`
to hear the whole mix through the room. Only the workspace VM binds
`audio-node`, `audio-connect`, `audio-ramp`, `audio-start` and `audio-stop`.
An optional third argument to `audio-connect` targets a parameter such
as `gain` for a vocoder band or `detune` for vibrato. A `tap` on a node
feeds an analyser. The workspace uses the spectrum and audio clock to
draw the SVG meters and highlight the current syllable.
The [session](src/beats/session.ts) assigns these words consecutive
opcodes starting at `%128` with `bindCommands`. Each takes a vector of
arguments. The session requests the whole batch as the result of the
workspace call. The [Web Audio adapter](src/synth.ts) schedules it
against the audio clock.

Expand **Definitions** to edit the words used by the music. STORK and
the notebook load first, followed by the editable definitions in order.
Use **+** to insert a definition or **+ definition** to append one.
All definitions run before the music. Give your own words inline help by
putting a quoted `#c` comment immediately before the name in an entered
map, before `def` or before a slider declaration.

```stor
{ #c "Play the two rhythms on alternate bars."
  answer ( [ [ X . x . ] [ . x X x ] ] alt )
} enter
answer hat
```

The [editor](src/editor.ts) uses the [Form tokenizer](src/syntax.ts) to
[read bindings](src/complete.ts) in draft order. It finds the innermost
visible declaration and uses its comment, even before you run the edit.
A `#c` that discards a vector or map stays out of help. The running VM
also supplies names created at runtime. They appear in suggestions even
when there’s no source declaration to show.

In **Sources**, open **Music** files for the library and block templates,
or a file under **Presets** for a complete piece. The editor and audio
code follow. Expand **Runtime** for the worker and VM.

## STORM execution and the STORK vocabulary

[STORM](wat/storm.wat) takes one form at a time from the instruction
stream. It resolves a symbol in the innermost context that defines it
and evaluates the result. A byte tagged 6 invokes an opcode. A vector
tagged 6 puts its contents at the front of the stream. Every other form
goes on the data stack.

[STORK](src/stork.stor) starts with a map and `%8` (`enter`). Its
128 bindings include names for the 46 fixed opcodes, constants and
words written in Form. For example, try this in the [VM](https://formic.id/toy).

```stor
def twice ( dup + )
#u8 21 twice
'ha twice
```

The stack now holds `#u8 42` and `'haha`. The same word doubles a number
or repeats a string because `+` works on both.

`enter` pushes any form onto the context stack. Only maps participate
in symbol lookup. `def` needs a map on top so it can add a binding.
`leave` removes the innermost context.

The [complete dictionary](https://formic.id/#stork) lists each word.
Here are some of the primitives used to build the rest.

| Word | Stack effect | Behavior |
| --- | --- | --- |
| `cast` | `value kind → value′` | Convert to a destination given by its U8 kind number. Casting to the current kind leaves the value unchanged. |
| `tag` | `value number → tagged` | Wrap the value in a U64 tag. |
| `split-tag` | `tagged → value number` | Undo one layer of tagging. STORK's `untag` keeps the value and `tag-number` keeps the number. |
| `literal` | `→ form` | Read the next form from the instruction stream as data. |
| `pick` | `… depth → … value` | Copy the value at an integer depth. Zero is the top after removing the depth. |
| `roll` | `… depth → … value` | Move the value at that depth to the top. The other values keep their relative order. |
| `if` | `test yes no → …` | Evaluate `yes` for `#t` or `no` for `#f`. |

STORK defines `when` as `( [ ] if )`. It supplies an empty false branch.
Use `when` in place of `%40`.

`if`, `when`, `cond`, `while` and `do-while` require a boolean condition.
Only `#t` and `#f` are valid. Every other value, including `#u8 0` and
`#u8 1`, raises a type error. Use an explicit comparison such as
`dup #u32 0 >` to stop a countdown at zero.

STORK uses `pick` (`%49`) to copy values and `roll` (`%47`) to move them.
Both count from zero after popping the depth. For example,
`'A 'B 'C 'D #u8 3 roll` leaves `'B 'C 'D 'A`. With `pick` the same
input leaves `'A 'B 'C 'D 'A`.

```stor
dup   ( #u8 0 %49 )
over  ( #u8 1 %49 )
over2 ( #u8 2 %49 )
swap  ( #u8 1 %47 )
rot   ( #u8 2 %47 )
```

Use `swap` in place of `%51` and `rot` in place of `%50`.
These definitions use literal opcodes so that a local name like the
`roll` slider in Test Card cannot redirect them. The lookup cache can
skip pushing a constant U8 depth when both instructions fit the remaining
budget. Single-stepping still shows the quotation, depth and opcode.

`%` keeps the integer remainder with `/% nip`. Use it in place of `%69`.
`noop` runs an empty quotation. `>` and `>=` swap the operands before
calling `<` and `<=`. Use these names in place of the old `%1`, `%73` and
`%76`. Use `dup`, `over` and `over2` in place of `%36`, `%37` and `%38`.

Use `clear-stream` in place of `%10`. STORK defines it as
`( <stream ( lpop drop size discard-stream ) )`. The snapshot starts
with the inner quotation itself. Removing that leaves exactly the pending
instructions, even when there are none. Taking the snapshot copies one
reference per instruction. `discard-stream` then advances the stream
by that count in constant time.

`stor>` (`%53`) reads a string and pushes each STOR form as data.
`json>` (`%57`) reads exactly one JSON value with the same reader as
`vm.recvJSON` and `vm.runJSON`. It works in any VM with STORK loaded.
Invalid input faults and leaves the original string on the stack.
JSON arrays become vectors and objects become maps with string keys.
Integer tokens in the signed 64-bit range produce I64s. All other numbers
produce F64s, so `'[1,1.0,1e0] json>` gives `[ #i64 1 #f64 1.0 #f64 1.0 ]`.

The [browser bindings](wat/browser.js) for the interactive VM and Life
provide `js` in place of `%13`. Its opcode depends on the host. Form no
longer exposes `>sap` (`%58`). Host callbacks can read the inspector’s
SAP representation with `args.sap(i)`.

The conversion words all use `cast` (`%68`). For example, `>u8` expands
to `U8Kind cast`. Both names use ordinary STORK lookup.
A program can also compute the destination at runtime with `kind`.
For programs using raw opcodes, replace `%82` through `%96` with the
corresponding words in [STORK](src/stork.stor). The old `%5` is now
`%5 %48` (`split-tag drop`). The spelling `untag` still works.

STORK defines `dip`, `map`, `each` and `frequencies` in Form.
`dip` sets one value aside while a quotation runs. It appends a literal
instruction and the saved value to the quotation, so even a symbol or
an opcode comes back as data. For example, `#u8 3 'saved [ dup + ] dip`
leaves `#u8 6 'saved`.

`map` runs a quotation on each vector element from left to right.
It uses `dip` to hide the index during each call and to save the top
result while processing the remaining elements. As the calls return,
`lpush` builds the result in order. In `[ #u8 3 #u8 5 ] [ dup + ] map`,
the quotation sees 5 on its second call while 6 waits on the instruction
stream. The final result is `[ #u8 6 #u8 10 ]`.

`each-index` takes a U32 count and a quotation. For example,
`#u32 3 [ i ] each-index` leaves `#u32 0 #u32 1 #u32 2`.

`each` builds a sequence of literal values and calls, then runs the
sequence in the caller’s scope. Each call sees what the last one left
on the stack. `each-kv` converts a map to a vector of pairs and uses
`each` to visit them in insertion order. `dissoc` copies all entries
except the requested key, returning the original map if the key is absent.
`frequencies` counts occurrences in a map with U64 values.

For programs that used raw opcodes, replace `%26`, `%27` and `%28` with
`each-kv`, `frequencies` and `dissoc` respectively. Use `map` for a full
traversal. Its former internal step `%41` is retired.

### Calling Form from JavaScript

Use `form` from the [browser loader](form.js) or install
[`@formic.id/storm`](wat/npm/README.md) to run source and saved Wasm
modules. For compilation, [`@formic.id/compiler`](compiler/npm/README.md)
includes the same runtime. JavaScript calls Form words as methods.
Form calls the JavaScript functions you supply by name.

```js
import { form } from "https://formic.id/form.js";

const source = "def sumSquares ( square swap square + )";
const words = { square: x => x * x };
const app = await form(source, words);
console.log(app.sumSquares(3, 4)); // 25
```

The loader interprets source by default. Use
`await form(source, words, { compiled: true })` to compile it first.
In an [HTML page](https://formic.id/#embedding), `await form(words)` reads
inline and external `application/x-stor` scripts in document order.
The call to `app.sumSquares` stays the same in all three cases.

Each call starts with a fresh stack and keeps the program's definitions.
A JavaScript callback that returns `undefined` pushes nothing. Return
`form.undef` to push Form's `#u`.

Calls return synchronously until a JavaScript word returns a Promise.
Then the call returns a Promise too. Form continues with the resolved
value on its stack. Await that call before starting another on the same
session. See the [interop guide](compiler/README.md#javascript-interop)
for value conversions, asynchronous callbacks and typed functions.

### Compiling Form to WebAssembly

In the [interactive VM](https://formic.id/toy), select **factorial** and
**compile & run Wasm**. Repeat with **fibonacci**. To see the code a recursive
word builds and executes at runtime, try [doublings](src/examples/doublings.stor).
It leaves both the quotation and the answer, `#u32 48`. Each run starts in
a [fresh worker](src/toy-compiler-worker.ts) with STORK and an empty stack.
The program sees only the editor contents. Use **submit to STORM** for
the interactive stack, definitions from earlier submissions, optional
page JavaScript and single stepping.

The [compiler](compiler/compile.wat) shares STORM’s [STOR reader](wat/stor.wat)
and uses [STORK](src/stork.stor) by default to resolve words. The compiler itself
imports `host.parseFloat`. The [emitter](compiler/emit.wat) writes Wasm
directly. The playground reports when a module includes STORM and how
many parts of the program it compiled to native Wasm alongside it.

| Example | Output | Result |
| --- | --- | --- |
| [factorial](src/examples/factorial.stor) | Typed module with no imports | `2432902008176640000n` |
| [fibonacci](src/examples/fibonacci.stor) | Typed module with a recursive Wasm function | `75025n` |
| [sum](src/examples/sum.stor) | STORM and a native loop in one module | A map containing the sum of squares |

Save [hello.stor](public/hello.stor) and use the
[compiler package](compiler/npm/README.md) to build two files with pnpm.

```sh
echo 'x dup *' > square.stor
pnpx @formic.id/compiler square.stor square.wasm x=u32
pnpx @formic.id/compiler --link hello.stor hello.wasm
```

Serve both Wasm files alongside your page. The typed module records its
signature, so `form` can load it as a function. The `--link` option keeps
STORM and the definitions in `hello.wasm`, so `form` opens a session.

```js
import { form } from "https://formic.id/form.js";

const square = await form(fetch("square.wasm"));
console.log(square(7)); // 49

const missions = await form(fetch("hello.wasm"), { random: Math.random });
console.log(missions.greet("Ada"));
```

Use `--no-stork` to compile with only opcodes, inputs and your own words.

Try the downloads locally or compile the examples from the repository
root after `pnpm install`.

```sh
pnpm build:compiler
pnpm compile src/examples/factorial.stor wasm/factorial.wasm
pnpm compile src/examples/fibonacci.stor wasm/fibonacci.wasm
pnpm compile src/examples/sum.stor wasm/sum.wasm
pnpm exec node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { form } from "./compiler/npm/index.mjs";
import createVM from "./wat/runtime.js";

const factorial = await form(readFileSync("wasm/factorial.wasm"));
console.log(factorial()); // 2432902008176640000n

const fib = await form(readFileSync("wasm/fibonacci.wasm"));
console.log(fib()); // 75025n

// Inspect the whole stack left by a top-level program.
const vm = await createVM(readFileSync("wasm/sum.wasm"));
const [status, error] = JSON.parse(vm.runCompiled());
if (status[1] !== "HALT") throw Error(error[1] ?? status[1]);
console.log(vm.compiledStack()); // [ { 'sum #u64 333283335000 } ]
JS
```

#### Typed programs

In the factorial loop, `over` and `swap` rearrange references to Wasm
locals at compile time. The multiplication becomes `i64.mul`. The
JavaScript loader reads the input names, types and result kinds from
the module's `form.signature` custom section. It handles the
[Wasm calling convention](compiler/README.md#typed-calling-convention).
Try [squares](src/examples/squares.stor) for a vector result. The playground
reserves 65,536 slots for a typed collection.

The typed compiler returns the whole stack in order, from zero to 1,000
values. Try `#u64 42 xorshift64*` for a new state and a random value.
It supports `def`, `kind`, fixed-target numeric casts, integer division,
remainder, bit operations and shifts at every integer width. F16 inputs and
results round directly to binary16. A recursive word can compile to a Wasm
function if it takes one scalar and returns one of the same kind under
stable bindings. Both branches of `if` must produce matching stack types.
A `while` test must preserve its inputs and add a boolean. Its body must
preserve stack height and types, as must `each-index` and the loop state
of `do-while`. Use balanced `enter` and `leave` with
static dictionaries. The compiler can build quotations with `literal`
and vector operations, inline `dip`, `cond` and `eval`, and compile `each`
and `map` over typed input vectors. Multiple vectors and maps can share
a module. A write copies a collection if another stack slot needs its old
value. The command line accepts named inputs such as
`samples=f64[]` and `count=u32`. Declaring inputs on the command line
or calling `compile(source, signature)` in JavaScript selects the typed
compiler. It reports unsupported operations at compile time.

#### General programs

Without declared inputs, the [command line](compiler/compile.mjs) and
[playground](src/compiler.ts) use `compile.program(source, loadRuntime)`.
It first tries typed compilation. If the compiler reports a diagnostic,
the wrapper loads the matching `runtime.wasm` template and tries the
[general compiler](compiler/dynamic.wat). A JavaScript type error or
Wasm trap during compilation propagates directly. A returned
`resultKind` of 0 identifies a module linked with STORM.

The [general compiler](compiler/mixed.wat) can emit scalar expressions,
branches and loops directly inside a linked program. For example, in
**sum**, STORM parses JSON and looks up a limit. After `>u32` the compiler
knows the type of the limit. The loop uses Wasm locals and hands the final
sum back to STORM to build a map. The result field `nativeRegions` counts
these sections. An unknown call or a possible stream rewrite ends this
analysis.

The compiler emits calls for the remaining forms and embeds the source
and optional STORK library in the module. The [linked runtime](compiler/dynamic-runtime.wat)
checks the actual instruction and binding before using a predicted
operation. STORM evaluates changes to the stream or definitions, including
recursive calls and quotations built at runtime. The program can leave
any number of values on the stack.

The [JavaScript wrapper](wat/runtime.js) supplies the four imports
`host.pow`, `host.word`, `host.parseFloat` and `host.formatFloat`.
`vm.runCompiled()` returns JSON text encoding three SAP values
`[status, error, data]`. `vm.compiledStack()` prints the stack as STOR.
The linked module needs neither a separate copy of STORM nor the compiler
to run.

The playground distinguishes compilation errors from execution faults.
For example, an unclosed `[` fails compilation. A missing word compiles
and then faults when execution reaches it. The compiled worker supports
same-origin `fetch` just like the interpreter. Try **rule30** or **rule90**.
The host resumes the suspended module with the response map. Page JavaScript
stays disabled, even if enabled in the interactive VM.
**download .wasm** appears before execution and survives a fault or timeout.
The worker allows 30 seconds to compile and five seconds to run. Downloaded
programs have no instruction budget.

See the [compiler guide](compiler/README.md) for the supported types,
collection layout and JavaScript API. Run `pnpm bench:compiler` to
compare compiled and interpreted versions of the same audio and word
count programs.

### Building and testing STORM

The [build script](wat/build.mjs) combines the WAT files into `wasm/storm.wat`
and packs UTF-8 literals into one data segment. Short strings can share
storage with longer strings. Binaryen assembles `wasm/storm.wasm` with
debug names for `pnpm dev` and uses `wasm-opt -O3` with limited inlining and
local coalescing for production and tests. The homepage shows the exact
Brotli byte count for the smallest result across all three modes at quality
11 with 64 KiB and 4 MiB windows. The site tests check that the shared
STORM module stays under 8 KiB with Brotli. The [compiler build](compiler/build.mjs)
produces `wasm/compiler.wasm` and its matching `wasm/runtime.wasm` template.
Vite then compiles Life. To build just these modules, run
`pnpm build:compiler` followed by `pnpm compile public/life.stor wasm/life.wasm`.

Each STORM instance has a [moving heap](wat/heap.wat), [Form values](wat/form.wat), the
[STOR and JSON readers](wat/stor.wat), [numeric primitives](wat/numeric.wat)
and [SAP snapshots](wat/snapshot.wat). The [JavaScript host](wat/runtime.js)
transfers data, binds host words and provides floating-point
parsing, formatting and exponentiation.

The VM starts with two 64 KiB Wasm pages. The first holds I/O scratch
space, constants and shared records for `#u`, `#n`, `#t` and `#f`. Numbers and
tags take 16 bytes each. A symbol or collection uses a 24-byte header plus
its storage. The reader reuses temporary token space for numeric literals
and releases duplicate symbol spellings.

`vm.memoryUsage()` returns byte counts for `linear` (current Wasm memory)
and `heap` (allocated bytes beyond page zero). Calling `vm.collect()` first
lets you measure the live heap. Collection reclaims space for reuse inside
the instance. Wasm linear memory can grow but cannot shrink.

The [workspace controllers](src/evaluate.ts) use
`vm.runJSON(program, json, steps, drain)` to clear the data stack, queue
one JSON value followed by trusted code and run it. STORM checks the
step budget between instructions. `eval` and `if` can count an extra step
when they dispatch a quotation. Loaded definitions persist.

Parse the returned JSON string to get three SAP values
`[status, error, data]`. For example, on a fresh VM,
`JSON.parse(vm.runJSON("", "1", 10))` gives
`[[9, "HALT"], [1], [11, [32, "1"]]]`. With `drain` enabled, the call
returns and consumes the queued commands in place of the data stack.
It returns `null` if asked to drain without a command binding.
Programs and input have separate scratch buffers in the first Wasm memory
page. Larger inputs use the heap.

An explicit `halt` ends a synchronous `runJSON` call and discards its
remaining instructions. In the interactive VM, `halt` pauses with the
remaining stream intact. Press **run** or **step** to resume or use
`clear-stream` to discard it.

#### Low-level host bindings

For applications that need direct control over the VM, each instance can
bind one host vocabulary until `init()` resets it.
The optional `bindWords(vm, handlers)` helper accepts names mapped to
`[arity, callback]` pairs. Each word takes 0–255 arguments in stack order.
The callback can inspect the kind and value of each argument at runtime.
For example, this word uppercases strings and preserves every other Form.

```js
import { bindWords } from "./wat/runtime.js";

bindWords(vm, {
  uppercase: [1, args => args.kind(0) === 9 ? args.string(0).toUpperCase() : args.keep(0)],
});
```

`args.kind(i)` returns the same code as STORK's `kind`. `args.value(i)`
reads a JavaScript value. `args.integer(i)` and `args.string(i)` check the
kind first. `args.u32Keys(i)` copies a map’s U32 keys in insertion order
into a `Uint32Array`. `args.sap(i)` gives the SAP representation. Use these readers
only during the synchronous call. Return `args.keep(i)` to preserve an
input exactly, including narrow integer and float widths.

| JavaScript value | Input from Form | Result pushed onto the stack |
| --- | --- | --- |
| `form.undef`, `null`, boolean | `#u`, `#n`, `#t` or `#f` | Same kind |
| Number | Floats and integers up to 32 bits | F64 |
| BigInt | I64 or U64 | I64 if negative, U64 otherwise. Out-of-range values fault. |
| String | Str | Str, even for text like `"%0"` |
| Uint8Array | Copy of Bin | Bin |
| `{ stor: text }` | Symbol, tag, vector or map | One STOR form of any kind, pushed as data |
| `{ json: text }` | — | One JSON literal |
| `{ json: args.keep(i) }` | — | Parse a Str argument as JSON directly from its original bytes |

Return `YIELD` to suspend the VM, or return nothing to consume the arguments
without pushing a result. An exception or malformed result faults the VM
and leaves the arguments on the stack.

The browser [entry point](form.js) exports `form` and `compileFunction`.
The [async example](https://formic.id/#async) shows how a Promise
pauses a call and supplies its result. The VM controls described in this
section belong to the repository’s debugger and playground implementations.

Fetch, host words, batched commands and synchronous functions all use
consecutive opcodes starting at `%128`. For example,
`vm.bindFunctions({ atan2: Math.atan2 })` makes `#f64 1 #f64 0 atan2`
push π/2. Functions take one F64 per declared parameter in stack order.
Both binding styles borrow up to 255 stack slots in a single call.
The numeric adapter checks each F64 before calling the function. The kernel assigns no permanent opcodes to these words.
A number pushes an F64, a boolean pushes a Bool, and returning nothing
leaves no result. Type errors and thrown exceptions fault the VM.

Vectors and maps use copy-on-write storage. Reading through a temporary
second stack reference with `get`, `has` or `size` allows the next edit to
reuse the storage. Extra aliases, nested values and snapshots keep their
original contents.

STORM interns symbols by their exact bytes. All occurrences of a name in
one VM share its hash and cached binding. Entering a map of up to 32 entries
installs its symbol bindings directly and saves the ones they shadow.
Leaving restores those bindings in reverse order. Wider scopes invalidate
the cache in constant time and resolve names on demand. A map with no symbol
keys has no effect on lookup. After garbage collection, the VM rebuilds the
intern table from surviving symbols and resolves their bindings on first use.

STORM can execute a quotation directly from its vector. A tail call
continues in the next vector. A nested call puts the caller's remaining
instructions on the stream first. Before a word inspects the stream,
changes scopes or calls the host, the VM queues the unexecuted suffix.
It also switches back to individual steps near the debugger's instruction
limit, so the stack and pending instructions stay visible at each step.

The [CI workflow](.github/workflows/tests.yml) builds the site and runs
three suites. Each command builds the modules it needs, so you can run
any suite after `pnpm install`.

```sh
pnpm test run       # Site
pnpm test:wat       # STORM VM
pnpm test:compiler  # Compiler and comparisons with STORM
```

The [STORK suite](wat/test-stork.mjs) runs each example in a fresh VM
and checks its typed stack or fault. It checks the cases against the
loaded dictionary, so a new binding needs a test. It also checks all 256
opcode numbers, including unused numbers and unbound host slots.

### Benchmarking STORM

The [cross-runtime benchmarks](benchmarks/vms/README.md) compare STORM,
the original Nim VM, JSS and native Nim on word counts and audio analysis.

Run `pnpm build:wat` followed by `pnpm exec node benchmarks/vm.mjs` to time
the factorial, PRNG and Fibonacci examples. The benchmark excludes parsing,
checks that the data stack is consistent across runs and reports the median
of ten samples after two warmups.

To compare two revisions, install dependencies and run `pnpm build` in
both checkouts. From the newer one run the following command.

```sh
pnpm exec node benchmarks/compare.mjs /path/to/baseline --raw
```

Both revisions must support the Beats workspace compiler. The comparison
uses each checkout's own VM, STORK and examples. It alternates execution
order, checks the data stacks or Life frames for equality and reports the
median of 12 samples after six warmups. `--raw` also prints each sample in
milliseconds. The JSON round trip times input, evaluation, serialization
and JS decoding of 1,000 numbers. Other timings start after input parsing.
The symbol cases exercise many occurrences of one name, hot loops with and
without a hash collision, shadowing across 32 scopes, and repeated entry into
a 1,024-name map. Life includes frame transfer. Beats runs one bar each of
Techno, Jam and Drone, including in-program parsing. Drawing and audio
playback are excluded. History cases keep 257
versions of a 4,096-entry collection, then force collection and check the
edit boundaries outside the timed interval.

With Nix, `nix develop .#benchmarks` adds Playwright Core, headless Chromium,
Git, a C compiler, Nim and Emscripten. On Linux it also provides `taskset`.
See [the VM benchmark instructions](benchmarks/vms/README.md) for the
historical tool versions, JSS package and source checkouts.

Serve a production build on localhost and run [benchmarks/life.cjs](benchmarks/life.cjs)
with Chromium and Playwright Core. Setup commands are at the top of the file.
Pass one preview URL to measure five fresh page loads, or multiple URLs
for ten runs per build in alternating order. For example, start
`pnpm preview --port 4173` and run `pnpm exec node benchmarks/life.cjs http://localhost:4173`
in another terminal.
The benchmark reports the median at 128 × 128, 4 px and ∞.
Each run times 50 generation intervals from generation 2 to 52,
checks each population and verifies all three color counts at generation 52.
The result measures simulation frames delivered to the page, independent of
the monitor’s refresh rate.

With the same Chromium setup, run
`pnpm exec node benchmarks/ants.cjs http://localhost:4173 240 forage` to measure
the colony at 240 ticks/s and at ∞. The last two arguments select
the ant count and program. Each run starts on a fresh map, warms up
for 120 ticks and times at least 2,400 ticks using the displayed count.

## Barely Even Structured Text (BEST)

BEST splits bytes into symbols and strings. ASCII whitespace (space and
bytes 09–0D in hex) separates tokens outside double quotes and escapes.
An opening apostrophe prefixes a token that ends at whitespace or the end
of input. Double quotes enclose a token that may span lines.

| Quoting | Symbol | String |
| --- | --- | --- |
| Bare | `word` | — |
| Single | `\'word` | `'word` |
| Double | `\"two words"` | `"two words"` |

BEST preserves the quoting distinction. In
[STOR](#simple-textual-object-representation-stor), `[` opens a vector and
`\'[` is a symbol containing one byte. Once STOR has read a value, `>stor`
can choose a different spelling for it.

Inside a token, a backslash introduces an escape.

- `\'`, `\"`, `\\` and a backslash followed by a space stand for those
  literal characters. At the start of a token, `\'` and `\"` introduce
  quoted symbols as shown above.
- `\n`, `\r`, `\t`, `\f`, `\v` and `\b` encode newline, carriage return,
  horizontal tab, form feed, vertical tab and backspace.
- `\HH` encodes one byte and `\uHHHH` encodes a Unicode code point as
  UTF-8. Each `H` is a digit from `0` to `9` or `A` to `F`. BEST reads
  each escape separately. For characters above U+FFFF, type the
  character directly or escape each UTF-8 byte, as in `\F0\9F\90\9C` for 🐜.

## Simple Textual Object Representation (STOR)

STOR gives certain unquoted [BEST](#barely-even-structured-text-best)
symbols special meaning. The [reader and printer](wat/stor.wat) limit
nesting to 256 levels. Delimiters are separate tokens. Whitespace suffices
between elements, keys and values.

| Syntax | Meaning |
| --- | --- |
| `[ a b ]` | Vector of two symbols. |
| `( a b )` | Executable vector, short for `#6 [ a b ]`. |
| `{ a b c d }` | Map with two key/value pairs. Repeated keys keep their first position and last value. |
| `#u`, `#n`, `#f`, `#t` | Undefined, null, false and true. |
| `#e` | Elided cycle. STORM rejects program source containing this marker. |
| `#c form` | Comment. Read and discard one complete form. |
| `#b "\00\FF"` | Binary containing the two bytes of the string. |
| `#B "AP8="` | The same bytes encoded in base64url. |
| `#42 form` | Wrap one form with a CBOR-style tag. The tag is an unsigned 64-bit decimal integer. |
| `%48` | STORM primitive, short for `#6 #u8 48`. The decimal opcode must fit a U8 (0 through 255). |

A comment can cover a string, a typed number or an entire nested structure.
For example, `[ a #c [ b c ] d ]` reads as `[ a d ]`. Everything after the
discarded form on the same line still counts.

A bare `42` is a symbol. Write a number in decimal after its type.
Underscores can follow digits, including in an exponent.

- Unsigned integers use `#u8`, `#u16`, `#u32` or `#u64`, as in `#u64 0`.
- Signed integers use `#i8`, `#i16`, `#i32` or `#i64`, as in `#i32 +299_792_458`.
- Floats use `#f16`, `#f32` or `#f64`, as in `#f32 +3.14` or `#f64 6.626068e-34`.
  They use binary16, binary32 and binary64 precision respectively and
  also accept `inf`, `+inf`, `-inf` and `nan`. For example, `#f16 2049` rounds
  to 2048, the even choice between two adjacent binary16 values.

Integer literals and strings converted to integers must fit the destination.
Both `#i8 128` and `'128 >i8` fault. Integer arithmetic and integer casts
wrap at the result width, so `#u8 128 >i8` gives `#i8 -128`. Widening a
negative integer sign-extends it. Float-to-integer casts truncate toward
zero and clamp to the destination range. NaN converts to zero.
For example, `#f64 128 >i8` gives `#i8 127`.

Indices, stack depths, stream counts and shift counts take integers of any
width. A negative or oversized index is out of bounds. `has` returns `#f`
and `get` faults, even if the low 32 bits would name an existing element.
Maps accept any Form as a key. Shift counts reduce modulo the width of
the left operand. Signed right shifts extend the sign bit.

## Binary Equal Alternative to Structured Text (BEAST)

BEAST encodes each [BEST](#barely-even-structured-text-best) token as a
[CBOR](https://cbor.io/) byte string containing its decoded bytes.
An optional tag records the token’s kind and quoting.

- Untagged for a bare symbol
- Tag 7 for a single-quoted symbol
- Tag 8 for a double-quoted symbol
- Tag 9 for a single-quoted string
- Tag 10 for a double-quoted string

This mapping preserves BEST tokens across a round trip. Whitespace between
tokens and the original spelling of escapes can change. BEAST can save
space on binary data and lets implementations reuse CBOR libraries.
