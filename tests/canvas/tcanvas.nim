import std/[algorithm, deques, strutils, unittest], best, canvas, form, json, jsony, stor, storm

proc load(vm: var VM, source: string) =
  vm.addr.stream_in(source.parse.parse[0])

suite "optional canvas bindings":
  test "frame labels and errors survive JSON transport through a C string":
    var controls: string
    for i in 0..31: controls.add(char(i))
    let packet = (FAULT, controls, Frame(labels: @[("label", controls)]))
    let encoded = packet.toJson()
    check encoded.find({'\0'..'\31'}) == -1
    check ($encoded.cstring).fromJson(typeof(packet)) == packet

  test "a plain VM cannot use host words or invoke them by opcode":
    for source in ["canvas-event", "%128", "%255"]:
      var vm = initVM()
      vm.load(source)
      vm.addr.advance()
      check vm.status == FAULT

  test "frame yields and resumes with events in order":
    var vm = initVM()
    let screen = vm.installCanvas()
    vm.load("""
      #u8 24 #u16 32 canvas-size "#aabbcc" canvas-clear
      canvas-event #i32 -1 frame
      canvas-event canvas-event canvas-event #u8 0 frame 'done
    """)
    vm.addr.advance()
    check vm.status == YIELDED
    let first = screen.takeFrame()
    check first.delay == -1
    check first.rects == @[(0, 0, 24, 32, "#aabbcc")]
    screen.input(["step".reform].reform)
    screen.input(["click".reform, 5'i64.reform, 9'i64.reform].reform)
    vm.addr.advance(100)
    check vm.status == YIELDED
    check vm.data.reform.print == "[ #u [ 'step ] [ 'click #i64 5 #i64 9 ] #u ]"
    let second = screen.takeFrame()
    check (second.width, second.height, second.delay) == (24, 32, 0)
    check second.rects.len == 0
    vm.addr.advance()
    check vm.status == HALT
    check vm.data[^1].str == "done"

  test "bad arguments fault without drawing":
    for source in ["canvas-size", "#u64 4294967297 #u8 1 canvas-size",
                   "'#123456 canvas-clear", "#u8 1 #u8 1 canvas-size 'red canvas-clear",
                   "#i32 -2 frame", "#t frame", "'name #u8 0 canvas-label"]:
      var vm = initVM()
      let screen = vm.installCanvas()
      vm.load(source)
      vm.addr.advance()
      check vm.status == FAULT
      check screen.takeFrame().rects.len == 0

proc cells(frame: Frame, pitch: int, colors: openArray[string]): seq[(int, int)] =
  for rect in frame.rects:
    if rect.color in colors:
      let side = if pitch >= 3: pitch - 1 else: pitch
      check (rect.w, rect.h) == (side, side)
      result.add((rect.x div pitch, rect.y div pitch))
  result.sort()

proc liveCells(frame: Frame, pitch: int): seq[(int, int)] =
  frame.cells(pitch, ["#ffffff", "#ffff00"])

suite "life.stor":
  setup:
    var vm = initVM()
    let screen = vm.installCanvas()
    var scripts: seq[string]
    vm.evalJS = proc(source: string) = scripts.add(source)
    const stork = staticRead("../../src/stork.stor")
    const life = staticRead("../../public/life.stor")
    vm.load(stork)
    vm.load(life)

    proc tick(event = ""): Frame =
      if event != "": screen.input(event.jsonForm.refer)
      for batch in 1..10:
        vm.addr.advance(500_000)
        if vm.status != RUNNING: break
      check vm.status == YIELDED
      screen.takeFrame()

  test "installs the canvas adapter once before the first frame":
    check ("generation", "0") in tick().labels
    require scripts.len == 1
    check "stor-frame" in scripts[0]
    check "stor-input" in scripts[0]
    discard tick()
    discard tick("""["reset"]""")
    check scripts.len == 1

  test "each reset starts a new pattern at generation zero":
    let first = tick()
    check ("scale", "4 px") in first.labels
    check (first.width, first.height) == (128 * 4, 128 * 4)
    check first.delay == 0
    check ("fps", "∞") in first.labels
    check ("generation", "0") in first.labels
    var previous = first.liveCells(4)
    check previous.len > 0
    check tick("""["pause"]""").delay == -1
    check ("population", "0") in tick("""["clear"]""").labels
    check ("generation", "1") in tick("""["step"]""").labels
    for i in 1..2:
      let fresh = tick("""["reset"]""")
      check (fresh.width, fresh.height) == (first.width, first.height)
      check fresh.delay == first.delay
      check ("pause", "pause") in fresh.labels
      check ("generation", "0") in fresh.labels
      let cells = fresh.liveCells(4)
      check cells.len > 0
      check cells != previous
      check ("population", $cells.len) in fresh.labels
      previous = cells

  test "a blinker crosses both edges on a rectangular board":
    discard tick()
    discard tick("""["clear"]""")
    discard tick("""["width",23]""")
    let board = tick("""["height",9]""")
    # Draw a horizontal blinker centered on the top-left cell.
    for x in [board.width - 2, 2, 6]:
      discard tick("""["click",""" & $x & ",2]")
    let vertical = tick("""["step"]""")
    check vertical.delay == -1
    check ("generation", "1") in vertical.labels
    check ("population", "3") in vertical.labels
    check vertical.cells(4, ["#ffffff"]) == @[(0, 0)]
    check vertical.cells(4, ["#ffff00"]) == @[(0, 1), (0, 8)]
    check vertical.cells(4, ["#5599ff"]) == @[(1, 0), (22, 0)]
    check tick("""["step"]""").liveCells(4) == @[(0, 0), (1, 0), (22, 0)]

  test "births, survivors and deaths match a full scan after toggling cells":
    const cols = 11
    const rows = 9
    type Board = array[cols, array[rows, bool]]
    discard tick()
    discard tick("""["clear"]""")
    discard tick("""["width",""" & $cols & "]")
    discard tick("""["height",""" & $rows & "]")
    discard tick("""["scale",1]""")
    var board: Board
    var frame: Frame
    # Crowd the corner across both seams, isolate one cell and toggle another off.
    for (x, y) in [(10, 8), (0, 8), (1, 8), (10, 0), (0, 0), (1, 0),
                   (10, 1), (0, 1), (1, 1), (6, 4), (2, 0), (2, 0)]:
      board[x][y] = not board[x][y]
      frame = tick("""["click",""" & $x & "," & $y & "]")
    for generation in 0..4:
      if generation > 0: frame = tick("""["step"]""")
      var future: Board
      var births, survivors, deaths: seq[(int, int)]
      for x in 0..<cols:
        for y in 0..<rows:
          var neighbors = 0
          for dx in -1..1:
            for dy in -1..1:
              if dx == 0 and dy == 0: continue
              if board[(x + dx + cols) mod cols][(y + dy + rows) mod rows]:
                inc neighbors
          future[x][y] = neighbors == 3 or (board[x][y] and neighbors == 2)
          if board[x][y]:
            if future[x][y]: survivors.add((x, y))
            else: deaths.add((x, y))
          elif future[x][y]:
            births.add((x, y))
      check ("generation", $generation) in frame.labels
      check ("population", $(survivors.len + deaths.len)) in frame.labels
      check frame.cells(1, ["#ffffff"]) == survivors
      check frame.cells(1, ["#ffff00"]) == deaths
      check frame.cells(1, ["#5599ff"]) == births
      board = future

  test "scale preserves a wrapped block and maps clicks at both extremes":
    discard tick()
    discard tick("""["clear"]""")
    let small = tick("""["scale",1]""")
    check (small.width, small.height) == (128, 128)
    discard tick("""["template","block"]""")
    let corners = @[(0, 0), (0, 127), (127, 0), (127, 127)]
    check tick("""["click",127,127]""").liveCells(1) == corners
    check tick("""["step"]""").liveCells(1) == corners
    let large = tick("""["scale",24]""")
    check (large.width, large.height) == (128 * 24, 128 * 24)
    check ("scale", "24 px") in large.labels
    check ("generation", "1") in large.labels
    check large.delay == -1
    check large.liveCells(24) == corners
    discard tick("""["template","cell"]""")
    check tick("""["click",3071,3071]""").liveCells(24) == corners[0..2]

  test "a 1024 by 1024 board wraps and edits the final cell at maximum scale":
    discard tick()
    discard tick("""["clear"]""")
    let wide = tick("""["width",1024]""")
    check (wide.width, wide.height) == (4096, 512)
    discard tick("""["height",1024]""")
    let large = tick("""["scale",24]""")
    check (large.width, large.height) == (24576, 24576)
    let corners = @[(0, 0), (0, 1023), (1023, 0), (1023, 1023)]
    discard tick("""["template","block"]""")
    check tick("""["click",24575,24575]""").liveCells(24) == corners
    check tick("""["step"]""").liveCells(24) == corners
    discard tick("""["template","cell"]""")
    let edited = tick("""["click",24575,24575]""")
    check edited.liveCells(24) == corners[0..2]
    check edited.cells(24, ["#5599ff"]) == @[(1023, 1023)]
    check tick("""["step"]""").liveCells(24) == corners
    check tick("""["width",1023]""").liveCells(24) == corners[0..1]

  test "templates, resizing and speed changes preserve a paused board":
    discard tick()
    discard tick("""["clear"]""")
    discard tick("""["scale",7]""")
    discard tick("""["template","glider"]""")
    let placed = tick("""["click",9,9]""")
    check ("population", "5") in placed.labels
    let wide = tick("""["height",9]""")
    check (wide.width, wide.height) == (128 * 7, 9 * 7)
    let square = tick("""["width",9]""")
    check (square.width, square.height) == (9 * 7, 9 * 7)
    let tall = tick("""["height",128]""")
    check (tall.width, tall.height) == (9 * 7, 128 * 7)
    check ("population", "5") in tall.labels
    check tick("""["width",128]""").liveCells(7) == placed.liveCells(7)
    let paused = tick("""["speed",8]""")
    check paused.delay == -1
    check ("fps", "8/s") in paused.labels
    check paused.liveCells(7) == placed.liveCells(7)
    check tick("""["pause"]""").delay == 125
    let fast = tick("""["speed",21]""")
    check fast.delay == 0
    check ("fps", "∞") in fast.labels
    check tick("""["speed",1]""").delay == 1000
