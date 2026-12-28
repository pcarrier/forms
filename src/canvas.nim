## Optional drawing and input bindings. A frame is a batch of drawing commands,
## not a snapshot of the program's data, contexts or continuation.
import std/[deques, strutils], form, storm

type
  Frame* = object
    width*, height*, delay*: int
    script*: string
    rects*: seq[tuple[x, y, w, h: int, color: string]]
    labels*: seq[tuple[name, text: string]]
  Canvas* = ref object
    pending: Frame
    events: RefDeq

proc input*(canvas: Canvas, event: Ref) =
  canvas.events.addLast(event)

proc takeFrame*(canvas: Canvas): Frame =
  result = move(canvas.pending)
  canvas.pending = Frame(width: result.width, height: result.height)

proc integer(r: Ref, lo, hi: int): int =
  # Check the range before narrowing to a Wasm32 int, even in danger builds.
  let value = case r.kind
    of I64: r.i64
    of U64:
      if r.u64 > hi.uint64: raise newException(Invalid, "canvas integer out of range")
      r.u64.int64
    of U32: r.u32.int64
    of U8, U16, I8, I16, I32: r[].toInt.int64
    else: raise newException(Invalid, "expected a canvas integer")
  if value < lo or value > hi:
    raise newException(Invalid, "canvas integer out of range")
  value.int

proc color(r: Ref): string =
  if r.kind != Str or r.str.len != 7 or r.str[0] != '#' or
      not r.str[1..6].allCharsInSet(HexDigits):
    raise newException(Invalid, "expected a #rrggbb color")
  r.str

proc installCanvas*(vm: var VM): Canvas =
  let canvas = Canvas()
  template batch: untyped = canvas.pending

  proc size(data: var RefDeq): Status =
    if data.len < 2: raise newException(Invalid, "canvas-size requires width and height")
    let width = data[^2].integer(1, 2048)
    let height = data[^1].integer(1, 2048)
    discard data.popLast
    discard data.popLast
    batch.width = width
    batch.height = height
    batch.rects.setLen(0)
    RUNNING

  proc clear(data: var RefDeq): Status =
    if batch.width == 0: raise newException(Invalid, "call canvas-size before drawing")
    if data.len < 1: raise newException(Invalid, "canvas-clear requires a color")
    let fill = data[^1].color
    discard data.popLast
    batch.rects.setLen(0)
    batch.rects.add((0, 0, batch.width, batch.height, fill))
    RUNNING

  proc rect(data: var RefDeq): Status =
    if batch.width == 0: raise newException(Invalid, "call canvas-size before drawing")
    if data.len < 5: raise newException(Invalid, "canvas-rect requires x, y, width, height and color")
    if batch.rects.len >= 65536: raise newException(Invalid, "too many rectangles in one frame")
    batch.rects.add((data[^5].integer(-2048, 2048), data[^4].integer(-2048, 2048),
                     data[^3].integer(0, 2048), data[^2].integer(0, 2048), data[^1].color))
    for i in 1..5: discard data.popLast
    RUNNING

  proc label(data: var RefDeq): Status =
    if data.len < 2 or data[^2].kind != Str or data[^1].kind != Str:
      raise newException(Invalid, "canvas-label requires a name and text")
    if batch.labels.len >= 256: raise newException(Invalid, "too many labels in one frame")
    batch.labels.add((data[^2].str, data[^1].str))
    discard data.popLast
    discard data.popLast
    RUNNING

  proc event(data: var RefDeq): Status =
    data.addLast(if canvas.events.len > 0: canvas.events.popFirst else: form().refer)
    RUNNING

  proc present(data: var RefDeq): Status =
    if data.len < 1: raise newException(Invalid, "frame requires a delay in milliseconds")
    batch.delay = data[^1].integer(-1, high(int32))
    discard data.popLast
    YIELDED

  proc inject(data: var RefDeq): Status =
    if data.len < 1 or data[^1].kind != Str: raise newException(Invalid, "js requires source text")
    batch.script = data.popLast.str
    YIELDED

  vm.addBindings([("js", Binding(inject)), ("canvas-size", Binding(size)), ("canvas-clear", Binding(clear)),
                  ("canvas-rect", Binding(rect)), ("canvas-label", Binding(label)),
                  ("canvas-event", Binding(event)), ("frame", Binding(present))])
  canvas
