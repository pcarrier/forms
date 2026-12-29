;; Vectors, maps and strings all start with a 32-bit length. A numeric
;; map's high bit is only set at the ABI boundary, after the last read.
(func $loadLength (param $v i32)
  local.get $v call $loadLocal
  i32.const 0x28 i32.const 2 call $indexed i32.const 0 call $emit) ;; i32.load

(func $emitSize (param $v i32)
  (local $k i32)
  local.get $v call $kind local.tee $k i32.const 9 i32.eq
  local.get $k i32.const 60 i32.sub i32.const 4 i32.le_u i32.or if
    local.get $v call $loadLength i32.const 33 call $produce
  else
    ;; Numeric sizes depend only on the kind. Use STORM's U8 byte count.
    local.get $v call $size call $literal
  end)

(func $readSequence (param $op i32) (param $c i32) (param $key i32)
  (local $k i32) (local $wide i32) (local $has i32)
  local.get $c call $kind local.tee $k i32.const 60 i32.sub i32.const 2 i32.gt_u
  local.get $k i32.const 64 i32.ne i32.and local.get $k i32.const 9 i32.ne i32.and
  local.get $op i32.const 30 i32.eq i32.or if (@fail "unsupported collection operation") return end
  local.get $key call $kind call $numIsInt i32.eqz if (@fail "expected integer") return end
  local.get $key call $kind call $wasmType i32.const 0x7e i32.eq local.set $wide
  local.get $op i32.const 32 i32.eq local.tee $has
  local.get $k i32.const 9 i32.eq i32.or local.get $wide i32.or if
    ;; Compare before narrowing so 2^32 never aliases index zero.
    ;; Unsigned comparison also rejects every negative signed index.
    local.get $key call $loadLocal
    local.get $c call $loadLength
    local.get $wide if
      i32.const 0xad call $emit i32.const 0x54 call $emit ;; i64.extend_i32_u, i64.lt_u
    else
      i32.const 0x49 call $emit ;; i32.lt_u
    end
    local.get $has if i32.const 3 call $produce return end
    i32.const 0x45 call $emit i32.const 0x04 i32.const 0x40 call $indexed
    i32.const 0 call $emit i32.const 0x0b call $emit ;; if out of bounds, trap
  end
  local.get $c call $loadLocal local.get $key call $loadLocal
  local.get $wide if i32.const 0xa7 call $emit end ;; i32.wrap_i64
  local.get $k i32.const 9 i32.eq if
    i32.const 0x6a call $emit
    i32.const 0x2d i32.const 0 call $indexed i32.const 4 call $emit ;; i32.load8_u offset=4
    i32.const 19 call $produce return
  end
  ;; The vector helpers check the 32-bit index before loading.
  local.get $k i32.const 61 i32.eq local.get $k i32.const 64 i32.eq i32.or if
    global.get $idxGetString call $invoke
    i32.const 9 i32.const 17 local.get $k i32.const 61 i32.eq select call $produce return
  end
  global.get $idxGetFloat call $invoke i32.const 48 call $produce)

;; A literal key and collection require no runtime storage or helpers.
;; Missing keys fall back to STORM for its full diagnostic and fault state.
(func $readLiteral (param $op i32) (param $c i32) (param $key i32)
  (local $v i32) (local $i i32)
  local.get $c call $kind i32.const 12 i32.eq if
    local.get $c local.get $key call $mget local.set $v
  else
    local.get $key call $integer local.set $i
    local.get $c call $kind i32.const 11 i32.eq if
      local.get $c local.get $i call $vget local.set $v
    else
      local.get $i local.get $c call $len i32.lt_u if
        i32.const 19 local.get $c call $ptr local.get $i i32.add i64.load8_u call $num local.set $v
      end
    end
  end
  local.get $op i32.const 32 i32.eq if
    local.get $v i32.const 0 i32.ne call $bool call $literal return
  end
  local.get $v i32.eqz if (@fail "missing key or invalid index") return end
  local.get $v call $lowerData)
