;; Static compilation of a Form program with a known result stack. STORM's parser,
;; interner, data stack and copy-on-write vectors are compiler data structures.
;; Nothing in the source program executes during compilation.
(global $stork (mut i32) (i32.const 0))
(global $whileWord (mut i32) (i32.const 0))
(global $inputs (mut i32) (i32.const 0))
(global $active (mut i32) (i32.const 0))
(global $output (mut i32) (i32.const 0))
(global $mapKeyKind (mut i32) (i32.const 0))

;; Internal kinds 60, 61 and 64 are read-only F64, Str and U32 vectors.
;; 62 and 63 are the single writable vector or map returned by run.
(func $builder (param $v i32) (result i32)
  (local $k i32)
  local.get $v call $kind local.tee $k i32.const 11 i32.sub i32.const 1 i32.gt_u
  if local.get $v return end
  global.get $shading if (@fail "unsupported shader collection") call $undef return end
  local.get $v call $len global.get $output i32.or if
    (@fail "expected a single empty output collection") call $undef return
  end
  local.get $k global.set $output
  global.get $idxEmptyVector global.get $idxEmptyMap local.get $k i32.const 11 i32.eq select call $invoke
  local.get $k i32.const 51 i32.add call $capture)

;; A write is valid only if all other references to the previous version
;; were consumed. This permits e.g. 'over over get' before a map update.
(func $exclusive (param $k i32)
  (local $i i32)
  block $end loop $more
    local.get $i global.get $data call $len i32.ge_u br_if $end
    local.get $i call $slot i32.load call $kind local.get $k i32.eq if
      (@fail "cannot mutate a shared output") return
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end)

(func $collection (param $op i32) (param $fallback i32)
  (local $c i32) (local $k i32) (local $key i32) (local $value i32)
  local.get $op i32.const 4 i32.eq if call $pop call $emitSize return end
  local.get $op i32.const 24 i32.eq if
    call $pop local.set $value
    call $pop call $builder local.tee $c i32.const 62 call $is drop
    local.get $value i32.const 48 call $is drop
    i32.const 62 call $exclusive
    local.get $c call $loadLocal local.get $value call $loadLocal
    global.get $idxAppend call $invoke i32.const 62 call $produce return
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
    local.get $c call $loadLocal local.get $key call $loadLocal
    ;; A single map is built across all branches and loop iterations.
    ;; Its first access fixes the key type, even if it is only a lookup.
    local.get $key call $kind local.tee $k i32.const 9 i32.ne
    local.get $k i32.const 17 i32.ne i32.and if (@fail "expected Str or U32 map key") return end
    global.get $mapKeyKind if
      local.get $key global.get $mapKeyKind call $is i32.eqz if return end
    end
    local.get $k global.set $mapKeyKind
    i32.const 0x41 local.get $k i32.const 17 i32.eq call $indexed
    local.get $value if
      i32.const 63 call $exclusive
      local.get $value i32.const 17 call $is drop
      local.get $value call $loadLocal
      local.get $fallback if
        local.get $fallback call $loadLocal global.get $idxAccumulate call $invoke
      else
        global.get $idxSet call $invoke
      end
      i32.const 63 call $produce return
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
  local.get $k call $numIsInt local.get $k i32.const 48 i32.sub i32.const 1 i32.le_u i32.or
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
      local.get $out local.get $v call $kind call $capture call $venqueue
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
  local.get $looping if
    call $fork local.tee $start call $vclone global.set $data
    i32.const 0x02 i32.const 0x40 call $indexed ;; block
    i32.const 0x03 i32.const 0x40 call $indexed ;; loop
    local.get $left call $sequence
    call $pop local.tee $test i32.const 3 call $is i32.eqz if return end
    local.get $start i32.const 1 call $join
    local.get $test call $loadLocal i32.const 0x45 call $emit ;; i32.eqz
    i32.const 0x0d i32.const 1 call $indexed ;; br_if done
    local.get $right call $sequence
    local.get $start i32.const 0 call $join
    i32.const 0x0c i32.const 0 call $indexed ;; br loop
    i32.const 0x0b call $emit
    local.get $start global.set $data
  else
    call $pop local.tee $test i32.const 3 call $is i32.eqz if return end
    global.get $data call $vclone local.set $start
    local.get $test call $loadLocal
    i32.const 0x04 i32.const 0x40 call $indexed ;; if
    local.get $left call $sequence
    call $fork local.set $merge
    i32.const 0x05 call $emit ;; else
    local.get $start global.set $data
    local.get $right call $sequence
    local.get $merge i32.const 0 call $join
    local.get $merge global.set $data
  end
  i32.const 0x0b call $emit)

;; A static dictionary can add names, including local quotations. Reserve
;; STORK bindings so the library's derived while has its standard meaning.
(func $checkName (param $name i32)
  local.get $name i32.const 8 call $is i32.eqz if return end
  ;; Shader sliders can reuse a STORK spelling, e.g. the test card’s roll.
  global.get $shading if return end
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
  local.get $op i32.const 128 i32.ge_u global.get $shading i32.and if
    local.get $op call $shaderOp return
  end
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
  (local $x i32) (local $k i32) (local $i i32) (local $scope i32)
  local.get $v call $kind i32.const 8 i32.eq if
    global.get $contexts call $len local.set $i
    block $bound
      block $end loop $more
        local.get $i i32.eqz br_if $end
        global.get $contexts local.get $i i32.const 1 i32.sub local.tee $i call $vget local.tee $scope
        local.get $v call $mget local.tee $x if
          ;; The loop scope already holds compiler stack descriptors.
          local.get $scope global.get $indexScope i32.eq if local.get $x call $push return end
          br $bound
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
      local.get $x global.get $eachIndexWord i32.eq if call $eachIndex return end
      local.get $x global.get $doWhileWord i32.eq if call $doWhile return end
    end
    local.get $x local.set $v
  end
  local.get $v call $kind local.tee $k i32.eqz if
    local.get $v call $tagNumber i64.const 6 i64.eq if
      local.get $v call $child local.tee $x call $kind i32.const 11 i32.eq if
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
  local.get $v call $kind local.tee $k i32.const 11 i32.sub i32.const 1 i32.le_u if local.get $v call $push return end
  local.get $k call $numIsInt local.get $k i32.const 48 i32.sub i32.const 1 i32.le_u i32.or
  local.get $k i32.const 3 i32.eq i32.or if local.get $v call $literal return end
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
    ;; Non-shader scopes cannot shadow any STORK name, including def.
    local.get $forms local.get $i call $vget local.tee $form global.get $defName i32.eq
    global.get $shading i32.eqz i32.and if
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
(func (export "reset")
  i32.const 65536 global.set $heap
  i32.const 0 global.set $status
  i32.const 0 global.set $faultMsg
  i32.const 0 global.set $resultKind
  call $buffer global.set $resultKinds
  i32.const 0 global.set $shading
  i32.const 0 global.set $output
  i32.const 0 global.set $mapKeyKind
  call $map global.set $symbols
  call $map global.set $inputs
  call $vec global.set $contexts
  call $vec global.set $active
  call $vec global.set $data
  call $buffer global.set $body
  call $buffer global.set $locals
  call $buffer global.set $params
  i32.const 8192 global.get $librarySize call $parse i32.const 0 call $vget global.set $stork
  global.get $stork (@text "while") call $sym call $mget global.set $whileWord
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
    local.get $k call $numIsInt local.get $k i32.const 3 i32.eq i32.or
    local.get $k i32.const 48 i32.sub i32.const 1 i32.le_u i32.or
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
    local.get $i call $slot i32.load call $builder local.tee $v call $kind local.set $k
    global.get $status if i32.const 0 return end
    local.get $k i32.const 62 i32.sub i32.const 1 i32.le_u if
      global.get $output local.set $k
    else
      local.get $k i32.const 3 i32.ne local.get $k i32.const 16 i32.lt_u i32.and
      local.get $k i32.const 49 i32.gt_u i32.or if (@fail "unsupported result kind") i32.const 0 return end
    end
    local.get $v call $loadLocal
    local.get $k i32.const 12 i32.eq global.get $mapKeyKind i32.const 17 i32.eq i32.and if
      global.get $idxMarkU32Keys call $invoke
    end
    local.get $types local.get $k call $wasmType call $byte
    global.get $resultKinds local.get $k call $byte
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $i i32.const 1 i32.eq if local.get $k global.set $resultKind end
  i32.const 0x0b call $emit
  local.get $types call $moduleBytes)
