(func $wideInt (param $k i32) (result i32)
  local.get $k call $wasmType i32.const 0x7e i32.eq)

;; The Wasm register must keep the sign or zero extension of a narrow Form.
(func $narrowInt (param $k i32)
  local.get $k i32.const 18 i32.sub i32.const 1 i32.le_u if
    i32.const 0x41 call $emit local.get $k call $numMask call $sleb i32.const 0x71 call $emit
  end
  local.get $k i32.const 34 i32.eq if i32.const 0xc1 call $emit end ;; i32.extend16_s
  local.get $k i32.const 35 i32.eq if i32.const 0xc0 call $emit end) ;; i32.extend8_s

(func $intConstant (param $k i32) (param $value i64)
  i32.const 0x41 local.get $k call $wideInt i32.add call $emit
  local.get $value call $sleb)

;; The i64 arithmetic and bitwise opcodes follow the i32 ones by 0x12.
(func $intOpcode (param $k i32) (param $op i32)
  local.get $op local.get $k call $wideInt i32.const 0x12 i32.mul i32.add call $emit)

(func $intDivision (param $op i32) (param $k i32) (param $a i32) (param $b i32)
  (local $unsigned i32) (local $guard i32)
  local.get $k i32.const 32 i32.lt_u local.set $unsigned
  global.get $mixing if
    local.get $b call $loadLocal i32.const 0x50 i32.const 0x45 local.get $k call $wideInt select call $emit
    call $bailIf
  end
  ;; MIN / -1 wraps in STORM. Only full-width signed division traps on
  ;; this pair. Narrow quotients fit in i32 before sign extension.
  local.get $k i32.const 32 i32.sub i32.const 1 i32.le_u local.tee $guard if
    local.get $b call $loadLocal local.get $k i64.const -1 call $intConstant
    i32.const 0x51 i32.const 0x46 local.get $k call $wideInt select call $emit ;; eq
    i32.const 0x04 local.get $k call $wasmType call $indexed ;; if (result i32/i64)
    local.get $k i64.const 0 call $intConstant local.get $a call $loadLocal
    local.get $k i32.const 0x6b call $intOpcode ;; sub
    i32.const 0x05 call $emit ;; else
  end
  local.get $a call $loadLocal local.get $b call $loadLocal
  local.get $k i32.const 0x6d local.get $unsigned i32.add call $intOpcode ;; div_s/u
  local.get $guard if i32.const 0x0b call $emit end
  local.get $k call $narrowInt local.get $k call $produce
  ;; rem_s already gives zero for MIN % -1. Zero divisors still trap.
  local.get $op i32.const 70 i32.eq if
    local.get $a call $loadLocal local.get $b call $loadLocal
    local.get $k i32.const 0x6f local.get $unsigned i32.add call $intOpcode ;; rem_s/u
    local.get $k call $produce
  end)

(func $intShift (param $op i32) (param $k i32) (param $a i32) (param $b i32)
  (local $countKind i32)
  local.get $b call $kind local.tee $countKind call $numIsInt
  local.get $k call $numIsInt i32.and i32.eqz if (@fail "expected integer") return end
  local.get $a call $loadLocal local.get $b call $loadLocal
  ;; Count and value can have different integer kinds. Wasm masks the
  ;; low five or six bits, so only 8- and 16-bit shifts need an extra mask.
  local.get $k call $wideInt local.get $countKind call $wideInt i32.ne if
    i32.const 0xad i32.const 0xa7 local.get $k call $wideInt select call $emit ;; extend_u / wrap
  end
  local.get $k call $numWidth i64.const 32 i64.lt_u if
    local.get $k local.get $k call $numWidth i64.const 1 i64.sub call $intConstant
    i32.const 0x71 call $emit ;; i32.and
  end
  local.get $op i32.const 80 i32.eq if
    local.get $k i32.const 0x74 call $intOpcode ;; shl
    local.get $k call $narrowInt
  else
    local.get $k i32.const 0x75 local.get $k i32.const 32 i32.lt_u i32.add call $intOpcode ;; shr_s/u
  end
  local.get $k call $produce)

(func $bitwise (param $op i32)
  (local $a i32) (local $b i32) (local $k i32)
  local.get $op i32.const 79 i32.ne if call $pop local.set $b end
  call $pop local.tee $a call $kind local.set $k
  local.get $op i32.const 80 i32.ge_u if
    local.get $op local.get $k local.get $a local.get $b call $intShift return
  end
  local.get $k i32.const 3 i32.ne local.get $k call $numIsInt i32.eqz i32.and if
    (@fail "expected int or bool") return
  end
  local.get $a call $loadLocal
  local.get $op i32.const 79 i32.eq if
    local.get $k i32.const 3 i32.eq if
      i32.const 0x45 call $emit ;; i32.eqz
    else
      local.get $k i64.const -1 call $intConstant
      local.get $k i32.const 0x73 call $intOpcode ;; xor
      local.get $k call $narrowInt
    end
  else
    local.get $b local.get $k call $is i32.eqz if return end
    local.get $b call $loadLocal
    local.get $k local.get $op i32.const 36 i32.add call $intOpcode ;; and / or
  end
  local.get $k call $produce)

;; Exponentiation by squaring. Keep the low bits throughout and narrow
;; only the final product. Copy both inputs before updating loop locals.
(func $intPower (param $k i32) (param $a i32) (param $b i32)
  (local $base i32) (local $exponent i32) (local $product i32)
  local.get $a call $loadLocal local.get $k call $capture local.set $base
  local.get $b call $loadLocal local.get $k call $capture local.set $exponent
  local.get $k i32.const 32 i32.ge_u if
    local.get $exponent call $loadLocal local.get $k i64.const 0 call $intConstant
    i32.const 0x53 i32.const 0x48 local.get $k call $wideInt select call $emit ;; lt_s
    i32.const 0x04 i32.const 0x40 call $indexed ;; if
    global.get $mixing if global.get $dynFinishIndex call $invoke i32.const 0x0f call $emit
    else i32.const 0x00 call $emit end ;; unreachable
    i32.const 0x0b call $emit
  end
  local.get $k i64.const 1 call $intConstant local.get $k call $capture local.set $product
  i32.const 0x02 i32.const 0x40 call $indexed ;; block
  i32.const 0x03 i32.const 0x40 call $indexed ;; loop
  local.get $exponent call $loadLocal
  i32.const 0x50 i32.const 0x45 local.get $k call $wideInt select call $emit ;; eqz
  i32.const 0x0d i32.const 1 call $indexed ;; br_if done
  local.get $exponent call $loadLocal
  local.get $k call $wideInt if i32.const 0xa7 call $emit end ;; i32.wrap_i64
  i32.const 0x41 i32.const 1 call $indexed i32.const 0x71 call $emit
  i32.const 0x04 i32.const 0x40 call $indexed ;; if odd
  local.get $product call $loadLocal local.get $base call $loadLocal
  local.get $k i32.const 0x6c call $intOpcode local.get $product call $saveLocal
  i32.const 0x0b call $emit
  local.get $base call $loadLocal local.get $base call $loadLocal
  local.get $k i32.const 0x6c call $intOpcode local.get $base call $saveLocal
  local.get $exponent call $loadLocal local.get $k i64.const 1 call $intConstant
  local.get $k i32.const 0x76 call $intOpcode local.get $exponent call $saveLocal
  i32.const 0x0c i32.const 0 call $indexed ;; br loop
  i32.const 0x0b call $emit i32.const 0x0b call $emit
  local.get $product call $loadLocal local.get $k call $narrowInt local.get $k call $produce)
