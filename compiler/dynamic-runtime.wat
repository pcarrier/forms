;; The generated calls predict the next instruction. The stream itself
;; stays authoritative: a quotation, literal, halt or become can change it.
(func $dynStart (export "dynStart") (param $src i32) (param $size i32)
  global.get $status if return end
  i32.const 0 i32.const 0 local.get $src local.get $size call $recv)

(func $dynNext (result i32)
  global.get $status if i32.const 0 return end
  global.get $stream call $len i32.eqz if i32.const 0 return end
  call $checkHeap
  global.get $stream call $takeFirst)

(func $dynEval (export "dynEval")
  (local $v i32)
  call $dynNext local.tee $v if local.get $v i64.const -1 call $eval end)

(func $dynLiteral (export "dynLiteral")
  (local $v i32) (local $kind i32)
  call $dynNext local.tee $v i32.eqz if return end
  local.get $v call $kind local.tee $kind i32.eqz
  local.get $kind i32.const 8 i32.eq i32.or if
    local.get $v i64.const -1 call $eval return
  end
  call $tick local.get $v call $push)

;; Compare the actual binding with the packed descriptor from $cacheEntry.
;; A hit counts one step for a direct tag, two through a symbol. On a
;; miss, $eval takes responsibility for the whole instruction instead.
(func $dynGuard (param $expected i32) (result i32)
  (local $v i32)
  call $dynNext local.tee $v i32.eqz if i32.const 0 return end
  block $miss
    local.get $v call $kind i32.const 8 i32.eq if
      local.get $v i32.load offset=12 global.get $epoch i32.ne if
        local.get $v call $lookup i32.eqz if call $tick i32.const 0 return end
      end
      local.get $v i32.load offset=20 local.get $expected i32.ne br_if $miss
      call $tick
    else
      local.get $v call $cacheEntry local.get $expected i32.ne br_if $miss
    end
    call $tick i32.const 1 return
  end
  local.get $v i64.const -1 call $eval
  i32.const 0)

(func $dynOpcode (param $op i32) (result i32)
  local.get $op i32.const 2 i32.shl i32.const 2 i32.or call $dynGuard if
    local.get $op global.set $primitive
    i32.const 1 return
  end
  i32.const 0)

(func $dynNumeric (export "dynNumeric") (param $op i32)
  local.get $op call $dynOpcode if local.get $op call $numeric end)

(func $dynPrimitive (export "dynPrimitive") (param $op i32)
  ;; eval and if choose another Form inside $eval, outside $dispatch.
  local.get $op i32.const 2 i32.eq local.get $op i32.const 39 i32.eq i32.or if
    call $dynEval return
  end
  local.get $op call $dynOpcode if local.get $op call $dispatch end)

(func $dynStack (export "dynStack") (param $op i32) (param $depth i32)
  local.get $depth i32.const 10 i32.shl
  local.get $op i32.const 2 i32.shl i32.or i32.const 3 i32.or call $dynGuard if
    ;; The fused quotation also executes a depth literal and a pick/roll.
    global.get $step i64.const 2 i64.add global.set $step
    local.get $op global.set $primitive
    local.get $op local.get $depth call $stackOp
  end)

(func $dynFinish (export "dynFinish") (result i32)
  global.get $status i32.eqz if i32.const 0 i32.const -1 call $advance end
  call $checkHeap global.get $data call $result)

;; Preserve bindings installed before the first run. A second run starts
;; fresh, just like init. Reload the library in case a host used the shared
;; input area for bindings, queued text or a fault message.
(func (export "dynAllocate") (param $size i32) (result i32)
  global.get $boundCount i32.eqz global.get $step i64.const 0 i64.ne i32.or
  if call $init end
  i32.const 8192 i32.const 0 global.get $librarySize memory.init $library
  i32.const 0 i32.const 0 i32.const 8192 global.get $librarySize call $recv
  i32.const 0 i32.const -1 call $advance
  ;; Keep the host inside STORK, just like binding after bootstrap in a
  ;; worker. Both maps stay rooted even if bootstrap triggered collection.
  global.get $boundCount if
    global.get $contexts global.get $contexts call $vshift call $venqueue
    call $invalidate
  end
  global.get $status i32.const 2 i32.eq if i32.const 0 global.set $status end
  local.get $size call $alloc)

(func (export "compiledStack") (result i32)
  (local $savedStatus i32) (local $savedFault i32) (local $text i32)
  ;; Printing is also useful after a fault. Don't clear it or let a print
  ;; depth error replace the outcome of the user's program.
  global.get $status local.set $savedStatus
  global.get $faultMsg local.set $savedFault
  i32.const 0 global.set $status
  global.get $data call $print local.set $text
  i32.const 0 local.get $text global.get $status select
  local.get $savedFault global.set $faultMsg
  local.get $savedStatus global.set $status)

;; Replaced by the compiler's generated calls after optimization.
(func (export "run") (result i32) unreachable)
