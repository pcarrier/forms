;; %68 with a literal U8 target. The linked runtime handles other casts.
(func $castNumber (param $k i32) (result i32)
  local.get $k call $numIsInt
  local.get $k i32.const 48 i32.sub i32.const 2 i32.le_u i32.or)

(func $scalarKind (param $k i32) (result i32)
  local.get $k i32.const 3 i32.eq local.get $k call $castNumber i32.or)

(func $floatToInt (param $from i32) (param $to i32)
  (local $unsigned i32) (local $double i32) (local $max i64)
  local.get $to i32.const 32 i32.lt_u local.set $unsigned
  local.get $from i32.const 48 i32.eq local.set $double
  ;; trunc_sat handles NaN, infinities and the full 32/64-bit ranges.
  ;; For 8/16 bits clamp first, while both endpoints are exactly
  ;; representable. Unsigned trunc_sat already clamps negatives to zero.
  local.get $to i32.const 2 i32.and if
    local.get $to call $numMask local.get $unsigned i32.eqz i64.extend_i32_u i64.shr_u local.set $max
    local.get $from local.get $max f64.convert_i64_s call $numFloat call $constant
    i32.const 0xa4 i32.const 0x96 local.get $double select call $emit ;; min
    local.get $unsigned i32.eqz if
      local.get $from local.get $max i64.const -1 i64.xor f64.convert_i64_s call $numFloat call $constant
      i32.const 0xa5 i32.const 0x97 local.get $double select call $emit ;; max
    end
  end
  ;; trunc_sat subopcode bits: i64 result, f64 source, unsigned.
  i32.const 0xfc local.get $to call $wideInt i32.const 2 i32.shl
  local.get $double i32.const 1 i32.shl i32.or local.get $unsigned i32.or call $indexed)

(func $emitCast
  (local $target i32) (local $value i32) (local $from i32) (local $to i32) (local $wide i32)
  global.get $data call $len i32.const 2 i32.lt_u if (@fail "expected 2 operands") return end
  call $pop local.tee $target i32.const 19 call $is i32.eqz if return end
  local.get $target call $child i32.eqz if (@fail "expected a literal U8 cast target") return end
  local.get $target call $child call $bits i32.wrap_i64 local.set $to
  call $pop local.tee $value call $kind local.set $from
  ;; The same STOR reader handles quoted numeric input at compile time.
  local.get $from i32.const 9 i32.eq local.get $value call $staticOnly i32.and if
    local.get $to call $castNumber if
      local.get $to local.get $value call $child call $numCast call $literal return
    end
  end
  local.get $to i32.const 11 i32.eq if
    local.get $from i32.const 12 i32.eq if local.get $value call $numVector call $push return end
    local.get $value call $staticOnly if local.get $value call $child call $numVector call $push return end
  end
  local.get $from call $scalarKind i32.eqz if
    (@fail "expected number") return
  end
  ;; Bool is a valid source, but only another Bool can cast to Bool.
  local.get $from local.get $to i32.eq if local.get $value call $push return end
  local.get $to call $castNumber i32.eqz if
    local.get $to i32.const 10 i32.eq if (@fail "invalid Bin cast") return end
    local.get $to i32.const 11 i32.eq if (@fail "invalid Vec cast") return end
    local.get $to i32.const 8 i32.sub i32.const 1 i32.le_u
    if (@fail "unsupported cast target") else (@fail "invalid cast target") end return
  end

  local.get $value call $loadLocal
  local.get $from i32.const 48 i32.ge_u if
    local.get $to i32.const 48 i32.ge_u if
      ;; F16 and F64 share a register type. Only F32 needs conversion.
      local.get $from i32.const 49 i32.eq if i32.const 0xbb call $emit end
      local.get $to i32.const 49 i32.eq if i32.const 0xb6 call $emit end
    else
      local.get $from i32.const 50 i32.eq if i32.const 48 local.set $from end
      local.get $from local.get $to call $floatToInt
    end
  else
    local.get $from call $wideInt local.set $wide
    local.get $to i32.const 48 i32.ge_u if
      ;; Convert straight to the requested precision to avoid double rounding.
      i32.const 0xb2 i32.const 0xb7 local.get $to i32.const 49 i32.eq select
      local.get $wide i32.const 1 i32.shl i32.add
      local.get $from i32.const 32 i32.lt_u i32.add call $emit
    else
      ;; Preserve the low bits and extend according to the source signedness.
      local.get $wide local.get $to call $wideInt i32.ne if
        local.get $wide if
          i32.const 0xa7 call $emit ;; i32.wrap_i64
        else
          i32.const 0xac local.get $from i32.const 32 i32.lt_u i32.add call $emit ;; i64.extend_i32_s/u
        end
      end
      local.get $to call $narrowInt
    end
  end
  local.get $to call $produce)
