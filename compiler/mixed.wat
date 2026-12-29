;; Compile scalar regions inside general programs using the typed emitter.
;; The runtime still owns the live stream, stack below the region and scopes.
(global $mixing (mut i32) (i32.const 0))
(global $mixedCount (export "mixedCount") (mut i32) (i32.const 0))
(global $mixTicks (mut i32) (i32.const 0))
(global $mixOp (mut i32) (i32.const 0))
(global $mixUseful (mut i32) (i32.const 0))

;; Preserve the instruction count and last executed primitive, coalescing
;; straight-line charges. In run, local 0 is the program address, 1 holds
;; ticks and 2 the opcode. Only dynamic control flow needs separate charges.
(func $charge (param $n i32)
  global.get $mixTicks local.get $n i32.add global.set $mixTicks)
(func $flushCharge
  global.get $mixing i32.eqz if return end
  global.get $mixTicks if
    i32.const 0x20 i32.const 1 call $indexed
    i32.const 0x42 call $emit global.get $mixTicks i64.extend_i32_u call $sleb
    i32.const 0x7c call $emit i32.const 0x21 i32.const 1 call $indexed
    i32.const 0 global.set $mixTicks
  end
  global.get $mixOp if
    global.get $mixOp call $emitI32 i32.const 0x21 i32.const 2 call $indexed
    i32.const 0 global.set $mixOp
  end)
(func $chargeOp (param $op i32)
  local.get $op global.set $mixOp
  i32.const 1 global.set $mixUseful
  local.get $op i32.const 2 i32.eq local.get $op i32.const 39 i32.eq i32.or
  if i32.const 1 call $charge end)
(func $loopStart (param $cost i32)
  global.get $mixing if
    i32.const 1 global.set $mixUseful local.get $cost call $charge call $flushCharge
  end)
(func $loopEnd
  global.get $mixing if i32.const 9 global.set $mixOp end)

;; Emit 'if (bad) return dynFinish()'. No Form has yet been removed.
(func $bailIf
  i32.const 0x04 i32.const 0x40 call $indexed
  i32.const 0x10 global.get $dynFinishIndex call $indexed
  i32.const 0x0f call $emit i32.const 0x0b call $emit)

(func $allScalars (result i32)
  (local $i i32)
  global.get $data call $len local.set $i
  block $done loop $more
    local.get $i i32.eqz br_if $done
    local.get $i i32.const 1 i32.sub local.tee $i call $slot i32.load
    call $kind call $scalarKind i32.eqz if i32.const 0 return end
    br $more
  end end
  i32.const 1)
(func $unbox (param $k i32)
  (local $t i32)
  global.get $dynReadIndex call $invoke
  local.get $k call $wasmType local.tee $t i32.const 0x7c i32.eq if
    i32.const 0xbf call $emit ;; f64.reinterpret_i64
  else
    local.get $t i32.const 0x7e i32.ne if i32.const 0xa7 call $emit end
    local.get $t i32.const 0x7d i32.eq if i32.const 0xbe call $emit end
  end
  local.get $k call $produce)
(func $box (param $v i32)
  (local $t i32)
  local.get $v call $kind call $emitI32 local.get $v call $loadLocal
  local.get $v call $kind call $wasmType local.tee $t i32.const 0x7c i32.eq if
    i32.const 0xbd call $emit ;; i64.reinterpret_f64
  else
    local.get $t i32.const 0x7d i32.eq if i32.const 0xbc call $emit end
    local.get $t i32.const 0x7e i32.ne if i32.const 0xad call $emit end
  end
  global.get $dynBoxIndex call $invoke)

;; Keep a checkpoint at the last complete scalar expression. The first
;; unsupported operation belongs to the next stretch of dynamic code.
(global $mixStop (mut i32) (i32.const 0))
(func $region (param $forms i32) (param $start i32) (param $input i32) (result i32)
  (local $i i32) (local $end i32) (local $checkpoint i32) (local $savedScope i32)
  (local $bodySize i32) (local $localsSize i32)
  (local $cost i32) (local $op i32) (local $v i32)
  global.get $body call $len local.set $bodySize
  global.get $locals call $len local.set $localsSize
  global.get $contexts local.tee $savedScope call $vclone global.set $contexts
  call $vec global.set $data
  i32.const 1 global.set $mixing
  i32.const 0 global.set $mixTicks i32.const 0 global.set $mixOp
  i32.const 0 global.set $mixUseful
  local.get $forms call $len local.get $start i32.sub call $emitI32
  local.get $input call $emitI32 global.get $dynReachIndex call $invoke
  i32.const 0x45 call $emit call $bailIf
  i32.const 0x42 i32.const 0 call $indexed i32.const 0x21 i32.const 1 call $indexed
  i32.const 0 call $emitI32 i32.const 0x21 i32.const 2 call $indexed
  local.get $input if local.get $input call $unbox end
  local.get $start local.tee $i local.set $end
  block $done loop $next
    local.get $i local.get $forms call $len i32.ge_u br_if $done
    local.get $forms local.get $i call $vget local.tee $v global.get $defName i32.eq br_if $done
    i32.const 0 global.set $mixUseful
    local.get $v call $lower
    global.get $status global.get $output i32.or br_if $done
    global.get $locals call $len i32.const 100000 i32.gt_u br_if $done
    global.get $contexts call $len local.get $savedScope call $len i32.ne br_if $done
    local.get $i i32.const 1 i32.add local.set $i
    ;; Bound checkpoint copying for long sequences of unrelated literals.
    global.get $data call $len i32.const 64 i32.gt_u br_if $done
    global.get $mixUseful if
      call $allScalars if
        local.get $i local.set $end
        global.get $data call $vclone local.set $checkpoint
        global.get $body call $len local.set $bodySize
        global.get $locals call $len local.set $localsSize
        global.get $mixTicks local.set $cost global.get $mixOp local.set $op
      end
    end
    br $next
  end end
  local.get $i global.set $mixStop
  local.get $savedScope global.set $contexts
  global.get $active i32.const 0 call $setLen
  i32.const 0 global.set $status i32.const 0 global.set $faultMsg
  i32.const 0 global.set $output
  global.get $body local.get $bodySize call $setLen
  global.get $locals local.get $localsSize call $setLen
  local.get $checkpoint if
    local.get $cost global.set $mixTicks local.get $op global.set $mixOp call $flushCharge
    local.get $end local.get $start i32.sub call $emitI32 local.get $input call $emitI32
    i32.const 0x20 i32.const 1 call $indexed i32.const 0x20 i32.const 2 call $indexed
    global.get $dynCommitIndex call $invoke
    i32.const 0 local.set $i
    block $out loop $write
      local.get $i local.get $checkpoint call $len i32.ge_u br_if $out
      local.get $checkpoint local.get $i call $vget call $box
      local.get $i i32.const 1 i32.add local.set $i br $write
    end end
    global.get $mixedCount i32.const 1 i32.add global.set $mixedCount
  end
  i32.const 0 global.set $mixing
  local.get $end)

;; The top-level walk only tracks effects it can prove. A conversion
;; such as >u32 supplies a checked input even when its source is dynamic.
(func $knownOp (param $v i32) (result i32)
  (local $entry i32)
  local.get $v call $kind i32.const 8 i32.eq if
    global.get $stork local.get $v call $mget local.tee $v i32.eqz if i32.const -1 return end
  end
  local.get $v call $cacheEntry local.tee $entry i32.const 2 i32.and if
    local.get $entry i32.const 2 i32.shr_u i32.const 255 i32.and return
  end
  i32.const -1)
(func $conversion (param $name i32) (result i32)
  (local $v i32)
  global.get $stork local.get $name call $mget local.tee $v i32.eqz if i32.const 0 return end
  local.get $v call $kind if i32.const 0 return end
  local.get $v call $child local.tee $v call $kind i32.const 11 i32.ne if i32.const 0 return end
  local.get $v call $len i32.const 2 i32.ne if i32.const 0 return end
  local.get $v i32.const 1 call $vget call $knownOp i32.const 68 i32.ne if i32.const 0 return end
  global.get $stork local.get $v i32.const 0 call $vget call $mget local.tee $v i32.eqz
  if i32.const 0 return end
  local.get $v call $kind i32.const 19 i32.ne if i32.const 0 return end
  local.get $v call $bits i32.wrap_i64)

(func $mixedCalls (param $forms i32) (result i32)
  (local $i i32) (local $end i32) (local $v i32) (local $k i32) (local $op i32)
  (local $input i32) (local $header i32) (local $segment i32)
  global.get $body local.set $header call $buffer global.set $body
  global.get $locals i32.const 1 call $byte global.get $locals i32.const 0x7e call $byte
  global.get $locals i32.const 1 call $byte global.get $locals i32.const 0x7f call $byte
  i32.const 0 global.set $mixStop
  block $done loop $next
    local.get $i local.get $forms call $len i32.ge_u br_if $done
    local.get $forms local.get $i call $vget local.tee $v call $kind local.set $k
    local.get $v global.get $defName i32.eq if
      local.get $forms local.get $i global.get $contexts call $len call $define
      global.get $status br_if $done
      ;; def consumes the next two forms. Let STORK install the real
      ;; definition so later reflective code still sees it.
      local.get $v call $dynamicCall
      i32.const 0 local.set $input
      local.get $i i32.const 3 i32.add local.set $i br $next
    end
    local.get $k i32.const 12 i32.eq if
      local.get $i i32.const 1 i32.add local.get $forms call $len i32.lt_u if
        local.get $forms local.get $i i32.const 1 i32.add call $vget call $knownOp i32.const 8 i32.eq if
          local.get $v call $scope global.get $status br_if $done
          local.get $v call $dynamicCall
          local.get $forms local.get $i i32.const 1 i32.add call $vget call $dynamicCall
          local.get $i i32.const 2 i32.add local.set $i br $next
        end
      end
    end
    local.get $i global.get $mixStop i32.ge_u
    local.get $k call $scalarKind local.get $k i32.eqz i32.or
    local.get $k i32.const 8 i32.eq i32.or
    local.get $k i32.const 11 i32.sub i32.const 1 i32.le_u i32.or i32.and if
      local.get $forms local.get $i local.get $input call $region local.tee $end local.get $i i32.ne if
        i32.const 0 local.set $input local.get $end local.set $i br $next
      end
    end
    i32.const 0 local.set $input
    block $safe
      local.get $k i32.const 8 i32.ne local.get $k i32.eqz i32.eqz i32.and br_if $safe
      local.get $v call $knownOp local.tee $op i32.const -1 i32.eq if
        local.get $k i32.const 8 i32.ne br_if $done
        local.get $v call $conversion local.tee $input i32.eqz br_if $done
        local.get $input call $scalarKind i32.eqz if i32.const 0 local.set $input end
        br $safe
      end
      local.get $op i32.const 9 i32.eq if
        global.get $contexts call $len i32.const 1 i32.le_u br_if $done
        global.get $contexts call $vpop drop br $safe
      end
      ;; Opaque host calls, stream rewriting and arbitrary quotations
      ;; can invalidate the assumed suffix or its bindings.
      local.get $op i32.const 2 i32.eq br_if $done
      local.get $op i32.const 8 i32.eq br_if $done
      local.get $op i32.const 12 i32.eq br_if $done
      local.get $op i32.const 19 i32.eq br_if $done
      local.get $op i32.const 21 i32.eq br_if $done
      local.get $op i32.const 39 i32.eq br_if $done
      local.get $op i32.const 128 i32.ge_u br_if $done
    end
    local.get $v call $dynamicCall
    local.get $i i32.const 1 i32.add local.set $i br $next
  end end
  i32.const 0 global.set $status i32.const 0 global.set $faultMsg
  global.get $body local.set $segment local.get $header global.set $body
  global.get $mixedCount if
    local.get $forms call $len call $emitI32 global.get $dynPristineIndex call $invoke
    i32.const 0x45 call $emit call $bailIf
  else
    global.get $locals i32.const 2 call $setLen
  end
  local.get $header local.get $segment call $append
  local.get $i)
