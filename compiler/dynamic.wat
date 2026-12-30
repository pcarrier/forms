;; Generate a run function against the full runtime for programs whose
;; stack shape, values or bindings aren't known until execution.
(func $emitI32 (param $n i32)
  i32.const 0x41 call $emit local.get $n i64.extend_i32_s call $sleb)

;; The generated code already has the destination address on its stack.
(func $initSegment (param $offset i32) (param $size i32)
  local.get $offset call $emitI32 local.get $size call $emitI32
  i32.const 0xfc i32.const 8 call $indexed
  global.get $body global.get $sourceSegment call $uleb i32.const 0 call $emit)

;; A frame-driven host advances the remaining stream itself. Every exit
;; from run, including a failed native guard, must respect that choice.
(global $suspendRun (mut i32) (i32.const 0))
(func $emitFinish
  global.get $suspendRun if i32.const 0 call $emitI32
  else i32.const 0x10 global.get $dynFinishIndex call $indexed end)

(func $dynamicCall (param $v i32)
  (local $entry i32) (local $op i32)
  local.get $v call $kind i32.const 8 i32.eq if
    global.get $stork local.get $v call $mget local.tee $v i32.eqz if
      global.get $dynEvalIndex call $invoke return
    end
  else
    local.get $v call $kind if global.get $dynLiteralIndex call $invoke return end
  end
  ;; Reuse STORM's classification of opcodes and fused pick/roll pairs.
  ;; The corresponding runtime call verifies the binding before use.
  local.get $v call $cacheEntry local.tee $entry i32.const 2 i32.and if
    local.get $entry i32.const 2 i32.shr_u i32.const 255 i32.and local.tee $op call $emitI32
    local.get $entry i32.const 1 i32.and if
      local.get $entry i32.const 10 i32.shr_u call $emitI32
      global.get $dynStackIndex call $invoke
    else
      global.get $dynNumericIndex global.get $dynPrimitiveIndex
      local.get $op i32.const 64 i32.sub i32.const 17 i32.le_u select call $invoke
    end
  else
    global.get $dynEvalIndex call $invoke
  end)

(func (export "dynamic") (param $src i32) (param $size i32)
  (param $seed i32) (param $seedSize i32) (param $auto i32) (param $suspend i32) (result i32)
  (local $forms i32) (local $i i32)
  local.get $seedSize global.get $runtimeSize i32.ne if
    (@fail "wrong runtime template") i32.const 0 return
  end
  local.get $src local.get $size call $parse local.set $forms
  global.get $storElided if (@fail "elided source") end
  global.get $status if i32.const 0 return end

  ;; Copy from a passive segment each run. Programs may exceed a page.
  global.get $locals i32.const 1 call $byte
  global.get $locals i32.const 0x7f call $byte
  global.get $bootstrapSize if
    i32.const 8192 call $emitI32
    i32.const 0 global.get $bootstrapSize call $initSegment
  end
  local.get $size call $emitI32 global.get $bootstrapSize call $emitI32
  global.get $dynAllocateIndex call $invoke
  i32.const 0x22 i32.const 0 call $indexed
  global.get $bootstrapSize local.get $size call $initSegment
  i32.const 0x20 i32.const 0 call $indexed local.get $size call $emitI32
  global.get $dynStartIndex call $invoke
  ;; A deferred run leaves even the first native region to advance.
  i32.const 0x04 i32.const 0x40 call $indexed
  i32.const 0 call $emitI32 i32.const 0x0f call $emit i32.const 0x0b call $emit

  local.get $suspend global.set $suspendRun
  i32.const 0 global.set $mixedCount
  local.get $auto if local.get $forms call $mixedCalls local.set $i end
  block $end loop $more
    local.get $i local.get $forms call $len i32.ge_u br_if $end
    local.get $forms local.get $i call $vget call $dynamicCall
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  call $emitFinish i32.const 0x0b call $emit
  local.get $seed local.get $src local.get $size call $dynamicModule)
