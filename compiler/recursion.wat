;; A recursive call with a fixed scalar effect (T -- T) is an ordinary
;; Wasm call. Lower the body with just the argument on the stack. Stack
;; underflow, a different result kind or a changed scope rules this out.
(global $selfWord (mut i32) (i32.const 0))
(global $selfKind (mut i32) (i32.const 0))
(global $selfDepth (mut i32) (i32.const 0))
(global $selfBranch (mut i32) (i32.const 0))
(global $branchDepth (mut i32) (i32.const 0))

;; Only inspect quotations bound by the user. A name inside a literal
;; vector can be dead data, so normal lowering still checks every call.
(func $mentions (param $name i32) (param $forms i32) (result i32)
  (local $i i32) (local $x i32)
  block $end loop $more
    local.get $i local.get $forms call $len i32.ge_u br_if $end
    local.get $forms local.get $i call $vget local.tee $x local.get $name i32.eq if
      i32.const 1 return
    end
    local.get $x call $kind i32.const 11 i32.eq if
      local.get $name local.get $x call $mentions if i32.const 1 return end
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  i32.const 0)

;; Functions are appended after the final helper prefix and run. Insert
;; their indices when assembling the code section, once we know the size
;; of that prefix. No padded LEBs or artificial function-count limit.
(global $privateCount (mut i32) (i32.const 0))
(global $privateTypes (mut i32) (i32.const 0))
(global $privateBodies (mut i32) (i32.const 0))
(global $privateCalls (mut i32) (i32.const 0))

(func $resetRecursion
  i32.const 0 global.set $selfWord
  i32.const 0 global.set $branchDepth
  i32.const 0 global.set $privateCount
  call $buffer global.set $privateTypes
  call $vec global.set $privateBodies
  call $vec global.set $privateCalls)

(func $callPrivate (param $arg i32)
  (local $i i32)
  local.get $arg global.get $selfKind call $is i32.eqz if return end
  local.get $arg call $loadLocal
  ;; Forward the immutable named parameters after the stack argument.
  block $end loop $more
    local.get $i global.get $inputs call $len i32.ge_u br_if $end
    global.get $inputs local.get $i call $mval call $loadLocal
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  i32.const 0x10 call $emit
  global.get $privateCalls global.get $body call $len call $venqueue
  global.get $privateCalls global.get $privateCount call $venqueue
  global.get $selfKind call $produce)

(func $writeBody (param $out i32) (param $body i32) (param $calls i32)
  (local $i i32) (local $p i32) (local $next i32)
  block $end loop $more
    local.get $i local.get $calls call $len i32.ge_u br_if $end
    local.get $calls local.get $i call $vget local.set $next
    local.get $out local.get $body call $ptr local.get $p i32.add
      local.get $next local.get $p i32.sub call $write
    local.get $out global.get $helperCount
      local.get $calls local.get $i i32.const 1 i32.add call $vget i32.add call $uleb
    local.get $next local.set $p
    local.get $i i32.const 2 i32.add local.set $i br $more
  end end
  local.get $out local.get $body call $ptr local.get $p i32.add
    local.get $body call $len local.get $p i32.sub call $write)

(func $writePrivate (param $out i32) (param $runType i32) (param $code i32)
  (local $i i32) (local $j i32)
  block $end loop $more
    local.get $i global.get $privateCount i32.ge_u br_if $end
    local.get $i i32.const 1 i32.add local.set $i
    local.get $code if
      local.get $out
      global.get $privateBodies local.get $j call $vget
      global.get $privateBodies local.get $j i32.const 1 i32.add call $vget
      global.get $privateBodies local.get $j i32.const 2 i32.add call $vget
      i32.const 0 call $packBody call $sized
    else
      local.get $out local.get $runType local.get $i i32.add call $uleb
    end
    local.get $j i32.const 3 i32.add local.set $j br $more
  end end)

(func $recursive (param $name i32) (param $forms i32) (result i32)
  (local $arg i32) (local $argResult i32) (local $k i32) (local $data i32) (local $inputs i32)
  (local $i i32) (local $inputKind i32)
  (local $params i32) (local $locals i32) (local $body i32) (local $calls i32)
  global.get $selfWord if
    local.get $forms global.get $selfWord i32.ne if i32.const 0 return end
    ;; Dynamic lookup must resolve the same words on the recursive path.
    global.get $contexts call $len global.get $selfDepth i32.ne
    global.get $branchDepth global.get $selfBranch i32.eq i32.or if
      (@fail "unsupported recursive definition") i32.const 1 return
    end
    call $pop call $callPrivate i32.const 1 return
  end
  global.get $shading global.get $mixing i32.or if i32.const 0 return end
  local.get $name local.get $forms call $mentions i32.eqz if i32.const 0 return end
  global.get $data call $len i32.eqz if i32.const 0 return end
  call $pop local.tee $arg call $kind local.set $k
  local.get $k call $castNumber local.get $k i32.const 3 i32.eq i32.or i32.eqz if
    (@fail "unsupported recursive argument") i32.const 1 return
  end
  global.get $data local.set $data
  global.get $inputs local.set $inputs
  global.get $params local.set $params
  global.get $locals local.set $locals
  global.get $body local.set $body
  global.get $privateCalls local.set $calls
  global.get $privateCount i32.const 1 i32.add global.set $privateCount
  local.get $forms global.set $selfWord
  local.get $k global.set $selfKind
  global.get $contexts call $len global.set $selfDepth
  global.get $branchDepth global.set $selfBranch
  call $vec global.set $data
  call $map global.set $inputs
  call $buffer global.set $params
  call $buffer global.set $locals
  call $buffer global.set $body
  call $vec global.set $privateCalls
  global.get $params local.get $k call $wasmType call $byte
  ;; The same inputs have different local indices here and in run.
  block $end loop $more
    local.get $i local.get $inputs call $len i32.ge_u br_if $end
    local.get $inputs local.get $i call $mval call $kind local.set $inputKind
    global.get $inputs local.get $inputs local.get $i call $mkey
      local.get $inputKind global.get $params call $len i64.extend_i32_u call $num call $mset
    global.get $params local.get $inputKind call $wasmType call $byte
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $k i64.const 0 call $num call $push
  local.get $forms call $sequence
  global.get $data call $len i32.const 1 i32.ne if (@fail "unsupported recursive stack effect") end
  call $pop local.tee $argResult global.get $selfKind call $is if local.get $argResult call $loadLocal end
  i32.const 0x0b call $emit
  global.get $privateTypes i32.const 0x60 call $byte
  global.get $privateTypes global.get $params call $sized
  global.get $privateTypes i32.const 1 call $byte
  global.get $privateTypes local.get $k call $wasmType call $byte
  global.get $privateBodies global.get $locals call $venqueue
  global.get $privateBodies global.get $body call $venqueue
  global.get $privateBodies global.get $privateCalls call $venqueue
  i32.const 0 global.set $selfWord
  local.get $data global.set $data
  local.get $inputs global.set $inputs
  local.get $params global.set $params
  local.get $locals global.set $locals
  local.get $body global.set $body
  local.get $calls global.set $privateCalls
  local.get $arg call $callPrivate
  i32.const 1)
