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
;; fresh, just like init. The generated run function has already copied
;; the optional library to the shared input area.
(func (export "dynAllocate") (param $size i32) (param $bootstrap i32) (result i32)
  global.get $boundCount i32.eqz global.get $step i64.const 0 i64.ne i32.or
  if call $init end
  local.get $bootstrap i32.eqz if local.get $size call $alloc return end
  i32.const 0 i32.const 0 i32.const 8192 local.get $bootstrap call $recv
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

;; A synchronous call keeps the program's dictionaries and replaces both
;; stacks. Arguments are already data. Only the single named word executes.
;; No borrowed address survives advance, which can move the entire heap.
(func (export "invoke") (param $name i32) (param $args i32) (param $steps i32) (result i32)
  i32.const 0 global.set $status
  i32.const 0 global.set $faultMsg
  local.get $args global.set $data
  call $vec global.set $stream
  global.get $stream local.get $name call $venqueue
  ;; A fault or timeout can interrupt a scope before leave runs. Keep a
  ;; shallow snapshot in the debugger's GC root while the VM is busy.
  global.get $contexts call $vclone global.set $ioContexts
  i32.const 0 local.get $steps call $advance
  global.get $status i32.const 2 i32.ne if
    global.get $ioContexts global.set $contexts
    call $vec global.set $shadow
    call $invalidate
  end
  i32.const 0 global.set $ioContexts
  global.get $data)

;; The host constructs and reads values only between instructions.
(export "addItem" (func $vpush))
(export "setItem" (func $mset))
(export "item" (func $vget))
(export "number" (func $num))
(export "boolean" (func $bool))
(func (export "double") (param $x f64) (result i32)
  i32.const 48 local.get $x i64.reinterpret_f64 call $num)

;; The host may add words such as fetch, but an override invalidates
;; the compiler's assumptions about STORK.
(func (export "dynPristine") (param $size i32) (result i32)
  (local $host i32) (local $library i32) (local $i i32)
  global.get $status global.get $stream call $len local.get $size i32.ne i32.or
  if i32.const 0 return end
  global.get $boundCount i32.eqz if i32.const 1 return end
  ;; With no STORK dictionary the compiler assumed no word bindings.
  global.get $contexts call $len i32.const 1 i32.eq if i32.const 1 return end
  global.get $contexts call $len i32.const 2 i32.ne if i32.const 0 return end
  global.get $contexts i32.const 0 call $vget local.set $host
  global.get $contexts i32.const 1 call $vget local.set $library
  block $done loop $next
    local.get $i local.get $host call $len i32.ge_u br_if $done
    local.get $library local.get $host local.get $i call $mkey call $mget if i32.const 0 return end
    local.get $i i32.const 1 i32.add local.set $i br $next
  end end
  i32.const 1)

;; Finish a preceding dynamic expansion before entering a typed region.
(func (export "dynReach") (param $remaining i32) (param $input i32) (result i32)
  block $done loop $next
    global.get $status if i32.const 0 return end
    global.get $stream call $len local.get $remaining i32.le_u br_if $done
    call $dynEval br $next
  end end
  global.get $stream call $len local.get $remaining i32.ne if i32.const 0 return end
  local.get $input if
    global.get $data call $len i32.eqz if i32.const 0 return end
    global.get $data call $len i32.const 1 i32.sub call $slot i32.load call $kind
    local.get $input i32.eq return
  end
  i32.const 1)

(func (export "dynRead") (result i64)
  (local $x i32)
  global.get $data call $len i32.const 1 i32.sub call $slot i32.load local.tee $x call $kind
  i32.const 50 i32.eq if local.get $x call $numReal i64.reinterpret_f64 return end
  local.get $x call $numWord)

;; Commit only after every operation succeeds. STORM can still execute
;; the original code on e.g. a zero divisor, with the original fault state.
(func (export "dynCommit") (param $forms i32) (param $input i32) (param $ticks i64) (param $op i32)
  global.get $stream local.get $forms call $vskip
  local.get $input if call $pop drop end
  global.get $step local.get $ticks i64.add global.set $step
  local.get $op if local.get $op global.set $primitive end)

(func (export "dynBox") (param $kind i32) (param $bits i64)
  local.get $kind i32.const 3 i32.eq if local.get $bits i32.wrap_i64 call $bool call $push return end
  local.get $kind i32.const 50 i32.eq if
    local.get $kind local.get $bits f64.reinterpret_i64 call $numFloat call $push return
  end
  local.get $kind call $numIsInt if
    local.get $kind local.get $bits call $numInt call $push return
  end
  local.get $kind local.get $bits call $num call $push)
