import std/[deques, strformat, tables], jsony, ../[best, build, canvas, json, sap, snapshot, stor, storm]

type
  InputError* = object of CatchableError

var VMs = { 0: initVM() }.toTable()
var display: Display

{.emit: """
#include <emscripten.h>

// Post the source before any subsequent snapshot or frame on this worker.
EM_JS(void, post_script, (const char *source, int len), {
  const text = new TextDecoder().decode(HEAPU8.subarray(source, source + len));
  self.postMessage({'js': text});
});
""".}

proc postScript(source: cstring, len: cint) {.importc: "post_script", nodecl.}

proc evaluate(source: string) =
  postScript(source.cstring, source.len.cint)

proc enableJavaScript(enabled: cint) {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  if enabled != 0: VMs[0].evalJS = evaluate
  else: VMs[0].evalJS = nil

proc recv(slot: int, msgType: int, msg: cstring) {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  var vm =
    try: VMs[slot].addr
    except KeyError:
      echo "No such VM ", slot
      return
  case msgType:
  of 0, 1:
    try:
      let (forms, elided) = ($msg).parse.parse
      if elided: raise newException(InputError, "We do not transmit elided sources to virtual machines.")
      case msgType:
      of 1: vm.tuck_in(forms)
      else: vm.stream_in(forms)
    except:
      faulty(vm, getCurrentExceptionMsg())
  else:
    faulty(vm, "Unknown message type.")

# The playground and the embedded runner each own their VM's host bindings.
var surface: Canvas
var fetchEnabled: bool
var fetchRequest: string

proc enableFetch() {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  if fetchEnabled or not surface.isNil: return
  proc fetch(data: var RefDeq): Status =
    if data.len == 0: raise newException(Invalid, "fetch requires a request")
    fetchRequest = data.popLast.sap
    YIELDED
  VMs[0].addBindings([("fetch", Binding(fetch))])
  fetchEnabled = true

proc advance(slot: int, steps: int): cstring {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  fetchRequest.setLen(0)
  var vm =
    try: VMs[slot].addr
    except KeyError:
      echo "No such VM ", slot
      return
  if steps < 0: vm.advance()
  else: vm.advance(steps)
  if fetchRequest.len > 0: return fetchRequest.cstring

proc displayVM(slot: int): cstring {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  var vm =
    try: VMs[slot].addr
    except KeyError:
      return
  display.update(vm[])
  # cwrap copies the text before the next call reuses the buffer.
  return display.buffer.cstring

proc deFault(slot: int) {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  var vm =
    try: VMs[slot].addr
    except KeyError:
      return
  vm.status = RUNNING

echo &"formic.id build {buildDescr}"

var packet: string

proc enableCanvas() {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  if surface.isNil and not fetchEnabled:
    surface = VMs[0].installCanvas()

proc canvasInput(event: cstring) {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  try:
    surface.input(($event).jsonForm.refer)
  except CatchableError:
    faulty(VMs[0].addr, getCurrentExceptionMsg())

proc stepFrame(count: int): cstring {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  if count <= 0: return nil
  let vm = VMs[0].addr
  vm.advance(count)
  if vm.status == RUNNING: return nil
  let error = if vm.status == FAULT: vm.fault else: ""
  packet = (vm.status, error, surface.takeFrame()).toJson()
  packet.cstring

proc nextFrame(): cstring {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  stepFrame(500_000)
