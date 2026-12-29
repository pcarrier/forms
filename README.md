# formic.id

[Notes](notes.md) · Language reference on formic.id
([BEST](https://formic.id/#best), [BEAST](https://formic.id/#beast),
[STOR](https://formic.id/#stor), [STORM](https://formic.id/#storm),
[STORK](https://formic.id/#stork))

## Running Form in the browser

Use Node.js 24 and pnpm 12. Run `pnpm install`, then `pnpm dev`.
The STORM VM is written in WebAssembly Text (WAT). The build assembles
it with Binaryen. Run `pnpm build` for the static site in `dist/` and
`pnpm preview` to serve it locally. Restart the dev server after editing WAT.

The homepage links to nine independent pages.

- `/toy` opens the interactive VM with examples, stepping and stack inspection.
  Try [fizzbuzz](src/examples/fizzbuzz.stor) to see how `cond` handles
  numbers divisible by both three and five.
  Select **rule90** and submit to grow a Sierpiński triangle in the
  Data column. Change the seed or try rule 110. **rule30** downloads
  Rule 30 as a [CBOR program](public/rule30.cbor). Both examples fetch
  the same [Form renderer](public/automaton.stor) and run with page
  JavaScript disabled.
- `/life` runs [Conway’s Game of Life](public/life.stor) in a worker.
  The default board is 128 × 128 cells at 4 px
  per cell. Width and height each range from 9 to 1024. Resizing keeps the
  overlapping area. Scale changes the cell size from 1 to 24 px without
  changing the board. Speed defaults to ∞ (unbounded). The slider also
  supports 1–20 generations per second. The board keeps its scale and scrolls
  only when it exceeds the viewport. Choose **fullscreen** to see the board
  on its own. Browsers that cannot enter fullscreen use a lightbox.
  Press Escape or choose **exit fullscreen** to return.
  Boards exceeding 4096 px on either side or 16 million pixels in total
  draw only the visible area.

  Life generates its starting board by scattering templates with a seeded
  generator in Form. Reloading repeats the first arrangement. Reset generates
  another one. Select a template and click to place its top-left corner.
  Both placement and evolution wrap horizontally and vertically. White cells
  survive and yellow cells die. Blue cells will be born on the next step
  and do not count toward the current population.

  The **Sources** section below the board links to the Form programs, page
  markup and styles, browser code and VM implementation.
- `/beats` is a live coding notebook with a prefilled, editable
  [Form library](src/beats/library.stor). Press **play** to hear the score.
  Each block shows its output beside the code, with a moving playhead for
  musical patterns. On narrow screens the output sits below the block.
- `/ants` starts with 220 ants running [Forage](public/forage.stor).
  Drop food, draw walls or move the nest.
  Yellow crumbs travel home along the glowing pheromone trails. Choose
  **Inspect** and click an ant to pause the colony and step through its
  next decision in the VM. Escape closes the inspector.
- `/plot` draws fourteen editable Form sketches with a programmable pen.
  In [Vortex](src/plot/vortex.stor), change the angle from 91° to 90°
  to unwind the pinwheel into a square spiral. Press **Trace** to watch
  the pen or drag the timeline to see any stroke.
- `/picture` compiles Form to a GLSL fragment shader. Change `dusk` to `sea` in
  [Plasma](src/picture/plasma.stor), press **Play** and adjust the rings.
- `/text` runs nine editable generators. Follow the calls in
  [Night shift](src/text/night.stor), solve [Alibi](src/text/alibi.stor) or
  draw a [night train map](src/text/metro.stor). The word `link` takes the
  story so far, a caption and a destination seed. Each choice reopens the
  current draft at that seed, so you can share a scene or go back a turn.
- `/yourself` compares a program with its output. The [quine](src/yourself/quine.stor)
  reproduces all 33 bytes. **Run output** feeds the result back as the next
  program. Try [Tick tock](src/yourself/clock.stor) and add a third word.
- `/factory` gives you eight orders to fill using six stack operations.
  The top crate is on the right. Select `swap` then `dup` for the first order.
  The [factory](src/factory/workspace.stor) runs each operation in STORM.

**Sources** shows separate Brotli sizes for the page and its runtime. **Page**
counts the main file list, examples and editable STOR blocks. **Runtime** counts
the files in the folded list, including any debugger, with the compiled WASM
module counted once in place of its WAT files. Each bar shows the language
mix within that group. TS/JS includes TSX. The build compresses each original
file separately at quality 11 and excludes third-party dependencies.

Open **Interactive VM debugger** at the bottom of `/life`, `/beats` or `/plot` to
inspect the running page’s VM. Expand entries in **Contexts**, **Data**
and **Stream**. Set an instruction count and press **step** to advance.
On `/life`, opening the debugger holds the simulation between frames.
Press **run** to advance to the next frame or close the debugger to
resume normal timing. On `/beats`, the debugger shows the most recent
bar. **Step** replays a finished bar from the start. **Run** finishes it.
On `/plot`, step through the most recent sketch to see SVG strokes accumulate
on the data stack beside the pen's position and heading.

### Form a picture

Each pixel program leaves three `#f64` values on the stack in red, green,
blue order. A channel at 0 is dark and 1 is full brightness. The origin is
in the center. `y` runs from −0.75 at the top to 0.75 at the bottom. In a
4∶3 frame `x` runs from −1 to 1. Wider frames show more on either side.
`t` counts seconds and loops at 4π. Negative speeds play backwards.

Declare a [slider](src/picture/controls.stor) at the top of the program.
Give it a name, minimum, maximum, step, optional unit and a default of type `#f64`.

```stor
[ rings 1 50 1 ] #f64 12 slider
r rings * t - prism
```

In a worker, STORM runs a [compiler written in Form](src/picture/pack.stor).
It resolves words against [STORK](src/stork.stor), the
[picture library](src/picture/library.stor) and the slider bindings.
It expands immediate definitions, inlines quotations for `eval` and emits
GLSL branches for `if` and `when`. Both paths must leave the same stack
types. Try [Eclipse](src/picture/eclipse.stor) for nested branches or
[Loom](src/picture/loom.stor) to see `when` alternate the threads.

Open **Inside the shader** to see the packed instructions. Expand
**Generated GLSL** to see the [fragment shader](src/picture/shader.ts) that
[WebGL 2 compiles](src/picture/gpu.ts). Stack slots become variables.
In [`x dup y`](https://formic.id/picture#code=x+dup+y), `dup` becomes
`s1 = s0;`. Slider values travel as uniforms, so dragging a slider reuses
the compiled shader.

The compiler allows 160 packed instructions, 16 stack slots, 16 nested
calls and 512 steps across the paths it checks. WebGL uses 32-bit floats.
Programs that exceed these limits or need unsupported operations run in
the WebAssembly VM. Uncheck **Use WebGL when possible** to compare the
64-bit result.

Press **F** for fullscreen. **Auto** framing fills the screen.
**Resolution** defaults to 100%, one sample per device pixel. Pick a
smaller percentage or a fixed pixel width to change the resolution of
both the live picture and its PNG.

### Form shapes

The sliders are part of the program. Try this in the editor.

```stor
[ angle 0 180 0.1 "°" ] #f64 91 slider
[ lines 1 1200 1 ] #u32 280 slider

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
[Dragon](src/plot/dragon.stor) reaches 32,768 strokes at 15 folds.

The [pen library](src/plot/pen.stor) calculates rotations and emits SVG
path segments in a worker with browser bindings disabled. The
[workspace](src/plot/workspace.stor) keeps a draft per example, fits the
drawing, controls playback and prepares shared links. The worker validates
and joins the strokes into one path and transfers offsets for seeking. The
workspace fits all the gallery thumbnails in one call. Edits run live with
limits of 4 KiB and 2,147,483,647 VM instructions per sketch. The browser
stops an unresponsive drawing worker after two minutes. A failed edit leaves the
last drawing visible. **Reset** restores the selected example.
**Copy link** includes code edits, slider values and ink in the URL fragment.
**Save SVG** downloads the complete drawing even while tracing.

### Form an ant colony

Switch examples while the colony runs. [Couriers](public/couriers.stor)
take two steps per tick. [Orbits](public/orbits.stor) spiral around the
nest, [Lace](public/lace.stor) traces loops, and [Weave](public/weave.stor)
turns away from fresh trails. Each example keeps its own edits until you
reload the page or open a shared colony. Press **Apply** or Ctrl/Command +
Enter to run an edit. **Restore code** brings back the selected example.

The map ranges from 256 × 192 to 1536 × 1024 in steps of 32. Resizing
scales the map, ants and trails together. Set the population to 1–2,000.
Speed starts at 30 ticks per second. Choose 1–20, 30, 60, 120, 240 or
slide all the way right to ∞ to run as fast as the browser allows.
**Copy link** starts a fresh colony with the current map, population,
speed, behavior settings and applied program. It leaves out trail history,
individual ants and delivery counts.

Try **Lace** with curiosity at 0% and a turn angle of 5°.
Increase curiosity to make the ants switch direction. Adjust stride to
change the size of the loops and evaporation to change how long they last.

Stork’s [`cond`](src/stork.stor) takes a block of alternating tests and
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

[The page](life.html) loads [life.stor](public/life.stor) as a single program.

```html
<canvas></canvas>
<script src="/life.stor" type="application/x-stor"></script>
<script type="module" src="/src/stor.ts"></script>
```

The [STORM kernel](wat/storm.wat) implements `js` as primitive `%13`.
[stork.stor](src/stork.stor) gives it its name. It consumes one string and
passes it to the VM’s JavaScript evaluator for side effects. A VM without
an evaluator faults. On `/toy`, check **allow page JavaScript** to enable it.

The embedded worker enables JavaScript and the optional [canvas words](wat/canvas.wat)
separately. The first `js` instruction in [life.stor](public/life.stor) installs
the canvas and input handlers once through the [STOR runner](src/stor.ts).
The worker queues scripts, frames and snapshots in order and continues
without waiting for a script result. Only embed trusted programs or enable
JavaScript for trusted input, since scripts run with the page’s privileges.

| Word | Stack effect | Behavior |
| --- | --- | --- |
| `canvas-size` | `width height →` | Set integer dimensions in pixels, up to 24576 per side. |
| `canvas-clear` | `color →` | Fill the canvas with a `"#rrggbb"` color. |
| `canvas-rect` | `x y width height color →` | Fill a rectangle. |
| `canvas-label` | `name text →` | Update a matching `data-stor-label` element. |
| `canvas-event` | `→ event` | Read a click or a `data-stor-event` control as a vector, or `#u` if empty. |
| `frame` | `milliseconds →` | Present the batch. Zero resumes immediately and −1 waits for input. |
| `js` | `source →` | Send source text to the VM’s JavaScript evaluator. |

### Fetching programs in the playground

The playground's [`fetch` binding](src/fetch.ts) takes a URL string or a
map with a `'url` and optional `'headers`. It yields while the worker makes
a same-origin GET without credentials or redirects. The result is a map
with `'status` and `'body`. The body is a string for UTF-8 text or binary
for `application/cbor+form`. Request errors and unsuccessful HTTP responses
fault the VM. The body limit is 32 KiB, or 48 KiB after STOR escaping.

The [rule30 example](src/examples/rule30.stor) defines a small `cbor>` decoder
for arrays of unsigned integers and tag-6 instructions. The bytes
`85 18 1e c6 18 33 c6 18 51 01 c6 18 4d` encode
`[ #u64 30 swap >> #u64 1 & ]`. The renderer runs this quotation for
each three-cell neighborhood to select one bit of the rule.

### Form beats

Playback starts on demand at 100% volume. Press **play**, edit a block,
then press Ctrl or Command + Enter to run it.
Select an expression first to inspect its value without changing the loop.
Escape returns to the live result. Add Shift to run the whole program.
Successful edits take effect on the next bar. A failed edit leaves the
last good loop playing. **Copy link** stores edits in the URL fragment.

Choose a piece to edit its tempo, scale, progression and sections. Each
pattern has its own playhead. The instrument blocks show the layers that
make each sound. Compare the gain envelope with the spectrogram beside it.
The browser renders a sample of each instrument offline, so you can see
how its frequencies change over time even with playback stopped. Move the
pointer over a spectrogram to read the time in milliseconds and frequency
in hertz. The logarithmic scale runs from 20 Hz at the bottom to 16 kHz
at the top.

#### Live controls

Any block can declare a [slider](src/plot/sliders.stor). Try this in
the first block of **blank**, then run `four-on-the-floor` below it.

```stor
[ tempo 60 180 1 bpm ] #u32 120 slider
[ shuffle 50 70 1 ] #u32 54 slider
tempo bpm A minor shuffle swing
```

Give the control a name, minimum, maximum, step and optional unit. The
default sets its type (`#u32`, `#i32` or `#f64`). Use the name in this
block or any later one. Drag the slider or enter a number to rerun the
last successful program without submitting unfinished edits. New sounds
take effect on the next unscheduled note. Changes to the clock or master
effects wait for the next bar. **Copy link** includes your settings.
Changing a declaration restores its default.

#### Singing a line

Choose **voices** in `/beats` and change the words before `chant`
or `sing`. Each note takes one syllable. A rest leaves the text in place.
Separate syllables with hyphens to guide the English spelling rules.
Inspect `"hello, world" lyric-words` to see how a line will split.
The words light up in time with the audio. The meters show the preview's
peak spectrum when stopped and the vocal output during playback.

Try this as a new block in **blank**. Swap `sing` for `chant` to send
the same line through the vocoder.

```stor
"1...3...5...3..." chord
'chord-sound layers
  saw #f64 0.5 pitch "we are the sound" sing
    #u32 24 vibrato #f64 0.94 legato
    #f64 0.22 gain #u32 290 hold #u32 390 ms mix
set 'patch 'chord set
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

#### Patterns and instruments

Choose **blank** for a silent score with seven starter instruments.
Keep the first block in A minor. Replace the second block with these
lines for a groove in 7/8 grouped as 2 + 2 + 3.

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
`seven eight meter` gives 14. A bar can hold 1 to 64 steps. Any nonempty
pattern repeats continuously across bar lines. Here the five-step hat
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

Change the number before `seed!` in the first block to hear a new take.
The [toy PRNG](src/examples/prng.stor) and all eight pieces use the same
`xorshift64*` from [Stork](src/stork.stor). A choice depends on the seed,
bar and a decision number. Revisit a bar and you get the same notes. Give
two parts the same decision number and they can agree on a fill.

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

In the sound blocks, `two above` adds a diatonic third, `three behind` delays a layer by
three steps and `echoes` mixes two progressively softer stereo repeats.
Edit a layer’s signal path in STOR with `route`. In the **blank** pluck
block, insert `#f64 0.4 room [ 'gain 'pan 'room ] route` before `mix`
to hear only the reverb. Add `'out` after `'room` inside the brackets
to hear the direct sound too.

Each bar runs in STORM from the editable [stork](src/stork.stor) and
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
as text so you can still share a program with a syntax error. The 64 KiB
limit counts the UTF-8 bytes in the blocks before the workspace quotes them.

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

Expand the blocks below the instruments to edit the words used by the music.
These definitions run first. A folded block shows its first line of code.
The editor highlights words the program defines,
including your own. **Sources** shows the page, editor and audio code.
Expand **Runtime** for the worker and VM.

### How Life advances

Each live cell stores its eight wrapping neighbors once and its own position
eight times. A single `frequencies` pass gives empty cells a score from 0 to 8
and live cells a score from 8 to 16. The rules table marks births at 3 and
survivors at 10 or 11. Only a score of 8 needs a membership check to tell
an isolated live cell from an empty cell surrounded by eight neighbors.
Survivors reuse their lists. The same pass draws the three colors and
builds the next board. The rules and rendering decisions are in [life.stor](public/life.stor).

The kernel provides these general operations for [stork](src/stork.stor).

| Word | Stack effect | Behavior |
| --- | --- | --- |
| `literal` | `→ form` | Read the next form from the instruction stream as data. |
| `each-kv` | `map quotation → …` | Push each key and value in insertion order, then run the quotation for that pair. |
| `frequencies` | `vector → map` | Count occurrences of each distinct form as unsigned 64-bit integers. |
| `dissoc` | `map key → map` | Return the map without the key. Missing keys leave the map unchanged. |
| `dup`, `over`, `over2` | `… → … value` | Copy the first, second or third value from the top of the stack. |
| `rot` | `a b c → b c a` | Rotate the top three values. |
| `if` | `test yes no → …` | Convert the test to a byte and evaluate `yes` for 1 or `no` for 0. |
| `when` | `test yes → …` | Like `if` with an empty false branch. |

These stack and branch words are Stork bindings to single primitives. You can
redefine them in a context. When stepping, the VM shows the resolved primitive
and then the selected instructions. It no longer steps through intermediate
stack operations from the old Stork definitions.

Stork's `map` takes a vector and a quotation. It runs the quotation on each
element from left to right and collects the top result of each call into
a new vector. Primitive `%41` keeps the next index and pending results on
the instruction stream. This lets a callback yield and resume without
copying the input or the growing result at every step.

### Building and testing STORM

The [build script](wat/build.mjs) combines the WAT files into `wasm/storm.wat`
and packs UTF-8 literals into one data segment. Short strings can share
storage with longer strings. Binaryen assembles `wasm/storm.wasm` with
debug names for `pnpm dev` and uses `wasm-opt -O3` with limited inlining and
local coalescing for production and tests. The homepage shows the exact
Brotli byte count for the smallest result across all three modes at quality
11 with 64 KiB and 4 MiB windows. The site tests check that all pages
share one Wasm module and that it stays under 8 KiB with Brotli.

Each worker owns a VM with a [moving heap](wat/heap.wat), [Form values](wat/form.wat), the
[STOR and JSON readers](wat/stor.wat), [numeric primitives](wat/numeric.wat)
and [SAP snapshots](wat/snapshot.wat). The [JavaScript host](wat/runtime.js)
transfers UTF-8 data, forwards script requests, and provides floating-point
parsing, formatting and exponentiation.

The [workspace controllers](src/evaluate.ts) use
`vm.runJSON(program, json, steps, drain)` to clear the data stack, queue
one JSON value followed by trusted code, run up to the step limit and get
`[status, error, data]` in one call. Loaded definitions persist. With
`drain` enabled, the call returns and consumes the queued commands in
place of the data stack. Programs and input have separate scratch buffers
in the first Wasm memory page. Larger inputs use the heap.

An explicit `halt` ends a synchronous `runJSON` call and discards its
remaining instructions. In the interactive VM, `halt` pauses with the
remaining stream intact. Press **run** or **step** to resume or use
`clear-stream` to discard it.

Each instance can bind one host vocabulary until `init()` resets it.
Fetch, canvas, batched commands and synchronous functions all use
consecutive opcodes starting at `%128`. For example,
`vm.bindFunctions({ atan2: Math.atan2 })` makes `#f64 1 #f64 0 atan2`
push π/2. Functions take one F64 per declared parameter in stack order.
The VM checks up to 255 arguments and passes them in one call through
a reusable buffer. The kernel assigns no permanent opcodes to these words.
A number pushes an F64, a boolean pushes a Bool, and returning nothing
leaves no result. Type errors and thrown exceptions fault the VM.

Vectors and maps use copy-on-write storage. Reading through a temporary
second stack reference with `get`, `has` or `size` allows the next edit to
reuse the storage. Extra aliases, nested values and snapshots keep their
original contents. Symbol lookups cache a binding until a relevant scope
changes or the heap moves. Keys with the same low five hash bits share
a cache generation, so collisions can trigger extra lookups.

Run `pnpm test run` for the site and `pnpm test:wat` for the VM.
Both commands rebuild the Wasm module before running the tests.

### Benchmarking STORM

Run `node wat/build.mjs` followed by `node benchmarks/vm.mjs` to time
the factorial, PRNG and Fibonacci examples. The benchmark excludes parsing,
checks that the data stack is consistent across runs and reports the median
of ten samples after two warmups.

To compare two revisions, install dependencies and run `pnpm build` in
both checkouts. From the newer one run the following command.

```sh
node benchmarks/compare.mjs /path/to/baseline --raw
```

Both revisions must support the Beats workspace compiler. The comparison
uses each checkout's own VM, Stork and examples. It alternates execution
order, checks the data stacks or Life frames for equality and reports the
median of 12 samples after six warmups. `--raw` also prints each sample in
milliseconds. The JSON round trip times input, evaluation, serialization
and JS decoding of 1,000 numbers. Other timings start after input parsing.
Life includes frame transfer, and Beats runs one compiled techno bar including its in-program
parsing. Drawing and audio playback are excluded. History cases keep 257
versions of a 4,096-entry collection, then force collection and check the
edit boundaries outside the timed interval.

Serve a production build on localhost and run [benchmarks/life.cjs](benchmarks/life.cjs)
with Chromium and Playwright Core. Setup commands are at the top of the file.
Pass one preview URL to measure five fresh page loads, or multiple URLs
for ten runs per build in alternating order. For example, start
`pnpm preview --port 4173` and run `node benchmarks/life.cjs http://localhost:4173`
in another terminal.
The benchmark reports the median at 128 × 128, 4 px and ∞.
Each run times 50 generation intervals from generation 2 to 52,
checks each population and verifies all three color counts at generation 52.
The result measures simulation frames delivered to the page, independent of
the monitor’s refresh rate.

With the same Chromium setup, run
`node benchmarks/ants.cjs http://localhost:4173 240 forage` to measure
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
  UTF-8. Each `H` is a digit from `0` to `9` or `A` to `F`.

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
| `%36` | STORM primitive, short for `#6 #u8 36`. In general, `%i` uses the low byte of the decimal integer `i`. |

A comment can cover a string, a typed number or an entire nested structure.
For example, `[ a #c [ b c ] d ]` reads as `[ a d ]`. Everything after the
discarded form on the same line still counts.

A bare `42` is a symbol. Write a number in decimal after its type.
Underscores can follow digits, including in an exponent.

- Unsigned integers use `#u8`, `#u16`, `#u32` or `#u64`, as in `#u64 0`.
- Signed integers use `#i8`, `#i16`, `#i32` or `#i64`, as in `#i32 +299_792_458`.
  The VM reads 8- and 16-bit integers at 32 bits and keeps the low bits.
- Floats use `#f16`, `#f32` or `#f64`, as in `#f32 +3.14` or `#f64 6.626068e-34`.
  They also accept `+inf`, `-inf` and `nan`. The current VM uses binary32
  precision for both `#f16` and `#f32` while keeping their kinds distinct.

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
