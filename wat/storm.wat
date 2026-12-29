;; STORM state lives in one Wasm instance per worker.
;; Status codes are 0 running, 1 fault, 2 halt and 3 yielded.
(global $data (mut i32) (i32.const 0))
(global $stream (mut i32) (i32.const 0))
(global $contexts (mut i32) (i32.const 0))
(global $step (mut i64) (i64.const 0))
(global $primitive (mut i32) (i32.const 0))
(global $status (mut i32) (i32.const 0))
(global $faultMsg (mut i32) (i32.const 0))
(global $allowJS (mut i32) (i32.const 0))
(global $binding (mut i32) (i32.const 0))
(global $boundCount (mut i32) (i32.const 0))
(global $commands (mut i32) (i32.const 0))
(global $request (mut i32) (i32.const 0))

(func $fault (param $s i32)
  global.get $status i32.const 1 i32.ne if
    local.get $s global.set $faultMsg
    i32.const 1 global.set $status
  end)
;; Unlike a general deque, the data stack starts at slot zero. Even
;; become creates a contiguous copy, and neither end ever rotates.
(func $slot (param $index i32) (result i32)
  global.get $data call $ptr local.get $index i32.const 2 i32.shl i32.add)
(func $push (param $x i32)
  (local $n i32)
  global.get $status i32.const 1 i32.ne if
    global.get $data call $len local.tee $n global.get $data call $cap i32.eq
    if global.get $data call $vgrow end
    local.get $n call $slot local.get $x i32.store
    global.get $data local.get $n i32.const 1 i32.add call $setLen
  end)
;; Pick and arithmetic always leave room for their result by popping at
;; least one operand. A fault consumes the operands and pushes nothing.
(func $pushResult (param $x i32)
  (local $n i32)
  global.get $status i32.eqz if
    global.get $data call $len local.tee $n call $slot local.get $x i32.store
    global.get $data local.get $n i32.const 1 i32.add call $setLen
  end)
(func $pop (result i32)
  (local $n i32)
  global.get $data call $len local.tee $n i32.eqz if
    (@fail "stack underflow") call $undef return
  end
  global.get $data local.get $n i32.const 1 i32.sub local.tee $n call $setLen
  local.get $n call $slot i32.load)
(func $peek (param $n i32) (result i32)
  (local $size i32)
  local.get $n global.get $data call $len local.tee $size i32.ge_u if
    (@fail "invalid stack index") call $undef return
  end
  local.get $size i32.const 1 i32.sub local.get $n i32.sub call $slot i32.load)
(func $need (param $n i32) (result i32)
  local.get $n global.get $data call $len i32.gt_u if
    (@fail "stack underflow") i32.const 0 return
  end
  i32.const 1)
(func $is (param $v i32) (param $kind i32) (result i32)
  local.get $v call $kind local.get $kind i32.ne if
    (@fail "kind mismatch") i32.const 0 return
  end
  i32.const 1)
(func $opcode (param $op i32) (result i32)
  i64.const 6 i32.const 19 local.get $op i64.extend_i32_u call $num call $tag)
;; Share the three immutable opcodes used for map continuations.
(global $literalOp (mut i32) (i32.const 0))
(global $lpushOp (mut i32) (i32.const 0))
(global $mapOp (mut i32) (i32.const 0))
(func $prepend (param $code i32)
  (local $i i32) (local $head i32) (local $cap i32) (local $stream i32)
  local.get $code call $len local.tee $i i32.eqz if return end
  global.get $stream local.set $stream
  ;; Most quotations and their destination slots are contiguous. Their
  ;; elements are already shared, so copy the references in one operation.
  block $slow
    local.get $code i32.load offset=20 br_if $slow
    local.get $stream call $cap local.tee $cap local.get $stream call $len i32.sub
    local.get $i i32.lt_u br_if $slow
    local.get $stream i32.load offset=20 local.get $i i32.sub
    local.get $cap i32.const 1 i32.sub i32.and local.tee $head
    local.get $i i32.add local.get $cap i32.gt_u br_if $slow
    local.get $stream local.get $head i32.store offset=20
    local.get $stream local.get $stream call $len local.get $i i32.add call $setLen
    local.get $stream i32.const 0 call $vaddr local.get $code call $ptr
    ;; Two-form words such as nip fit in one load and store.
    local.get $i i32.const 2 i32.eq if (param i32 i32)
      i64.load align=4 i64.store align=4
    else
      local.get $i i32.const 2 i32.shl memory.copy
    end
    return
  end
  loop $more
    local.get $stream local.get $code
    local.get $i i32.const 1 i32.sub local.tee $i call $vget call $vunshift
    local.get $i br_if $more
  end)

;; Epochs at 512..639 correspond to the 32 key bits in map headers.
;; Updating a single scope need not invalidate unrelated symbol caches.
;; The cache token's low five bits identify its epoch slot, and only the
;; upper bits change when a binding is shadowed. GC clears all cache tokens.
(func $epochAddr (param $token i32) (result i32)
  local.get $token i32.const 31 i32.and i32.const 2 i32.shl i32.const 512 i32.add)
(func $bump (param $mask i32)
  (local $p i32) (local $next i32) (local $slot i32)
  block $end loop $more
    local.get $mask i32.eqz br_if $end
    local.get $mask i32.ctz local.tee $slot call $epochAddr local.tee $p
    i32.load i32.const 32 i32.add local.set $next
    ;; Before recycling a token discard every weak reference on the next step.
    local.get $next i32.const 32 i32.lt_u if
      i32.const 0 global.set $limit
      local.get $next i32.const 32 i32.add local.set $next
    end
    ;; Include the slot even on the first invalidation of zero-filled memory.
    local.get $p local.get $next local.get $slot i32.or i32.store
    local.get $mask local.get $mask i32.const 1 i32.sub i32.and local.set $mask
    br $more
  end end)
(func $changed (param $ctx i32)
  local.get $ctx call $kind i32.const 12 i32.eq if local.get $ctx i32.load offset=20 call $bump end)
(func $invalidate
  i32.const -1 call $bump)

;; Form pointers are 8-byte aligned. In the cache only, use bit 0 to mark
;; a quotation pointer and bit 1 to mark an opcode shifted left by two.
;; eval, if and when must stay in $eval to expand the selected Form.
(func $cacheEntry (param $x i32) (result i32)
  (local $v i32)
  local.get $x call $kind i32.eqz if
    local.get $x call $tagNumber i64.const 6 i64.eq if
      local.get $x call $child local.tee $v call $kind i32.const 11 i32.eq if
        local.get $v i32.const 1 i32.or return
      end
      local.get $v call $kind i32.const 19 i32.eq if
        local.get $v i32.load offset=8 local.tee $v i32.const 2 i32.ne
        local.get $v i32.const 39 i32.sub i32.const 1 i32.gt_u i32.and if
          local.get $v i32.const 2 i32.shl i32.const 2 i32.or return
        end
      end
    end
  end
  local.get $x)
(func $lookup (param $symbol i32) (result i32)
  (local $i i32) (local $ctx i32) (local $x i32) (local $h i32)
  local.get $symbol call $hash local.set $h
  block $end loop $more
    local.get $i global.get $contexts call $len i32.ge_u br_if $end
    ;; A miss in the map's key summary rules out this scope. AND with
    ;; the kind check (0 or 1) selects just the low bit after shifting.
    global.get $contexts local.get $i call $vget local.tee $ctx call $kind i32.const 12 i32.eq
    local.get $ctx i32.load offset=20 local.get $h i32.shr_u i32.and if
      local.get $ctx local.get $symbol local.get $h call $mfind local.tee $x if
        local.get $symbol local.get $h call $epochAddr i32.load i32.store offset=12
        local.get $symbol local.get $x call $cacheEntry i32.store offset=20
        local.get $x return
      end
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  (@text "undefined symbol ") local.tee $x local.get $symbol call $append
  local.get $x call $fault i32.const 0)
(func $become (param $cont i32)
  (local $a i32) (local $b i32) (local $c i32)
  local.get $cont i32.const 11 call $is i32.eqz if return end
  local.get $cont call $len i32.const 3 i32.lt_u if (@fail "become needs 3 stacks") return end
  local.get $cont i32.const 0 call $vget local.tee $a i32.const 11 call $is
  local.get $cont i32.const 1 call $vget local.tee $b i32.const 11 call $is i32.and
  local.get $cont i32.const 2 call $vget local.tee $c i32.const 11 call $is i32.and
  if
    local.get $a call $vclone global.set $data
    local.get $b call $vclone global.set $contexts
    local.get $c call $vclone global.set $stream
    call $invalidate
  end)
(func $size (param $v i32) (result i32)
  (local $k i32)
  local.get $v call $kind local.tee $k i32.const 11 i32.sub i32.const 1 i32.le_u if
    local.get $v call $consumed
  end
  local.get $k i32.const 8 i32.sub i32.const 4 i32.le_u
  if i32.const 33 local.get $v call $len i64.extend_i32_u call $num return end
  local.get $k i32.const 16 i32.lt_u if (@fail "kind has no size") call $undef return end
  i32.const 19 i64.const 8 local.get $k i32.const 3 i32.and i64.extend_i32_u i64.shr_u call $num)

;; Key/value iteration expands into ordinary quotation executions. Symbols
;; and tagged forms need a preceding literal so they arrive as data.
(func $quote (param $value i32)
  (local $k i32)
  global.get $stream local.get $value call $vunshift
  local.get $value call $kind local.tee $k i32.eqz local.get $k i32.const 8 i32.eq i32.or
  if global.get $stream global.get $literalOp call $vunshift end)
(func $eachKV (param $entries i32) (param $body i32)
  (local $i i32) (local $action i32)
  i64.const 6 local.get $body call $tag local.set $action
  local.get $entries call $len local.set $i
  block $end loop $again
    local.get $i i32.eqz br_if $end
    local.get $i i32.const 1 i32.sub local.set $i
    global.get $stream local.get $action call $vunshift
    local.get $entries local.get $i call $mval call $quote
    local.get $entries local.get $i call $mkey call $quote
    br $again
  end end)
;; Map executes one ordinary quotation at a time. Leave its continuation
;; and earlier results on the stream so yielding, GC and become need no
;; special state. On return, lpush collects results in the original order.
;; %41 consumes input, body, index and (after index 0) the previous result
;; immediately below them. The next call sees only its argument on top.
(func $mapStep
  (local $input i32) (local $body i32) (local $i i32)
  i32.const 3 call $need i32.eqz if return end
  call $pop local.tee $i i32.const 33 call $is i32.eqz if return end
  local.get $i i32.load offset=8 local.set $i
  i32.const 1 call $peek local.tee $input call $kind i32.const 11 i32.ne
  i32.const 0 call $peek local.tee $body call $kind i32.const 11 i32.ne i32.or
  if (@fail "map needs a vector and a quotation") return end
  local.get $i local.get $input call $len i32.gt_u if (@fail "invalid map index") return end
  call $pop drop call $pop drop
  local.get $i if
    i32.const 1 call $need i32.eqz if return end
    global.get $stream global.get $lpushOp call $vunshift
    call $pop call $quote
  end
  local.get $i local.get $input call $len i32.eq if call $vec call $push return end
  global.get $stream global.get $mapOp call $vunshift
  global.get $stream i32.const 33 local.get $i i32.const 1 i32.add i64.extend_i32_u call $num call $vunshift
  global.get $stream local.get $body call $vunshift
  global.get $stream local.get $input call $vunshift
  local.get $input local.get $i call $vget call $push
  local.get $body call $prepend)
(func $frequencies (param $v i32)
  (local $m i32) (local $i i32) (local $n i32) (local $slot i32) (local $count i32)
  call $map local.set $m
  ;; Reserve once for the possible distinct keys, capping the initial
  ;; allocation at two Wasm pages when many elements could be duplicates.
  local.get $v call $len local.tee $n i32.const 4 i32.gt_u if
    local.get $m local.get $n i32.const 8192 local.get $n i32.const 8192 i32.lt_u select
    call $mgrow
  end
  block $end loop $again
    local.get $i local.get $n i32.ge_u br_if $end
    local.get $m local.get $v local.get $i call $vget call $mslot local.tee $slot i32.load local.tee $count
    if
      local.get $count local.get $count call $bits i64.const 1 i64.add i64.store offset=8
    else
      local.get $slot i32.const 16 i64.const 1 call $num i32.store
    end
    local.get $i i32.const 1 i32.add local.set $i br $again
  end end
  local.get $m call $push)

(func $sequenceOp (param $op i32)
  (local $v i32) (local $x i32)
  local.get $op i32.const 1 i32.and i32.eqz if
    i32.const 2 call $need i32.eqz if return end
    call $pop local.set $x
  end
  call $pop local.tee $v i32.const 11 call $is i32.eqz if return end
  local.get $x i32.eqz local.get $v call $len i32.eqz i32.and
  if (@fail "pop from empty vector") return end
  local.get $v call $edit local.tee $v call $push
  local.get $op i32.const 22 i32.eq if local.get $v local.get $x call $vunshift return end
  local.get $op i32.const 24 i32.eq if local.get $v local.get $x call $vpush return end
  local.get $op i32.const 23 i32.eq
  if local.get $v call $vshift call $push else local.get $v call $vpop call $push end)
(func $set (param $c i32) (param $key i32) (param $value i32)
  (local $i i32)
  local.get $c call $kind i32.const 12 i32.eq if
    local.get $c call $edit local.tee $c local.get $key local.get $value call $mset
  else
    local.get $c i32.const 11 call $is i32.eqz if return end
    local.get $key call $integer local.tee $i local.get $c call $len i32.ge_u
    if (@fail "invalid set index") return end
    local.get $c call $edit local.tee $c local.get $i call $vaddr
    local.get $value call $share i32.store
  end
  local.get $c call $push)
(func $access (param $c i32) (param $key i32) (param $op i32)
  (local $kind i32) (local $i i32) (local $x i32)
  local.get $c call $kind local.tee $kind i32.const 11 i32.sub i32.const 1 i32.le_u if
    local.get $c call $consumed
  end
  local.get $kind i32.const 12 i32.eq if
    local.get $c local.get $key call $mget local.set $x
    local.get $op i32.const 32 i32.eq if
      local.get $x i32.const 0 i32.ne call $bool call $push return
    end
    local.get $x i32.eqz if
      (@text "missing key ") local.get $key call $print call $concat call $fault return
    end
    local.get $x call $push return
  end
  local.get $kind i32.const 9 i32.sub i32.const 2 i32.gt_u
  if (@fail "expected Map, Vec, Str or Bin") return end
  local.get $key call $integer local.tee $i local.get $c call $len i32.lt_u local.set $x
  local.get $op i32.const 32 i32.eq if local.get $x call $bool call $push return end
  local.get $x i32.eqz if (@fail "invalid get index") return end
  local.get $kind i32.const 11 i32.eq if
    local.get $c local.get $i call $vget call $push
  else
    i32.const 19 local.get $c call $ptr local.get $i i32.add i64.load8_u call $num call $push
  end)

;; Fixed kernel operations use exactly the numbers in stork.stor.
(func $dispatch (param $op i32)
  (local $a i32) (local $b i32)
  ;; Fixed-depth picks can duplicate a reference without an index Form.
  local.get $op i32.const 36 i32.sub local.tee $a i32.const 2 i32.le_u if
    local.get $a call $peek call $duplicate call $push return
  end
  local.get $op i32.const 51 i32.eq if
    i32.const 2 call $need i32.eqz if return end
    global.get $data call $len i32.const 2 i32.sub call $slot local.tee $a
    local.get $a i64.load align=4 i64.const 32 i64.rotl i64.store align=4 return
  end
  local.get $op i32.const 50 i32.eq if
    i32.const 3 call $need i32.eqz if return end
    global.get $data call $len i32.const 3 i32.sub call $slot local.tee $a i32.load local.set $b
    local.get $a local.get $a i64.load offset=4 align=4 i64.store align=4
    local.get $a local.get $b i32.store offset=8 return
  end
  local.get $op i32.const 49 i32.eq if
    call $pop call $integer call $peek call $duplicate call $pushResult return
  end
  local.get $op i32.const 48 i32.eq if
    i32.const 1 call $need if global.get $data global.get $data call $len i32.const 1 i32.sub call $setLen end
    return
  end
  local.get $op i32.const 31 i32.sub i32.const 1 i32.le_u if
    i32.const 2 call $need if call $pop local.set $b call $pop local.get $b local.get $op call $access end return
  end
  local.get $op i32.const 64 i32.sub i32.const 32 i32.le_u if
    local.get $op call $numeric return
  end
  local.get $op call $dispatchOther)

;; Keep the less frequent operations out of the hot dispatch function.
(func $dispatchOther (param $op i32)
  (local $a i32) (local $b i32) (local $c i32) (local $n i32)
  ;; Unsigned subtraction also excludes all the kernel opcodes below 128.
  local.get $op i32.const 128 i32.sub local.tee $n global.get $boundCount i32.lt_u if
    global.get $binding i32.const 1 i32.eq if
      global.get $data call $len i32.eqz if (@fail "fetch needs a request") return end
      call $pop call $sap global.set $request
      i32.const 3 global.set $status return
    end
    global.get $binding i32.const 2 i32.eq if local.get $op call $canvas return end
    global.get $commands i32.eqz if local.get $n call $host return end
    ;; Preserve aliases of the argument vector when prefixing its command index.
    call $pop local.tee $a i32.const 11 call $is if
      local.get $a call $edit local.tee $a
      i32.const 19 local.get $n i64.extend_i32_u call $num call $vunshift
      global.get $commands local.get $a call $venqueue
    end
    return
  end
  local.get $op i32.eqz if i32.const 2 global.set $status return end
  local.get $op i32.const 1 i32.eq if return end
  ;; %2, %39 and %40 are handled directly by $eval.
  local.get $op i32.const 3 i32.eq if
    i32.const 19 call $pop call $kind i64.extend_i32_u call $num call $push return
  end
  local.get $op i32.const 4 i32.eq if call $pop call $size call $push return end
  local.get $op i32.const 5 i32.eq if
    call $pop local.tee $a i32.const 0 call $is if local.get $a call $child call $push end return
  end
  local.get $op i32.const 6 i32.eq if
    i32.const 2 call $need i32.eqz if return end
    call $pop local.tee $a i32.const 16 call $is if local.get $a call $bits call $pop call $tag call $push end return
  end
  local.get $op i32.const 7 i32.eq if
    call $pop local.tee $a i32.const 9 call $is if local.get $a call $fault end return
  end
  local.get $op i32.const 8 i32.eq if
    i32.const 1 call $need if
      global.get $contexts call $pop local.tee $a call $vunshift
      local.get $a call $changed
    end return
  end
  local.get $op i32.const 9 i32.eq if
    global.get $contexts call $vshift local.tee $a i32.eqz
    if (@fail "no context to leave") else local.get $a call $changed end return
  end
  local.get $op i32.const 10 i32.eq if global.get $stream i32.const 0 call $setLen return end
  local.get $op i32.const 11 i32.eq if global.get $data i32.const 0 call $setLen return end
  local.get $op i32.const 12 i32.eq if call $pop call $become return end
  local.get $op i32.const 13 i32.eq if
    i32.const 0 call $peek call $kind i32.const 9 i32.ne if (@fail "js needs source text") return end
    global.get $allowJS i32.eqz if (@fail "JavaScript disabled") return end
    call $pop local.tee $a call $ptr local.get $a call $len call $postScript return
  end
  local.get $op i32.const 16 i32.sub i32.const 1 i32.le_u if
    (@fail "recv/send unsupported") return
  end
  local.get $op i32.const 19 i32.eq if
    global.get $stream call $vshift local.tee $a i32.eqz
    if (@fail "missing literal") else local.get $a call $push end return
  end
  local.get $op i32.const 20 i32.eq if
    global.get $stream call $pop call $integer call $vget local.tee $a i32.eqz
    if (@fail "invalid read index") else local.get $a call $push end return
  end
  local.get $op i32.const 21 i32.eq if
    global.get $stream call $len i32.eqz if (@fail "discard on empty stream") return end
    call $pop call $integer local.tee $n global.get $stream call $len i32.gt_u
    if (@fail "invalid discard count") return end
    block $end loop $more
      local.get $n i32.eqz br_if $end
      global.get $stream call $vshift drop
      local.get $n i32.const 1 i32.sub local.set $n br $more
    end end return
  end
  local.get $op i32.const 22 i32.sub i32.const 3 i32.le_u if local.get $op call $sequenceOp return end
  local.get $op i32.const 26 i32.eq if
    i32.const 2 call $need i32.eqz if return end
    i32.const 1 call $peek call $kind i32.const 12 i32.ne
    i32.const 0 call $peek call $kind i32.const 11 i32.ne i32.or
    if (@fail "each-kv needs map and quotation") return end
    call $pop local.set $b call $pop local.get $b call $eachKV return
  end
  local.get $op i32.const 27 i32.eq if
    i32.const 0 call $peek call $kind i32.const 11 i32.ne
    if (@fail "frequencies needs a vector") return end
    call $pop call $frequencies return
  end
  local.get $op i32.const 28 i32.eq if
    i32.const 2 call $need i32.eqz if return end
    i32.const 1 call $peek call $kind i32.const 12 i32.ne
    if (@fail "dissoc needs map and key") return end
    call $pop local.set $b
    call $map local.tee $c call $pop local.get $b call $mextend local.get $c call $push return
  end
  local.get $op i32.const 30 i32.eq if
    i32.const 3 call $need if
      call $pop local.set $c call $pop local.set $b call $pop local.get $b local.get $c call $set
    end return
  end
  local.get $op i32.const 33 i32.eq if global.get $data call $vclone call $push return end
  local.get $op i32.const 34 i32.eq if global.get $stream call $vclone call $push return end
  local.get $op i32.const 35 i32.eq if global.get $contexts call $vclone call $push return end
  local.get $op i32.const 41 i32.eq if call $mapStep return end
  local.get $op i32.const 52 i32.eq if call $pop call $print call $push return end
  local.get $op i32.const 53 i32.eq if
    call $pop local.tee $a i32.const 9 call $is if
      local.get $a call $ptr local.get $a call $len call $parse local.set $b
      global.get $status i32.const 1 i32.ne if global.get $data local.get $b call $vextend end
    end return
  end
  local.get $op i32.const 57 i32.eq if
    call $pop local.tee $a i32.const 9 call $is if
      local.get $a call $ptr local.get $a call $len call $json call $push
    end return
  end
  local.get $op i32.const 58 i32.eq if call $pop call $sap call $push return end
  (@ref "invalid op %") (@ref "unbound op %") local.get $op i32.const 96 i32.le_u select
  call $textLiteral local.tee $a local.get $op call $ioInt
  local.get $a call $fault)

;; Match the Stork condition's >u8 conversion and two-element indexing.
;; A false when skips evaluation. A true branch can be any Form, just as
;; for eval, so both dispatch through the normal interpreter below.
(func $branch (param $op i32) (result i32)
  (local $yes i32) (local $no i32) (local $test i32)
  local.get $op i32.const 39 i32.eq if
    i32.const 3 call $need i32.eqz if i32.const 0 return end
    call $pop local.set $no
  else
    i32.const 2 call $need i32.eqz if i32.const 0 return end
  end
  call $pop local.set $yes
  call $pop local.tee $test call $kind i32.const 3 i32.ne if
    i32.const 19 local.get $test call $numCast local.set $test
    global.get $status if i32.const 0 return end
  end
  local.get $test i32.load offset=8 local.tee $test i32.const 1 i32.gt_u
  if (@fail "invalid get index") i32.const 0 return end
  local.get $yes local.get $no local.get $test select)

(func $tick
  global.get $step i64.const 1 i64.add global.set $step)
(func $eval (param $v i32) (param $stop i64)
  (local $tagged i32) (local $k i32)
  loop $again
    call $tick
    local.get $v call $kind local.tee $k i32.const 8 i32.eq if
      ;; At the step boundary, bypass the cache to expose the original
      ;; tagged Form in the stream. Otherwise dispatch a hit directly.
      local.get $v i32.load offset=12 local.tee $k local.get $k call $epochAddr i32.load i32.eq
      global.get $step local.get $stop i64.lt_u i32.and if
        local.get $v i32.load offset=20 local.tee $v i32.const 2 i32.and if
          call $tick
          local.get $v i32.const 2 i32.shr_u global.set $primitive
          global.get $primitive call $dispatch return
        end
        local.get $v i32.const 1 i32.and if
          call $tick
          local.get $v i32.const -2 i32.and call $prepend return
        end
      else local.get $v call $lookup local.tee $v i32.eqz if return end end
      ;; Leave the result of a lookup visible when single-stepping.
      global.get $step local.get $stop i64.ge_u if
        global.get $stream local.get $v call $vunshift return
      end
      ;; Only aliases need another lookup. Count the resolved step here
      ;; and fall through directly to evaluation of the cached Form.
      local.get $v call $kind local.tee $k i32.const 8 i32.eq br_if $again
      call $tick
    end
    local.get $k i32.eqz if
      local.get $v call $tagNumber i64.const 6 i64.eq if
        local.get $v call $child local.tee $tagged call $kind local.set $k
        local.get $k i32.const 11 i32.eq if local.get $tagged call $prepend return end
        local.get $k i32.const 19 i32.eq if
          local.get $tagged call $bits i32.wrap_i64 global.set $primitive
          block $evaluate
            global.get $primitive i32.const 2 i32.eq if
              i32.const 1 call $need i32.eqz if return end
              call $pop local.set $v br $evaluate
            end
            global.get $primitive i32.const 39 i32.sub i32.const 1 i32.le_u if
              global.get $primitive call $branch local.tee $v i32.eqz if return end
              br $evaluate
            end
            global.get $primitive call $dispatch return
          end
          ;; Explicit eval of an untagged vector counts its expansion too.
          local.get $v call $kind i32.const 11 i32.eq
          if call $tick local.get $v call $prepend return end
          i64.const 0 local.set $stop br $again
        end
      end
    end
    local.get $v call $push
  end)

(func $advance (param $slot i32) (param $steps i32)
  (local $stop i64)
  local.get $slot if return end
  global.get $status i32.const 1 i32.eq if return end
  i32.const 0 global.set $status
  global.get $step local.get $steps i64.extend_i32_u i64.add local.set $stop
  local.get $steps i32.const 0 i32.lt_s if i64.const -1 local.set $stop end
  block $end loop $more
    global.get $stream call $len i32.eqz br_if $end
    global.get $step local.get $stop i64.ge_u if return end
    call $checkHeap
    global.get $stream call $takeFirst local.get $stop call $eval
    ;; A fault, explicit halt or yield ends this batch, even with steps left.
    global.get $status if return end
    br $more
  end end
  i32.const 2 global.set $status)

;; Host ABI. Inputs are UTF-8 byte ranges and outputs are string Forms.
;; This single-slot instance owns all state, including optional bindings.
(func (export "init")
  i32.const 65536 global.set $heap
  i32.const 4259840 global.set $limit
  i32.const 0 global.set $status
  i32.const 0 global.set $faultMsg
  i32.const 0 global.set $primitive
  i64.const 0 global.set $step
  i32.const 0 global.set $allowJS
  i32.const 0 global.set $commands
  i32.const 0 global.set $binding
  i32.const 0 global.set $boundCount
  i32.const 19 call $opcode global.set $literalOp
  i32.const 22 call $opcode global.set $lpushOp
  i32.const 41 call $opcode global.set $mapOp
  call $vec global.set $data
  call $vec global.set $stream
  call $vec global.set $contexts
  call $invalidate call $resetIO)
(func (export "status") (result i32) global.get $status)
(func (export "deFault") (param $slot i32)
  local.get $slot i32.eqz if i32.const 0 global.set $status i32.const 0 global.set $faultMsg end)
(func (export "enableJavaScript") (param $enabled i32)
  local.get $enabled global.set $allowJS)
;; Each VM binds one of fetch (1), canvas (2), commands (3) or functions (4).
;; The host supplies a STOR map of validated names to consecutive opcodes
;; starting at %128. Binding must preserve a pending fault just like recv.
(func (export "bind") (param $kind i32) (param $p i32) (param $n i32) (result i32)
  (local $ctx i32) (local $previous i32)
  global.get $binding if i32.const 0 return end
  global.get $status local.set $previous
  i32.const 0 global.set $status
  local.get $p local.get $n call $parse i32.const 0 call $vget local.set $ctx
  global.get $status i32.const 1 i32.eq if i32.const 0 return end
  local.get $previous global.set $status
  local.get $kind global.set $binding
  local.get $ctx call $len global.set $boundCount
  local.get $kind i32.const 2 i32.eq if call $setupCanvas end
  local.get $kind i32.const 3 i32.eq if call $vec global.set $commands end
  global.get $contexts local.get $ctx call $vunshift call $invalidate
  i32.const 1)
;; The host sets one arity byte per binding at 256..383. Pop into a
;; reusable array of up to 255 F64s at 4096 in argument order, so even
;; a many-argument function crosses the Wasm/JS boundary just once.
;; invoke returns 0 for no result, 1/2 for false/true, 3 for F64 in slot 0.
(func $host (param $index i32)
  (local $n i32) (local $v i32)
  local.get $index i32.load8_u offset=256 local.set $n
  block $done loop $next
    local.get $n i32.eqz br_if $done
    call $pop local.tee $v i32.const 48 call $is i32.eqz if return end
    local.get $n i32.const 1 i32.sub local.tee $n i32.const 3 i32.shl
    local.get $v f64.load offset=8 f64.store offset=4096
    br $next
  end end
  local.get $index call $invoke local.tee $v i32.const 3 i32.eq if
    i32.const 48 i32.const 4096 i64.load call $num call $push return
  end
  local.get $v if local.get $v i32.const 1 i32.sub call $bool call $push end)
(func (export "fail") (param $p i32) (param $n i32)
  local.get $p local.get $n call $str call $fault)
(func (export "takeCommands") (result i32)
  global.get $commands i32.eqz if i32.const 0 return end
  call $checkHeap
  global.get $commands call $sap
  global.get $commands i32.const 0 call $setLen)
(func (export "advance") (param $slot i32) (param $steps i32) (result i32)
  ;; A request is copied by the host immediately on yield, before the next GC.
  i32.const 0 global.set $request
  local.get $slot local.get $steps call $advance
  global.get $request)
(func $recv (export "recv") (param $slot i32) (param $mode i32) (param $p i32) (param $n i32)
  (local $forms i32) (local $previous i32)
  local.get $slot if return end
  local.get $mode i32.const 1 i32.gt_u if (@fail "unknown input type") return end
  ;; A program may queue more input while paused on an earlier fault.
  global.get $status local.set $previous
  i32.const 0 global.set $status
  local.get $p local.get $n call $parse local.set $forms
  global.get $status i32.const 1 i32.eq if return end
  global.get $storElided if (@fail "elided source") return end
  local.get $previous global.set $status
  local.get $mode if local.get $forms call $prepend
  else global.get $stream local.get $forms call $vextend end)
;; Queue a single literal. JSON cannot introduce symbols, tags or opcodes.
;; As with recv, a successful read leaves any earlier fault in place.
(func $recvJSON (export "recvJSON") (param $slot i32) (param $p i32) (param $n i32)
  (local $input i32) (local $previous i32)
  local.get $slot if return end
  global.get $status local.set $previous
  i32.const 0 global.set $status
  local.get $p local.get $n call $json local.set $input
  global.get $status i32.const 1 i32.eq if return end
  local.get $previous global.set $status
  global.get $stream local.get $input call $venqueue)
(func (export "displayVM") (param $slot i32) (result i32)
  local.get $slot if i32.const 0 return end
  call $checkHeap call $snapshot)
(func (export "result") (param $slot i32) (result i32)
  local.get $slot if i32.const 0 return end
  call $checkHeap global.get $data call $result)
;; A synchronous call starts with fresh data and keeps the loaded scopes.
;; Parse the literal and the program separately, even when either is empty.
(func (export "runJSON") (param $p i32) (param $n i32) (param $code i32) (param $len i32)
    (param $steps i32) (param $drain i32) (result i32)
  global.get $data i32.const 0 call $setLen
  i32.const 0 local.get $p local.get $n call $recvJSON
  global.get $status i32.const 1 i32.ne if
    i32.const 0 i32.const 0 local.get $code local.get $len call $recv
    i32.const 0 local.get $steps call $advance
    ;; A synchronous call owns its stream. A halt returns from the call.
    global.get $status i32.const 2 i32.eq if global.get $stream i32.const 0 call $setLen end
  end
  call $checkHeap
  local.get $drain if
    global.get $commands i32.eqz if i32.const 0 return end
    global.get $commands call $result
    global.get $commands i32.const 0 call $setLen return
  end
  global.get $data call $result)
(func (export "canvasInput") (param $p i32) (param $n i32)
  (local $input i32)
  global.get $binding i32.const 2 i32.ne if (@fail "canvas disabled") return end
  local.get $p local.get $n call $json local.set $input
  global.get $status i32.const 1 i32.ne if local.get $input call $event end)
(func (export "stepFrame") (param $count i32) (result i32)
  local.get $count i32.const 0 i32.le_s if i32.const 0 return end
  global.get $binding i32.const 2 i32.ne if (@fail "canvas disabled") i32.const 0 return end
  i32.const 0 local.get $count call $advance
  global.get $status i32.eqz if i32.const 0 return end
  call $packet)
