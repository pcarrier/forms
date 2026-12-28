import std/[deques, unittest], best, canvas, form, json, stor, storm

proc load(vm: var VM, source: string) =
  vm.addr.stream_in(source.parse.parse[0])

suite "optional canvas bindings":
  test "a plain VM cannot use host words or invoke them by opcode":
    for source in ["canvas-event", "%128", "%255"]:
      var vm = initVM()
      vm.load(source)
      vm.addr.advance()
      check vm.status == FAULT

  test "js evaluates the canvas adapter once before the first frame":
    var vm = initVM()
    let screen = vm.installCanvas()
    var calls: seq[string]
    vm.evalJS = proc(source: string) = calls.add(source)
    const stork = staticRead("../../src/stork.stor")
    const adapter = staticRead("../../public/canvas.stor")
    vm.load(stork)
    vm.load(adapter)
    vm.load("#u8 10 frame #u8 20 frame")
    vm.addr.advance()
    check vm.status == YIELDED
    check screen.takeFrame().delay == 10
    check calls == @[adapter.parse.parse[0][0].str]
    vm.addr.advance()
    check vm.status == YIELDED
    check screen.takeFrame().delay == 20
    check calls.len == 1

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

suite "life.stor":
  setup:
    var vm = initVM()
    let screen = vm.installCanvas()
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

  test "a blinker crosses both edges and reset restores the seed":
    let seed = tick()
    check seed.delay == 125
    check ("generation", "0") in seed.labels
    check tick("""["pause"]""").delay == -1
    check ("population", "0") in tick("""["clear"]""").labels
    # Draw a horizontal blinker centered on the top-left cell.
    for x in [seed.width - 9, 9, 27]:
      discard tick("""["click",""" & $x & ",9]")
    let vertical = tick("""["step"]""")
    check vertical.delay == -1
    check ("generation", "1") in vertical.labels
    check ("population", "3") in vertical.labels
    var live: seq[(int, int)]
    for rect in vertical.rects:
      if rect.w == 16: live.add((rect.x, rect.y))
    check live == @[(1, 1), (1, 19), (1, seed.height - 17)]
    check tick("""["reset"]""") == seed

  test "templates, resizing and speed changes preserve a paused board":
    discard tick()
    discard tick("""["clear"]""")
    discard tick("""["template","glider"]""")
    let placed = tick("""["click",9,9]""")
    check ("population", "5") in placed.labels
    let wide = tick("""["width",71]""")
    check (wide.width, wide.height) == (71 * 18, 18 * 18)
    let square = tick("""["height",71]""")
    check (square.width, square.height) == (71 * 18, 71 * 18)
    let tall = tick("""["width",36]""")
    check (tall.width, tall.height) == (36 * 18, 71 * 18)
    check ("population", "5") in tall.labels
    check tick("""["height",18]""") == placed
    check tick("""["speed",21]""").delay == -1
    let fast = tick("""["pause"]""")
    check fast.delay == 0
    check ("fps", "unbounded") in fast.labels
    check tick("""["speed",1]""").delay == 1000
