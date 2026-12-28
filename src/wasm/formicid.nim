import std/[strformat, tables], ../[best, build, snapshot, stor, storm]

type
  InputError* = object of CatchableError

var VMs = { 0: initVM() }.toTable()
var display: Display

{.emit: """
#include <emscripten.h>
""".}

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

proc advance(slot: int, steps: int) {.exportc, codegenDecl: "EMSCRIPTEN_KEEPALIVE $# $#$#".} =
  var vm =
    try: VMs[slot].addr
    except KeyError:
      echo "No such VM ", slot
      return
  if steps < 0: vm.advance()
  else: vm.advance(steps)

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
