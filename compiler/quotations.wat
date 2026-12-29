;; Fold quotation construction on the compiler stack. Keep source Forms
;; immutable: a definition can return the same vector at several call sites.
(global $literalName (mut i32) (i32.const 0))
(global $eachWord (mut i32) (i32.const 0))
(global $eachKvWord (mut i32) (i32.const 0))
(global $mapWord (mut i32) (i32.const 0))
(global $condWord (mut i32) (i32.const 0))
(global $dipWord (mut i32) (i32.const 0))

(func $resetQuotes
  (@text "literal") call $libraryName global.set $literalName
  global.get $stork (@text "each") call $sym call $mget global.set $eachWord
  global.get $stork (@text "each-kv") call $sym call $mget global.set $eachKvWord
  global.get $stork (@text "map") call $sym call $mget global.set $mapWord
  global.get $stork (@text "cond") call $sym call $mget global.set $condWord
  global.get $stork (@text "dip") call $sym call $mget global.set $dipWord)

;; Undo $literal when moving a value into a quotation. A computed scalar
;; keeps its Wasm local in a private kind-58 wrapper, unboxed by $lowerData.
;; Never hide an alias to writable storage from the ownership check.
(func $quotedItem (param $v i32) (result i32)
  (local $slot i32)
  local.get $v call $kind i32.const 11 i32.sub i32.const 1 i32.le_u if local.get $v return end
  local.get $v call $child if local.get $v call $child return end
  local.get $v call $kind i32.const 62 i32.sub i32.const 1 i32.le_u if
    (@fail "cannot capture a shared output") call $undef return
  end
  i32.const 58 global.get $body i64.extend_i32_u call $num local.tee $slot local.get $v i32.store offset=4
  local.get $slot)

;; A recursive function has its own local numbering. A lookup from a
;; surrounding map must never read a local belonging to another body.
(func $unquote (param $v i32)
  local.get $v call $bits i32.wrap_i64 global.get $body i32.ne if
    (@fail "cannot capture an outer local") return
  end
  local.get $v call $child call $push)

;; Tags, symbols and strings can be held as data until dropped or evaluated.
;; Do not treat their address in the compiler as a runtime value.
(func $staticOnly (param $v i32) (result i32)
  local.get $v call $kind i32.const 11 i32.lt_u
  local.get $v call $kind i32.const 3 i32.ne i32.and
  local.get $v call $child i32.eqz i32.eqz i32.and)
(func $quotedData (param $v i32)
  local.get $v call $kind i32.const 11 i32.lt_u if
    local.get $v call $literal
  else
    local.get $v call $lowerData
  end)

;; Writable vectors hold F64s. At the result boundary a static vector can
;; also contain booleans or numbers of any one kind. Store the kind in the
;; reserved header word and preserve all 64 bits of integer payloads.
(func $materializeVector (param $v i32) (param $result i32) (result i32)
  (local $i i32) (local $item i32) (local $out i32) (local $kind i32)
  call $vec call $builder local.set $out
  global.get $status if call $undef return end
  local.get $result i32.eqz if i32.const 48 local.set $kind end
  block $end loop $more
    local.get $i local.get $v call $len i32.ge_u br_if $end
    local.get $v local.get $i call $vget call $quotedData
    call $pop local.set $item
    local.get $kind i32.eqz if
      local.get $item call $kind local.tee $kind call $scalarKind i32.eqz if
        (@fail "expected a numeric or boolean vector") call $undef return
      end
      local.get $kind i32.const 48 i32.ne if
        local.get $out call $loadLocal local.get $kind call $emitI32
        i32.const 0x36 i32.const 2 call $indexed i32.const 4 call $emit ;; i32.store offset=4
      end
    end
    local.get $item local.get $kind call $is i32.eqz if call $undef return end
    local.get $out call $loadLocal local.get $item call $loadLocal
    local.get $kind i32.const 48 i32.lt_u if
      local.get $kind call $wideInt i32.eqz if i32.const 0xad call $emit end
      i32.const 0xbf call $emit ;; f64.reinterpret_i64
    else
      local.get $kind i32.const 49 i32.eq if i32.const 0xbb call $emit end
    end
    global.get $idxAppend call $invoke i32.const 0x1a call $emit
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $out)

;; A literal at the end of a word could consume its caller's next form.
;; Leave that case to linked STORM.
(func $consumeLiteral (param $forms i32) (param $i i32) (result i32)
  (local $v i32)
  global.get $shading if i32.const 0 return end
  local.get $forms local.get $i call $vget local.tee $v global.get $literalName i32.ne if
    local.get $v call $kind if i32.const 0 return end
    local.get $v call $tagNumber i64.const 6 i64.ne if i32.const 0 return end
    local.get $v call $child local.tee $v call $kind i32.const 19 i32.ne if i32.const 0 return end
    local.get $v call $bits i64.const 19 i64.ne if i32.const 0 return end
  end
  local.get $forms local.get $i i32.const 1 i32.add call $vget local.tee $v if
    local.get $v call $quotedData
  else (@fail "missing literal") end
  i32.const 1)

(func $staticOp (param $op i32) (result i32)
  (local $n i32) (local $v i32) (local $a i32) (local $b i32)
  global.get $data call $len local.set $n
  local.get $op i32.const 11 i32.eq if
    global.get $selfWord if (@fail "recursive clear-data") i32.const 1 return end
    global.get $data i32.const 0 call $setLen i32.const 1 return
  end
  local.get $n i32.eqz if i32.const 0 return end
  local.get $n i32.const 1 i32.sub call $slot i32.load local.set $b
  local.get $op i32.const 2 i32.eq if
    local.get $b call $kind i32.const 11 i32.eq
    local.get $b call $kind i32.const 60 i32.ge_u i32.or if i32.const 0 return end
    local.get $b call $kind i32.eqz local.get $b call $kind i32.const 8 i32.eq i32.or if
      call $pop call $child call $lower
    end
    i32.const 1 return
  end
  local.get $op i32.const 4 i32.eq local.get $b call $staticOnly i32.and if
    call $pop call $child call $size call $literal i32.const 1 return
  end
  local.get $op i32.const 5 i32.eq if
    call $pop local.tee $v i32.const 0 call $is if
      local.get $v call $child local.tee $v call $child call $quotedData
      i32.const 16 local.get $v call $tagNumber call $num call $literal
    end
    i32.const 1 return
  end
  local.get $op i32.const 23 i32.eq local.get $op i32.const 25 i32.eq i32.or if
    call $pop local.tee $v i32.const 11 call $is i32.eqz if i32.const 1 return end
    local.get $v call $len i32.eqz if (@fail "pop from empty vector") i32.const 1 return end
    local.get $v call $vclone local.tee $v call $push
    local.get $op i32.const 23 i32.eq if (result i32)
      local.get $v call $vshift
    else local.get $v call $vpop end
    call $quotedData i32.const 1 return
  end
  local.get $n i32.const 2 i32.lt_u if i32.const 0 return end
  local.get $n i32.const 2 i32.sub call $slot i32.load local.set $a
  local.get $op i32.const 74 i32.eq if
    ;; Unlike arithmetic, equality accepts different kinds. Compiler-only
    ;; vector and map descriptors still have a public Form collection kind.
    local.get $a call $kind local.get $b call $kind i32.ne
    local.get $a call $kind i32.const 60 i32.lt_u i32.and
    local.get $b call $kind i32.const 60 i32.lt_u i32.and if
      call $pop drop call $pop drop i32.const 0 call $bool call $literal i32.const 1 return
    end
    local.get $a call $staticOnly local.get $b call $staticOnly i32.and
    local.get $a call $kind i32.eqz i32.eqz i32.and if
      call $pop call $child call $pop call $child call $eq call $bool call $literal i32.const 1 return
    end
  end
  local.get $op i32.const 31 i32.sub i32.const 1 i32.le_u
  local.get $a call $kind i32.const 9 i32.sub i32.const 1 i32.le_u i32.and
  local.get $a call $staticOnly i32.and local.get $b call $kind call $numIsInt i32.and if
    local.get $b call $child if
      call $pop drop call $pop drop
      local.get $op local.get $a call $child local.get $b call $child call $readLiteral
      i32.const 1 return
    end
  end
  local.get $op i32.const 6 i32.eq if
    call $pop i32.const 16 call $is local.get $b call $child i32.eqz i32.eqz i32.and if
      local.get $b call $child call $bits call $pop call $quotedItem call $tag call $literal
    else (@fail "expected a literal tag") end
    i32.const 1 return
  end
  local.get $op i32.const 30 i32.eq local.get $n i32.const 3 i32.ge_u i32.and if
    local.get $n i32.const 3 i32.sub call $slot i32.load call $kind i32.const 11 i32.eq
    local.get $a call $kind call $numIsInt i32.and if
      call $pop drop call $pop call $child i32.eqz if (@fail "expected a literal index") i32.const 1 return end
      call $pop call $vclone local.get $a call $child local.get $b call $quotedItem call $set call $push
      i32.const 1 return
    end
  end
  local.get $a call $kind i32.const 11 i32.ne if i32.const 0 return end
  local.get $op i32.const 64 i32.eq local.get $b call $kind i32.const 11 i32.eq i32.and if
    call $pop drop
    local.get $b call $len i32.eqz if i32.const 1 return end
    call $pop call $vclone local.tee $v local.get $b call $vextend
    local.get $v call $push i32.const 1 return
  end
  local.get $op i32.const 22 i32.eq local.get $op i32.const 24 i32.eq i32.or if
    ;; Start the normal packed builder for [ ] f64 rpush.
    local.get $op i32.const 24 i32.eq local.get $a call $len i32.eqz i32.and
    local.get $b call $kind i32.const 48 i32.eq i32.and if i32.const 0 return end
    call $pop call $quotedItem local.set $b
    call $pop call $vclone local.tee $v call $push
    local.get $op i32.const 22 i32.eq if
      local.get $v local.get $b call $vunshift
    else local.get $v local.get $b call $vpush end
    i32.const 1 return
  end
  i32.const 0)

;; Build the same nested ifs as STORK's cond from the last pair back to
;; the first, so only the tests the program reaches execute at runtime.
(func $compileCond
  (local $cases i32) (local $tail i32) (local $n i32) (local $test i32) (local $branch i32)
  call $pop local.tee $cases i32.const 11 call $is i32.eqz if return end
  local.get $cases call $len local.tee $n i32.const 1 i32.and if
    local.get $cases local.get $n i32.const 1 i32.sub local.tee $n call $vget local.tee $tail
    i32.const 11 call $is i32.eqz if return end
  else call $vec local.set $tail end
  i64.const 6 i32.const 19 i64.const 39 call $num call $tag local.set $branch
  block $done loop $pair
    local.get $n i32.eqz br_if $done
    local.get $cases local.get $n i32.const 2 i32.sub local.tee $n call $vget local.tee $test
    i32.const 11 call $is i32.eqz if return end
    local.get $test call $vclone local.tee $test local.get $cases local.get $n i32.const 1 i32.add call $vget call $vpush
    local.get $test local.get $tail call $vpush
    local.get $test local.get $branch call $vpush
    local.get $test local.set $tail br $pair
  end end
  local.get $tail call $sequence)

(func $mapScope (param $items i32) (param $body i32)
  (local $scope i32)
  call $map local.tee $scope (@text "~map-items~") call $sym local.get $items call $mset
  local.get $scope (@text "~map-body~") call $sym local.get $body call $mset
  ;; Calling STORK's recursive helper cannot resolve to an outer binding.
  local.get $scope (@text "~map-step~") call $sym i64.const 6 local.get $body call $tag call $mset
  global.get $contexts local.get $scope call $venqueue)

(func $staticEach (param $word i32)
  (local $body i32) (local $items i32) (local $kv i32) (local $out i32) (local $i i32)
  call $pop local.tee $body i32.const 11 call $is i32.eqz if return end
  local.get $word global.get $eachKvWord i32.eq local.set $kv
  call $pop local.set $items
  local.get $kv i32.eqz local.get $items call $kind i32.const 60 i32.ge_u i32.and if
    local.get $items local.get $body local.get $word global.get $mapWord i32.eq call $vectorLoop return
  end
  local.get $items i32.const 11 local.get $kv i32.add call $is i32.eqz if return end
  local.get $word global.get $mapWord i32.eq if
    local.get $items local.get $body call $mapScope
    call $vec local.set $out
  end
  block $end loop $next
    global.get $status br_if $end
    local.get $i local.get $items call $len i32.ge_u br_if $end
    local.get $kv if
      local.get $items local.get $i call $mkey call $quotedData
      local.get $items local.get $i call $mval call $quotedData
    else
      local.get $items local.get $i call $vget call $quotedData
    end
    local.get $body call $sequence
    local.get $out if local.get $out call $pop call $quotedItem call $vpush end
    local.get $i i32.const 1 i32.add local.set $i br $next
  end end
  local.get $out if
    global.get $contexts call $vpop drop
    local.get $out call $push
  end)

(func $staticWord (param $word i32) (result i32)
  (local $body i32) (local $saved i32)
  local.get $word global.get $dipWord i32.eq if
    call $pop local.tee $body i32.const 11 call $is if
      call $pop local.tee $saved call $kind i32.const 62 i32.sub i32.const 1 i32.le_u if
        local.get $saved call $aliased if (@fail "cannot capture a shared output") i32.const 1 return end
      end
      local.get $body call $sequence local.get $saved call $push
    end
    i32.const 1 return
  end
  local.get $word global.get $condWord i32.eq if call $compileCond i32.const 1 return end
  local.get $word global.get $eachWord i32.eq local.get $word global.get $eachKvWord i32.eq i32.or
  local.get $word global.get $mapWord i32.eq i32.or if local.get $word call $staticEach i32.const 1 return end
  i32.const 0)

;; An input vector has a dynamic length but a known element kind. Carry
;; the user's stack unchanged across the back edge and keep the index
;; private. In particular, each does not replace an outer each-index's i.
(func $vectorLoop (param $items i32) (param $body i32) (param $map i32)
  (local $start i32) (local $index i32) (local $result i32) (local $value i32)
  local.get $items call $kind i32.const 62 i32.eq if
    local.get $items call $aliased if (@fail "cannot capture a shared output") return end
  end
  local.get $map if
    local.get $items call $quotedItem local.get $body call $mapScope
    call $vec call $builder local.set $result
  end
  call $fork local.tee $start call $vclone global.set $data
  i32.const 0 call $emitI32 i32.const 17 call $capture local.set $index
  i32.const 0x02 i32.const 0x40 call $indexed ;; block
  i32.const 0x03 i32.const 0x40 call $indexed ;; loop
  local.get $index call $loadLocal local.get $items call $loadLength
  i32.const 0x4f call $emit ;; i32.ge_u
  i32.const 0x0d i32.const 1 call $indexed ;; br_if done
  i32.const 31 local.get $items local.get $index call $readSequence
  local.get $body call $sequence
  local.get $map if
    global.get $contexts call $vpop drop
    call $pop local.tee $value i32.const 48 call $is i32.eqz if return end
    local.get $result call $loadLocal local.get $value call $loadLocal
    global.get $idxAppend call $invoke i32.const 0x1a call $emit
  end
  local.get $start i32.const 0 call $join
  local.get $index call $loadLocal i32.const 1 call $emitI32 i32.const 0x6a call $emit
  local.get $index call $saveLocal
  i32.const 0x0c i32.const 0 call $indexed ;; br loop
  i32.const 0x0b call $emit i32.const 0x0b call $emit
  local.get $start global.set $data
  local.get $result if local.get $result call $push end)
