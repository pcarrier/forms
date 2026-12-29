;; One optional, zero-based array of f64 slots, between the first page
;; (literals and scratch space) and the movable Form heap.
(global $fieldCount (mut i32) (i32.const 0))
(func (export "fieldCount") (result i32) global.get $fieldCount)
(func $heapStart (result i32)
  i32.const 65536 global.get $fieldCount i32.const 3 i32.shl i32.add)

(func (export "enableFields") (param $count i32)
  (local $ctx i32) (local $bytes i32)
  call $hostBound if return end
  local.get $count i32.const 1 i32.sub i32.const 33554432 i32.ge_u if
    (@fail "invalid field size") return
  end
  ;; Reserve enough space for collection to relocate any existing stacks,
  ;; including a vocabulary already loaded before this extension.
  local.get $count i32.const 3 i32.shl local.tee $bytes call $alloc drop
  local.get $count global.set $fieldCount
  call $collect
  i32.const 65536 i32.const 0 local.get $bytes memory.fill

  call $map local.set $ctx
  local.get $ctx (@ref "at!") call $bind
  local.get $ctx (@ref "at@") call $bind
  local.get $ctx (@ref "sin") call $bind
  local.get $ctx (@ref "cos") call $bind
  local.get $ctx (@ref "sqrt") call $bind
  local.get $ctx (@ref "floor") call $bind
  local.get $ctx (@ref "ceil") call $bind
  local.get $ctx (@ref "atan2") call $bind
  local.get $ctx (@ref "min") call $bind
  local.get $ctx (@ref "max") call $bind
  local.get $ctx (@ref "scale!") call $bind
  local.get $ctx (@ref "fill!") call $bind
  local.get $ctx (@ref "copy!") call $bind
  local.get $ctx (@ref "mask!") call $bind
  local.get $ctx (@ref "line-clear?") call $bind
  local.get $ctx (@ref "flood!") call $bind
  local.get $ctx (@ref "resample!") call $bind
  local.get $ctx (@ref "nearest-visible") call $bind
  local.get $ctx (@ref "ray@") call $bind
  global.get $contexts local.get $ctx call $vunshift
  call $invalidate)

(func $popReal (result f64)
  (local $value i32)
  call $pop local.tee $value i32.const 48 call $is i32.eqz if f64.const 0 return end
  local.get $value f64.load offset=8)
(func $pushReal (param $value f64)
  i32.const 48 local.get $value call $numFloat call $push)

;; Check the whole range in f64 before converting to byte offsets.
;; Zero length at the end is valid. A fault always returns a null pointer.
(func $fieldRange (param $start f64) (param $len f64) (result i32)
  global.get $status if i32.const 0 return end
  local.get $start f64.const 0 f64.lt
  local.get $len f64.const 0 f64.lt i32.or
  local.get $start local.get $start f64.floor f64.ne i32.or
  local.get $len local.get $len f64.floor f64.ne i32.or
  local.get $start local.get $len f64.add global.get $fieldCount f64.convert_i32_u f64.gt i32.or
  if (@fail "invalid field range") i32.const 0 return end
  i32.const 65536 local.get $start i32.trunc_f64_u i32.const 3 i32.shl i32.add)

;; scale! and fill! take start, length, operand.
;; copy! and mask! take source, destination, length.
(func $fieldBulk (param $op i32)
  (local $a f64) (local $b f64) (local $c f64)
  (local $src i32) (local $p i32) (local $bytes i32) (local $step i32)
  call $popReal local.set $c
  call $popReal local.set $b
  call $popReal local.set $a
  local.get $op i32.const 12 i32.ge_u if
    local.get $a local.get $c call $fieldRange local.set $src
    local.get $b local.get $c call $fieldRange local.set $p
    global.get $status if return end
    local.get $c i32.trunc_f64_u i32.const 3 i32.shl local.set $bytes
    local.get $op i32.const 12 i32.eq if
      local.get $p local.get $src local.get $bytes memory.copy return
    end
    ;; Walk backwards when writing above the mask so overlapping ranges
    ;; always read the original mask.
    local.get $bytes i32.eqz if return end
    i32.const 8 local.set $step
    local.get $p local.get $src i32.gt_u if
      i32.const -8 local.set $step
      local.get $p local.get $bytes i32.add i32.const 8 i32.sub local.set $p
      local.get $src local.get $bytes i32.add i32.const 8 i32.sub local.set $src
    end
    loop $mask
      local.get $src f64.load f64.const 0 f64.ne if local.get $p f64.const 0 f64.store end
      local.get $src local.get $step i32.add local.set $src
      local.get $p local.get $step i32.add local.set $p
      local.get $bytes i32.const 8 i32.sub local.tee $bytes br_if $mask
    end
    return
  end
  local.get $a local.get $b call $fieldRange local.set $p
  global.get $status if return end
  local.get $b i32.trunc_f64_u i32.const 3 i32.shl local.set $bytes
  local.get $bytes i32.eqz if return end
  loop $write
    local.get $p
    local.get $op i32.const 10 i32.eq if (result f64)
      local.get $p f64.load local.get $c f64.mul
    else
      local.get $c
    end
    f64.store
    local.get $p i32.const 8 i32.add local.set $p
    local.get $bytes i32.const 8 i32.sub local.tee $bytes br_if $write
  end)

(func $field (param $op i32)
  (local $x f64) (local $y f64) (local $p i32)
  local.get $op i32.const 14 i32.ge_u if local.get $op i32.const 14 i32.sub call $grid return end
  local.get $op i32.const 10 i32.ge_u if local.get $op call $fieldBulk return end
  call $popReal local.set $x
  local.get $op i32.const 2 i32.lt_u if
    ;; A single index must round-trip exactly and fit the active field.
    ;; Unsigned comparison rejects negative values after conversion.
    local.get $x i32.trunc_sat_f64_s local.tee $p f64.convert_i32_s local.get $x f64.ne
    local.get $p global.get $fieldCount i32.ge_u i32.or if (@fail "invalid field range") end
    local.get $op if
      global.get $status if return end
      i32.const 48 local.get $p i32.const 3 i32.shl i64.load offset=65536 call $num call $pushResult
    else
      call $popReal local.set $y
      global.get $status if return end
      local.get $p i32.const 3 i32.shl local.get $y f64.store offset=65536
    end
    return
  end
  local.get $op i32.const 2 i32.eq if local.get $x call $sin call $pushReal return end
  local.get $op i32.const 3 i32.eq if local.get $x call $cos call $pushReal return end
  local.get $op i32.const 4 i32.eq if local.get $x f64.sqrt call $pushReal return end
  local.get $op i32.const 5 i32.eq if local.get $x f64.floor call $pushReal return end
  local.get $op i32.const 6 i32.eq if local.get $x f64.ceil call $pushReal return end
  call $popReal local.set $y
  local.get $op i32.const 7 i32.eq if local.get $y local.get $x call $atan2 call $pushReal return end
  local.get $op i32.const 8 i32.eq if local.get $y local.get $x f64.min call $pushReal return end
  local.get $y local.get $x f64.max call $pushReal)
