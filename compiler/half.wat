;; Wasm has no scalar f16. Keep the rounded value in f64, just as STORM
;; does while computing. Round straight to binary16, never through f32.
(func $emitF64 (param $v f64)
  i32.const 48 local.get $v call $numFloat call $constant)

(func $roundHalf
  (local $x i32) (local $bias i32)
  i32.const 48 call $capture local.set $x
  local.get $x call $loadLocal i32.const 0x99 call $emit ;; abs
  f64.const 65520 call $emitF64 i32.const 0x66 call $emit ;; ge
  i32.const 0x04 i32.const 0x7c call $indexed ;; if (result f64)
  f64.const inf call $emitF64
  i32.const 0x05 call $emit ;; else
  ;; At 2^(exponent + 42), adjacent f64s have the spacing of f16s at
  ;; the original exponent. Clamp to -14 for subnormals. Adding this
  ;; bias rounds ties to even. Subtracting it again is exact.
  local.get $x call $loadLocal i32.const 0x99 call $emit
  f64.const 0x1p-14 call $emitF64 i32.const 0xa5 call $emit ;; max
  i32.const 0xbd call $emit ;; i64.reinterpret_f64
  i32.const 0x42 i32.const 52 call $indexed i32.const 0x88 call $emit ;; shr_u
  i32.const 0x42 i32.const 42 call $indexed i32.const 0x7c call $emit ;; add
  i32.const 0x42 i32.const 52 call $indexed i32.const 0x86 call $emit ;; shl
  i32.const 0xbf call $emit ;; f64.reinterpret_i64
  i32.const 48 call $capture local.set $bias
  local.get $x call $loadLocal i32.const 0x99 call $emit
  local.get $bias call $loadLocal i32.const 0xa0 call $emit ;; add
  local.get $bias call $loadLocal i32.const 0xa1 call $emit ;; sub
  i32.const 0x0b call $emit ;; end
  local.get $x call $loadLocal i32.const 0xa6 call $emit) ;; copysign, including -0

;; Round arguments once, after all parameter indices are assigned and
;; before any loop or branch. This also covers callers bypassing io.mjs.
(func $halfInputs
  (local $i i32) (local $v i32)
  block $end loop $more
    local.get $i global.get $inputs call $len i32.ge_u br_if $end
    global.get $inputs local.get $i call $mval local.tee $v call $kind i32.const 50 i32.eq if
      local.get $v call $loadLocal call $roundHalf local.get $v call $saveLocal
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end)
