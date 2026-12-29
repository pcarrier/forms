;; Static compilation of a Form program with a known result stack. STORM's parser,
;; interner, data stack and copy-on-write vectors are compiler data structures.
;; Nothing in the source program executes during compilation.
(global $stork (mut i32) (i32.const 0))
(global $bootstrapSize (mut i32) (i32.const 0))
(global $whileWord (mut i32) (i32.const 0))
(global $inputs (mut i32) (i32.const 0))
(global $active (mut i32) (i32.const 0))
(global $output (mut i32) (i32.const 0)) ;; one byte per scratch region

;; Internal kinds 60, 61 and 64 are read-only F64, Str and U32 vectors.
;; 62 and 63 are writable vectors and maps. Their descriptors use the
;; high half of the local index for a pointer identifying the region.
;; For maps the pointer also stores the key kind, initially unknown.
(global $stride (mut i32) (i32.const 0))
(func $scratch (param $k i32) (result i32)
  (local $id i32)
  global.get $output i32.eqz if
    call $buffer global.set $output
    i32.const 0 global.set $stride
  end
  ;; Each region has an eight-byte header allowance and capacity times
  ;; its slot width. A map's four spare bytes allow rounding down to
  ;; double alignment even when its capacity is one.
  i32.const 0x20 i32.const 0 call $indexed ;; local.get out
  global.get $stride if
    i32.const 0x20 i32.const 1 call $indexed ;; local.get capacity
    global.get $stride call $emitI32 i32.const 0x6c call $emit
    global.get $output call $len i32.const 3 i32.shl call $emitI32
    i32.const 0x6a call $emit
    global.get $stride i32.const 4 i32.and if
      i32.const -8 call $emitI32 i32.const 0x71 call $emit
    end
    i32.const 0x6a call $emit
  end
  i32.const 0x24 global.get $idxOut call $indexed
  global.get $output local.get $k call $byte
  global.get $stride i32.const 8 i32.const 12 local.get $k i32.const 11 i32.eq select
    i32.add global.set $stride
  i32.const 4 call $alloc local.tee $id i32.const 0 i32.store
  local.get $id)

(func $lane (param $v i32) (result i32)
  local.get $v i32.load offset=12)

(func $captureLane (param $k i32) (param $id i32) (result i32)
  (local $v i32)
  local.get $k call $capture local.tee $v local.get $id i32.store offset=12
  local.get $v)

(func $builder (param $v i32) (result i32)
  (local $k i32) (local $id i32)
  local.get $v call $kind local.tee $k i32.const 11 i32.sub i32.const 1 i32.gt_u
  if local.get $v return end
  global.get $mixing if (@fail "dynamic collection") call $undef return end
  global.get $shading if (@fail "unsupported shader collection") call $undef return end
  global.get $selfWord if (@fail "unsupported recursive collection") call $undef return end
  local.get $k i32.const 11 i32.eq if
    local.get $v call $len if local.get $v i32.const 0 call $materializeVector return end
  end
  local.get $v call $len if (@fail "expected empty output collection") call $undef return end
  local.get $k call $scratch local.set $id
  global.get $idxEmptyVector global.get $idxEmptyMap local.get $k i32.const 11 i32.eq select call $invoke
  local.get $k i32.const 51 i32.add local.get $id call $captureLane)

;; The stack can contain several versions of a collection, or two
;; different locals referring to the same region after a branch.
(func $aliased (param $v i32) (result i32)
  (local $i i32) (local $x i32)
  block $end loop $more
    local.get $i global.get $data call $len i32.ge_u br_if $end
    local.get $i call $slot i32.load local.tee $x call $kind local.get $v call $kind i32.eq if
      local.get $x call $lane local.get $v call $lane i32.eq if i32.const 1 return end
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  i32.const 0)

;; Update in place unless another stack slot needs the old value.
(func $writable (param $v i32) (result i32)
  (local $k i32) (local $id i32)
  local.get $v call $aliased i32.eqz if local.get $v return end
  local.get $v call $kind local.tee $k i32.const 51 i32.sub call $scratch local.tee $id
  local.get $v call $lane i32.load i32.store
  local.get $v call $loadLocal
  global.get $idxCopyVector global.get $idxCopyMap local.get $k i32.const 62 i32.eq select call $invoke
  local.get $k local.get $id call $captureLane)

(func $collection (param $op i32) (param $fallback i32)
  (local $c i32) (local $k i32) (local $key i32) (local $value i32)
  local.get $op i32.const 4 i32.eq if call $pop call $emitSize return end
  local.get $op i32.const 24 i32.eq if
    call $pop local.set $value
    call $pop call $builder local.tee $c i32.const 62 call $is i32.eqz if return end
    local.get $value i32.const 48 call $is drop
    local.get $c call $writable local.set $c
    local.get $c call $loadLocal local.get $value call $loadLocal
    global.get $idxAppend call $invoke
    i32.const 62 local.get $c call $lane call $captureLane call $push return
  end
  local.get $op i32.const 30 i32.eq if call $pop local.set $value end
  call $pop local.set $key
  call $pop local.tee $c call $kind i32.const 11 i32.sub i32.const 1 i32.le_u
  local.get $value i32.eqz i32.and
  local.get $key call $kind i32.const 11 i32.sub i32.const 1 i32.gt_u i32.and if
    local.get $key call $child if
      local.get $op local.get $c local.get $key call $child call $readLiteral return
    end
  end
  local.get $c call $builder local.tee $c call $kind i32.const 63 i32.eq if
    ;; The first access fixes the key kind before copying. The source
    ;; may have entries from an earlier iteration on the next visit.
    local.get $key call $kind local.tee $k i32.const 9 i32.ne
    local.get $k i32.const 17 i32.ne i32.and if (@fail "expected Str or U32 map key") return end
    local.get $c call $lane i32.load if
      local.get $key local.get $c call $lane i32.load call $is i32.eqz if return end
    end
    local.get $c call $lane local.get $k i32.store
    local.get $value if local.get $c call $writable local.set $c end
    local.get $c call $loadLocal local.get $key call $loadLocal
    i32.const 0x41 local.get $k i32.const 17 i32.eq call $indexed
    local.get $value if
      local.get $value i32.const 17 call $is drop
      local.get $value call $loadLocal
      local.get $fallback if
        local.get $fallback call $loadLocal global.get $idxAccumulate call $invoke
      else
        global.get $idxSet call $invoke
      end
      i32.const 63 local.get $c call $lane call $captureLane call $push return
    end
    local.get $op i32.const 32 i32.eq if
      global.get $idxHas call $invoke i32.const 3 call $produce return
    end
    global.get $idxGet call $invoke i32.const 17 call $produce return
  end
  local.get $op local.get $c local.get $key call $readSequence)

;; Wasm add/sub/mul are consecutive within each numeric family.
(func $math (param $op i32)
  (local $a i32) (local $b i32) (local $k i32) (local $t i32) (local $ins i32)
  call $pop local.set $b call $pop local.tee $a call $kind local.set $k
  local.get $b local.get $k call $is i32.eqz if return end
  local.get $k call $castNumber
  local.get $k i32.const 3 i32.eq local.get $op i32.const 74 i32.eq i32.and i32.or
  i32.eqz if (@fail "expected numeric operands") return end
  local.get $op i32.const 71 i32.eq if
    local.get $k call $numIsInt i32.eqz if (@fail "expected integer exponentiation") return end
    local.get $k local.get $a local.get $b call $intPower return
  end
  local.get $op i32.const 70 i32.eq
  local.get $op i32.const 67 i32.eq local.get $k call $numIsInt i32.and i32.or if
    local.get $k call $numIsInt i32.eqz if (@fail "expected integer operands for /%") return end
    local.get $op local.get $k local.get $a local.get $b call $intDivision return
  end
  local.get $a call $loadLocal local.get $b call $loadLocal
  local.get $k call $wasmType local.set $t
  local.get $op i32.const 67 i32.le_u if
    i32.const 0x6a local.set $ins
    local.get $t i32.const 0x7e i32.eq if i32.const 0x7c local.set $ins end
    local.get $t i32.const 0x7d i32.eq if i32.const 0x92 local.set $ins end
    local.get $t i32.const 0x7c i32.eq if i32.const 0xa0 local.set $ins end
    local.get $ins local.get $op i32.add i32.const 64 i32.sub call $emit
    local.get $k call $narrowInt
    local.get $k call $produce return
  end
  ;; Select eq, then offset for lt/le and unsigned integer comparisons.
  i32.const 0x46 local.set $ins
  local.get $t i32.const 0x7e i32.eq if i32.const 0x51 local.set $ins end
  local.get $t i32.const 0x7d i32.eq if i32.const 0x5b local.set $ins end
  local.get $t i32.const 0x7c i32.eq if i32.const 0x61 local.set $ins end
  local.get $op i32.const 74 i32.ne if
    local.get $ins i32.const 2 i32.add local.set $ins
    local.get $op i32.const 75 i32.eq if
      local.get $ins i32.const 4 i32.const 2 local.get $t i32.const 0x7e i32.ge_u select i32.add local.set $ins
    end
    local.get $k i32.const 32 i32.lt_u if local.get $ins i32.const 1 i32.add local.set $ins end
  end
  local.get $ins call $emit i32.const 3 call $produce)

;; Give each loop variable (or branch result) an independent local, even
;; when two input slots currently refer to the same value.
(func $fork (result i32)
  (local $i i32) (local $out i32) (local $v i32)
  call $vec local.set $out
  block $end loop $more
    local.get $i global.get $data call $len i32.ge_u br_if $end
    local.get $i call $slot i32.load local.tee $v call $kind i32.const 11 i32.eq global.get $shading i32.and if
      ;; A shader can carry the same static quotation through both arms.
      local.get $out local.get $v call $venqueue
    else
      local.get $v call $builder local.tee $v call $loadLocal
      local.get $out local.get $v call $kind local.get $v call $lane call $captureLane call $venqueue
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $out)
(func $join (param $target i32) (param $unchanged i32)
  (local $i i32) (local $v i32) (local $to i32)
  local.get $target call $len global.get $data call $len i32.ne if
    (@fail "stack height mismatch at control flow join") return
  end
  ;; Parallel assignment. Load all sources before overwriting any target.
  block $end loop $read
    local.get $i local.get $target call $len i32.ge_u br_if $end
    local.get $i call $slot i32.load local.set $v
    local.get $target local.get $i call $vget local.tee $to local.get $v i32.ne if
      local.get $unchanged if (@fail "while test must preserve its inputs") return end
      local.get $v local.get $to call $kind call $is i32.eqz if return end
      local.get $v call $kind i32.const 62 i32.sub i32.const 1 i32.le_u if
        local.get $v call $lane local.get $to call $lane i32.ne if (@fail "scratch identity mismatch") return end
      end
      local.get $v call $loadLocal
    end
    local.get $i i32.const 1 i32.add local.set $i br $read
  end end
  block $end loop $write
    local.get $i i32.eqz br_if $end
    local.get $i i32.const 1 i32.sub local.tee $i call $slot i32.load
    local.get $target local.get $i call $vget local.tee $to i32.ne if local.get $to call $saveLocal end
    br $write
  end end)
(func $control (param $looping i32)
  (local $right i32) (local $left i32) (local $start i32) (local $merge i32) (local $test i32)
  call $pop local.tee $right i32.const 11 call $is i32.eqz if return end
  call $pop local.tee $left i32.const 11 call $is i32.eqz if return end
  call $flushCharge
  local.get $looping if
    global.get $whileBase call $loopStart
    call $fork local.tee $start call $vclone global.set $data
    i32.const 0x02 i32.const 0x40 call $indexed ;; block
    i32.const 0x03 i32.const 0x40 call $indexed ;; loop
    local.get $left call $sequence call $flushCharge
    call $pop local.tee $test i32.const 3 call $is i32.eqz if return end
    local.get $start i32.const 1 call $join
    local.get $test call $loadLocal i32.const 0x45 call $emit ;; i32.eqz
    i32.const 0x0d i32.const 1 call $indexed ;; br_if done
    local.get $right call $sequence
    global.get $mixing if global.get $whileStep call $charge call $flushCharge end
    local.get $start i32.const 0 call $join
    i32.const 0x0c i32.const 0 call $indexed ;; br loop
    i32.const 0x0b call $emit
    local.get $start global.set $data call $loopEnd
  else
    call $pop local.tee $test i32.const 3 call $is i32.eqz if return end
    global.get $data call $vclone local.set $start
    local.get $test call $loadLocal
    i32.const 0x04 i32.const 0x40 call $indexed ;; if
    global.get $branchDepth i32.const 1 i32.add global.set $branchDepth
    local.get $left call $sequence call $flushCharge
    call $fork local.set $merge
    i32.const 0x05 call $emit ;; else
    local.get $start global.set $data
    local.get $right call $sequence call $flushCharge
    global.get $branchDepth i32.const 1 i32.sub global.set $branchDepth
    local.get $merge i32.const 0 call $join
    local.get $merge global.set $data
  end
  i32.const 0x0b call $emit)

;; A static dictionary can add names, including local quotations. Reserve
;; STORK bindings so the library's derived while has its standard meaning.
(func $checkName (param $name i32)
  local.get $name i32.const 8 call $is i32.eqz if return end
  ;; Shader sliders can reuse a STORK spelling, e.g. the test card’s roll.
  global.get $shading global.get $bootstrapSize i32.eqz i32.or if return end
  global.get $stork local.get $name call $mget
  local.get $name (@text "~while~") call $sym i32.eq i32.or if
    (@fail "cannot shadow STORK in compiled code")
  end)
(func $scope (param $map i32)
  (local $i i32)
  local.get $map i32.const 12 call $is i32.eqz if return end
  block $end loop $more
    local.get $i local.get $map call $len i32.ge_u br_if $end
    local.get $map local.get $i call $mkey call $checkName
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  global.get $contexts local.get $map call $venqueue)

(func $operation (param $op i32)
  (local $v i32)
  global.get $mixing if
    local.get $op i32.const 8 i32.sub i32.const 1 i32.le_u
    local.get $op i32.const 24 i32.eq i32.or local.get $op i32.const 30 i32.eq i32.or
    if (@fail "dynamic operation") return end
    local.get $op call $chargeOp
  end
  local.get $op i32.const 128 i32.ge_u global.get $shading i32.and if
    local.get $op call $shaderOp return
  end
  global.get $shading global.get $mixing i32.or i32.eqz if local.get $op call $staticOp if return end end
  local.get $op i32.const 77 i32.sub i32.const 4 i32.le_u if local.get $op call $bitwise return end
  local.get $op i32.const 68 i32.eq if call $emitCast return end
  local.get $op i32.const 3 i32.eq if
    call $pop call $kind local.tee $v i32.const 60 i32.sub i32.const 4 i32.le_u if
      i32.const 12 i32.const 11 local.get $v i32.const 63 i32.eq select local.set $v
    end
    i32.const 19 local.get $v i64.extend_i32_u call $num call $literal return
  end
  local.get $op i32.const 8 i32.eq if call $pop call $scope return end
  local.get $op i32.const 9 i32.eq if
    global.get $contexts call $vpop i32.eqz if (@fail "no scope to leave") end return
  end
  local.get $op i32.const 47 i32.eq local.get $op i32.const 49 i32.eq i32.or if
    call $pop local.tee $v call $kind i32.const 19 i32.ne
    local.get $v call $child i32.eqz i32.or if (@fail "expected a literal U8 depth") return end
    local.get $op local.get $v call $child call $bits i32.wrap_i64 call $stackOp return
  end
  local.get $op i32.const 48 i32.eq if call $pop drop return end
  local.get $op i32.const 39 i32.eq if i32.const 0 call $control return end
  local.get $op i32.const 2 i32.eq if
    call $pop local.tee $v i32.const 11 call $is if local.get $v call $sequence end return
  end
  local.get $op i32.const 4 i32.eq local.get $op i32.const 24 i32.eq i32.or
  local.get $op i32.const 30 i32.sub i32.const 2 i32.le_u i32.or if
    global.get $shading if (@fail "unsupported shader collection") return end
    local.get $op i32.const 0 call $collection return
  end
  local.get $op i32.const 64 i32.sub i32.const 3 i32.le_u
  local.get $op i32.const 70 i32.sub i32.const 2 i32.le_u i32.or
  local.get $op i32.const 74 i32.sub i32.const 1 i32.le_u i32.or if
    local.get $op call $math return
  end
  (@fail "unsupported primitive"))

(func $lower (param $v i32)
  (local $x i32) (local $k i32) (local $i i32) (local $scope i32) (local $name i32)
  global.get $mixing if local.get $v call $kind i32.const 8 i32.eq i32.const 1 i32.add call $charge end
  local.get $v call $kind i32.const 8 i32.eq if
    global.get $contexts call $len local.set $i
    block $bound
      block $end loop $more
        local.get $i i32.eqz br_if $end
        global.get $contexts local.get $i i32.const 1 i32.sub local.tee $i call $vget local.tee $scope
        local.get $v call $mget local.tee $x if
          ;; The loop scope already holds compiler stack descriptors.
          local.get $scope global.get $indexScope i32.eq if
            global.get $selfWord if
              local.get $i global.get $selfDepth i32.lt_u if (@fail "recursive loop capture") return end
            end
            local.get $x call $push return
          end
          local.get $v local.set $name br $bound
        end
        br $more
      end end
      global.get $inputs local.get $v call $mget local.tee $x if local.get $x call $push return end
      global.get $stork local.get $v call $mget local.tee $x br_if $bound
      (@text "undefined symbol ") local.tee $x local.get $v call $append local.get $x call $fault return
    end
    ;; Recognize the actual STORK definition, never an arbitrary name.
    local.get $x global.get $whileWord i32.eq if i32.const 1 call $control return end
    global.get $shading i32.eqz if
      global.get $mixing i32.eqz if local.get $x call $staticWord if return end end
      local.get $x global.get $eachIndexWord i32.eq if call $eachIndex return end
      local.get $x global.get $doWhileWord i32.eq if call $doWhile return end
    end
    local.get $x local.set $v
  end
  local.get $v call $kind local.tee $k i32.eqz if
    local.get $v call $tagNumber i64.const 6 i64.eq if
      local.get $v call $child local.tee $x call $kind i32.const 11 i32.eq if
        local.get $name if local.get $name local.get $x call $recursive if return end end
        local.get $x call $sequence return
      end
      local.get $x call $kind i32.const 19 i32.eq if
        local.get $x call $bits i32.wrap_i64 call $operation return
      end
    end
  end
  local.get $v call $lowerData)

;; Data selected by get must never execute as a word or opcode.
(func $lowerData (param $v i32)
  (local $k i32)
  local.get $v call $kind i32.const 58 i32.eq if local.get $v call $unquote return end
  local.get $v call $kind local.tee $k i32.const 11 i32.sub i32.const 1 i32.le_u if local.get $v call $push return end
  local.get $k call $scalarKind if local.get $v call $literal return end
  global.get $shading global.get $mixing i32.or i32.eqz if
    local.get $k i32.const 1 i32.sub i32.const 1 i32.le_u
    local.get $k i32.const 9 i32.sub i32.const 1 i32.le_u i32.or
    local.get $k i32.eqz local.get $v call $tagNumber i64.const 6 i64.ne i32.and i32.or
    if local.get $v call $literal return end
  end
  (@fail "unsupported literal or alias"))

(func $sequence (param $forms i32)
  (local $i i32) (local $n i32) (local $form i32)
  global.get $active call $len local.set $i
  block $end loop $check
    local.get $i i32.eqz br_if $end
    global.get $active local.get $i i32.const 1 i32.sub local.tee $i call $vget local.get $forms i32.eq
    if (@fail "recursive definition") return end br $check
  end end
  global.get $active local.get $forms call $venqueue
  global.get $contexts call $len local.set $n
  block $end loop $more
    global.get $status br_if $end
    local.get $i local.get $forms call $len i32.ge_u br_if $end
    global.get $mixing i32.eqz if
      local.get $forms local.get $i call $consumeLiteral if
        local.get $i i32.const 2 i32.add local.set $i br $more
      end
    end
    ;; Non-shader scopes cannot shadow any STORK name, including def.
    local.get $forms local.get $i call $vget local.tee $form global.get $defName i32.eq
    global.get $shading i32.eqz i32.and if
      global.get $mixing if (@fail "dynamic definition") br $end end
      local.get $forms local.get $i local.get $n call $define
      local.get $i i32.const 2 i32.add local.set $i
    else
      local.get $form global.get $getOrName i32.eq global.get $shading i32.eqz i32.and if
        local.get $forms local.get $i call $accumulation if
          local.get $i i32.const 2 i32.add local.set $i
        else
          local.get $form call $lower
        end
      else
        local.get $form call $lower
      end
    end
    global.get $contexts call $len local.get $n i32.lt_u if (@fail "cannot leave caller scope") return end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  global.get $active call $vpop drop
  global.get $contexts call $len local.get $n i32.ne if (@fail "unbalanced scope") end)

;; Reset between translations. The source and signature then live above
;; page zero until all emitted bytes have been copied out by the caller.
(func (export "reset") (param $bare i32)
  i32.const 65536 global.set $heap
  i32.const 0 global.set $status
  i32.const 0 global.set $faultMsg
  i32.const 0 global.set $resultKind
  call $buffer global.set $resultKinds
  i32.const 0 global.set $mixing
  i32.const 0 global.set $shading
  i32.const 0 global.set $output
  call $map global.set $symbols
  call $map global.set $inputs
  call $vec global.set $contexts
  call $vec global.set $active
  call $vec global.set $data
  call $buffer global.set $body
  call $buffer global.set $locals
  call $buffer global.set $params
  local.get $bare if
    i32.const 0 global.set $bootstrapSize
    call $map global.set $stork
  else
    global.get $librarySize global.set $bootstrapSize
    i32.const 8192 global.get $librarySize call $parse i32.const 0 call $vget global.set $stork
  end
  global.get $stork (@text "while") call $sym call $mget global.set $whileWord
  call $resetRecursion
  call $resetWords)

(func $parameters (param $signature i32)
  (local $i i32) (local $k i32) (local $key i32) (local $map i32)
  local.get $signature call $len i32.const 1 i32.ne if (@fail "expected one signature map") return end
  local.get $signature i32.const 0 call $vget local.tee $map i32.const 12 call $is i32.eqz if return end
  global.get $params i32.const 0x7f call $byte
  global.get $params i32.const 0x7f call $byte
  block $end loop $more
    local.get $i local.get $map call $len i32.ge_u br_if $end
    local.get $map local.get $i call $mkey local.tee $key call $checkName
    local.get $map local.get $i call $mval local.tee $k i32.const 19 call $is i32.eqz if return end
    local.get $k call $bits i32.wrap_i64 local.set $k
    local.get $k call $castNumber local.get $k i32.const 3 i32.eq i32.or
    local.get $k i32.const 60 i32.sub i32.const 1 i32.le_u i32.or
    local.get $k i32.const 64 i32.eq i32.or
    i32.eqz if (@fail "unsupported input kind") return end
    global.get $inputs local.get $key local.get $k global.get $params call $len i64.extend_i32_u call $num call $mset
    global.get $params local.get $k call $wasmType call $byte
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end)

(func (export "compile") (param $src i32) (param $size i32) (param $sig i32) (param $len i32) (result i32)
  (local $v i32) (local $k i32) (local $i i32) (local $types i32)
  local.get $sig local.get $len call $parse call $parameters
  global.get $status if i32.const 0 return end
  call $halfInputs
  i32.const 0 global.set $helperCount
  local.get $src local.get $size call $parse local.set $v
  global.get $storElided if (@fail "elided source") end
  local.get $v call $sequence
  global.get $status if i32.const 0 return end
  ;; Keep each result in its native Wasm type, in Form stack order.
  ;; Beyond the portable Wasm result limit, let the linked runtime handle it.
  global.get $data call $len i32.const 1000 i32.gt_u if
    (@fail "too many WebAssembly results") i32.const 0 return
  end
  call $buffer local.set $types
  block $end loop $more
    local.get $i global.get $data call $len i32.ge_u br_if $end
    local.get $i call $slot i32.load local.tee $v call $kind i32.const 11 i32.eq if
      local.get $v i32.const 1 call $materializeVector local.set $v
    else
      local.get $v call $builder local.set $v
    end
    local.get $v call $kind local.set $k
    global.get $status if i32.const 0 return end
    local.get $k i32.const 62 i32.sub i32.const 1 i32.le_u if
      local.get $k i32.const 51 i32.sub local.set $k
    else
      local.get $k i32.const 3 i32.ne local.get $k i32.const 16 i32.lt_u i32.and
      local.get $k i32.const 50 i32.gt_u i32.or if (@fail "unsupported result kind") i32.const 0 return end
    end
    local.get $v call $loadLocal
    local.get $k i32.const 12 i32.eq if
      local.get $v call $lane i32.load i32.const 17 i32.eq if global.get $idxMarkU32Keys call $invoke end
    end
    local.get $types local.get $k call $wasmType call $byte
    global.get $resultKinds local.get $k call $byte
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $i i32.const 1 i32.eq if local.get $k global.set $resultKind end
  i32.const 0x0b call $emit
  local.get $types call $moduleBytes)
