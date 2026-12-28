import std/[deques, strutils], form, sap, storm

type Display* = object
  # Keep the last contexts alive so their identities remain valid between frames.
  contexts: RefDeq
  initialized: bool
  buffer*: string

proc sameContexts(a, b: RefDeq): bool =
  if a.len != b.len: return false
  for i in 0 ..< a.len:
    if not system.`==`(a[i], b[i]): return false
  true

proc escapeControls*(s: var string) =
  # jsony 1.1.5 leaves some control bytes (including NUL) unescaped.
  # Escape these on the JSON transport without changing the >sap primitive.
  let first = s.find({'\0'..'\31'})
  if first < 0: return
  var escaped = s[0 ..< first]
  for i in first ..< s.len:
    if s[i] < ' ': escaped.add("\\u00" & toHex(s[i].ord, 2))
    else: escaped.add(s[i])
  s = move(escaped)

proc update*(display: var Display, vm: VM) =
  # The worker delivers frames in order. A null context field reuses the last one.
  template dst: untyped = display.buffer
  dst.setLen(0)
  dst.add("[" & $Vec.ord & ",")
  dst.addSap(($vm.status).form)
  dst.add(',')
  dst.addSap(vm.step.form)
  dst.add(',')
  dst.addSap(vm.primitive.form)
  dst.add(',')
  dst.addSap(if vm.status == FAULT: vm.fault.form else: form())
  dst.add(',')
  if display.initialized and sameContexts(display.contexts, vm.contexts):
    dst.add("null")
  else:
    dst.addSap(vm.contexts)
    display.contexts = vm.contexts
    display.initialized = true
  dst.add(',')
  dst.addSap(vm.data)
  dst.add(',')
  dst.addSap(vm.stream)
  dst.add(']')
  dst.escapeControls()
