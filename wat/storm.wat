;; STORM state lives in one Wasm instance per worker.
;; Status codes are 0 running, 1 fault, 2 halt and 3 yielded.
(global $data (mut i32) (i32.const 0))
(global $stream (mut i32) (i32.const 0))
(global $contexts (mut i32) (i32.const 0))
(global $step (mut i64) (i64.const 0))
(global $primitive (mut i32) (i32.const 0))
(global $status (mut i32) (i32.const 0))
(global $faultMsg (mut i32) (i32.const 0))
(global $boundCount (mut i32) (i32.const 0))
(global $commands (mut i32) (i32.const 0))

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
;; Arithmetic operations leave room for their result by popping at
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
;; Pick copies one reference. Roll moves it, keeping the others in order.
(func $stackOp (param $op i32) (param $n i32)
  (local $size i32) (local $p i32) (local $x i32)
  local.get $n global.get $data call $len local.tee $size i32.ge_u if
    (@fail "invalid stack index") return
  end
  local.get $size i32.const 1 i32.sub local.get $n i32.sub call $slot local.set $p
  local.get $op i32.const 49 i32.eq if
    local.get $p i32.load call $duplicate call $push return
  end
  local.get $n i32.const 1 i32.eq if
    local.get $p local.get $p i64.load align=4 i64.const 32 i64.rotl i64.store align=4 return
  end
  local.get $p i32.load local.set $x
  local.get $p local.get $p i32.const 4 i32.add local.get $n i32.const 2 i32.shl memory.copy
  local.get $size i32.const 1 i32.sub call $slot local.get $x i32.store)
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

;; Invalidate only the names in a small scope. A large scope or a
;; replacement context stack can invalidate all bindings in constant time.
(global $epoch (mut i32) (i32.const 1))
(func $invalidate
  global.get $epoch i32.const 1 i32.add global.set $epoch
  global.get $epoch i32.eqz if
    ;; Clear weak references before the next instruction can reuse epoch 1.
    i32.const 0 global.set $limit
    i32.const 1 global.set $epoch
  end)

;; Context maps are shared, so leave can visit the same keys in reverse.
;; Save only the packed dispatch entries they displace. After GC or become
;; the empty stack returns zero and the next use searches the actual maps.
(global $shadow (mut i32) (i32.const 0))
(func $changed (param $ctx i32) (param $enter i32)
  (local $i i32) (local $n i32) (local $key i32) (local $code i32)
  local.get $ctx call $kind i32.const 12 i32.ne if return end
  local.get $ctx i32.load offset=20 i32.eqz if return end
  local.get $ctx call $len local.tee $n i32.const 32 i32.gt_u if call $invalidate return end
  block $end loop $more
    local.get $n i32.eqz br_if $end
    local.get $n i32.const 1 i32.sub local.set $n
    local.get $ctx local.get $i local.get $n local.get $enter select call $mkey
    local.tee $key call $kind i32.const 8 i32.eq if
      local.get $enter if
        global.get $shadow local.get $key i32.load offset=20 i32.const 0
        local.get $key i32.load offset=12 global.get $epoch i32.eq select call $venqueue
        local.get $ctx local.get $i call $mval call $cacheEntry local.set $code
      else
        global.get $shadow call $vpop local.set $code
      end
      local.get $key global.get $epoch i32.const 0 local.get $code select i32.store offset=12
      local.get $key local.get $code i32.store offset=20
    end
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end)

;; Aligned pointers leave the low two bits free for a cache entry type.
;; 00 = Form, 01 = quotation, 10 = opcode, 11 = literal depth and opcode.
;; A fused pair uses bits 2..9 for its opcode, 10..17 for its depth.
;; eval and if must stay in $eval to expand the selected Form.
(func $cacheEntry (param $x i32) (result i32)
  (local $v i32) (local $depth i32) (local $op i32)
  local.get $x call $kind i32.eqz if
    local.get $x call $tagNumber i64.const 6 i64.eq if
      local.get $x call $child local.tee $v call $kind i32.const 11 i32.eq if
        ;; Only a literal opcode is safe here. A symbol can be rebound.
        block $quote
          local.get $v call $len i32.const 2 i32.ne br_if $quote
          local.get $v i32.const 0 call $vget local.tee $depth call $kind i32.const 19 i32.ne br_if $quote
          local.get $v i32.const 1 call $vget local.tee $op call $kind br_if $quote
          local.get $op call $tagNumber i64.const 6 i64.ne br_if $quote
          local.get $op call $child local.tee $op call $kind i32.const 19 i32.ne br_if $quote
          local.get $op i32.load offset=8 local.tee $op i32.const 49 i32.ne
          local.get $op i32.const 47 i32.ne i32.and br_if $quote
          local.get $depth i32.load offset=8 i32.const 10 i32.shl
          local.get $op i32.const 2 i32.shl i32.or i32.const 3 i32.or return
        end
        local.get $v i32.const 1 i32.or return
      end
      local.get $v call $kind i32.const 19 i32.eq if
        local.get $v i32.load offset=8 local.tee $v i32.const 2 i32.ne
        local.get $v i32.const 39 i32.ne i32.and if
          local.get $v i32.const 2 i32.shl i32.const 2 i32.or return
        end
      end
    end
  end
  local.get $x)
(func $lookup (param $symbol i32) (result i32)
  (local $i i32) (local $ctx i32) (local $x i32) (local $h i32)
  local.get $symbol i32.load offset=16 local.set $h
  block $end loop $more
    local.get $i global.get $contexts call $len i32.ge_u br_if $end
    ;; A miss in the map's key summary rules out this scope. AND with
    ;; the kind check (0 or 1) selects just the low bit after shifting.
    global.get $contexts local.get $i call $vget local.tee $ctx call $kind i32.const 12 i32.eq
    local.get $ctx i32.load offset=20 local.get $h i32.shr_u i32.and if
      local.get $ctx local.get $symbol local.get $h call $mfind local.tee $x if
        local.get $symbol global.get $epoch i32.store offset=12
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
    call $vec global.set $shadow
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
  (local $b i32)
  local.get $op i32.const 47 i32.eq local.get $op i32.const 49 i32.eq i32.or if
    local.get $op call $pop call $integer call $stackOp return
  end
  local.get $op i32.const 48 i32.eq if
    i32.const 1 call $need if global.get $data global.get $data call $len i32.const 1 i32.sub call $setLen end
    return
  end
  local.get $op i32.const 31 i32.sub i32.const 1 i32.le_u if
    i32.const 2 call $need if call $pop local.set $b call $pop local.get $b local.get $op call $access end return
  end
  local.get $op i32.const 64 i32.sub i32.const 17 i32.le_u if
    local.get $op call $numeric return
  end
  local.get $op call $dispatchOther)

;; Keep the less frequent operations out of the hot dispatch function.
(func $dispatchOther (param $op i32)
  (local $a i32) (local $b i32) (local $c i32) (local $n i32)
  ;; Unsigned subtraction also excludes all the kernel opcodes below 128.
  local.get $op i32.const 128 i32.sub local.tee $n global.get $boundCount i32.lt_u if
    global.get $commands i32.eqz if local.get $n call $hostWord return end
    ;; Preserve aliases of the argument vector when prefixing its command index.
    call $pop local.tee $a i32.const 11 call $is if
      local.get $a call $edit local.tee $a
      i32.const 19 local.get $n i64.extend_i32_u call $num call $vunshift
      global.get $commands local.get $a call $venqueue
    end
    return
  end
  local.get $op i32.eqz if i32.const 2 global.set $status return end
  ;; %2 and %39 are handled directly by $eval.
  local.get $op i32.const 3 i32.eq if
    i32.const 19 call $pop call $kind i64.extend_i32_u call $num call $push return
  end
  local.get $op i32.const 4 i32.eq if call $pop call $size call $push return end
  local.get $op i32.const 5 i32.eq if
    call $pop local.tee $a i32.const 0 call $is if
      local.get $a call $child call $push
      i32.const 16 local.get $a call $tagNumber call $num call $push
    end return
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
      local.get $a i32.const 1 call $changed
    end return
  end
  local.get $op i32.const 9 i32.eq if
    global.get $contexts call $vshift local.tee $a i32.eqz
    if (@fail "no context to leave") else local.get $a i32.const 0 call $changed end return
  end
  local.get $op i32.const 11 i32.eq if global.get $data i32.const 0 call $setLen return end
  local.get $op i32.const 12 i32.eq if call $pop call $become return end
  local.get $op i32.const 19 i32.eq if
    global.get $stream call $vshift local.tee $a i32.eqz
    if (@fail "missing literal") else local.get $a call $push end return
  end
  local.get $op i32.const 20 i32.eq if
    global.get $stream call $pop call $integer call $vget local.tee $a i32.eqz
    if (@fail "invalid read index") else local.get $a call $push end return
  end
  local.get $op i32.const 21 i32.eq if
    call $pop call $integer local.tee $n global.get $stream call $len i32.gt_u
    if (@fail "invalid discard count") return end
    global.get $stream local.get $n call $vskip return
  end
  local.get $op i32.const 22 i32.sub i32.const 3 i32.le_u if local.get $op call $sequenceOp return end
  local.get $op i32.const 30 i32.eq if
    i32.const 3 call $need if
      call $pop local.set $c call $pop local.set $b call $pop local.get $b local.get $c call $set
    end return
  end
  local.get $op i32.const 33 i32.eq if global.get $data call $vclone call $push return end
  local.get $op i32.const 34 i32.eq if global.get $stream call $vclone call $push return end
  local.get $op i32.const 35 i32.eq if global.get $contexts call $vclone call $push return end
  local.get $op i32.const 52 i32.eq if call $pop call $print call $push return end
  local.get $op i32.const 53 i32.eq if
    call $pop local.tee $a i32.const 9 call $is if
      local.get $a call $ptr local.get $a call $len call $parse local.set $b
      global.get $status i32.const 1 i32.ne if global.get $data local.get $b call $vextend end
    end return
  end
  local.get $op i32.const 57 i32.eq if
    ;; Parse the original bytes and replace the string only on success.
    i32.const 1 call $need i32.eqz if return end
    global.get $data call $len i32.const 1 i32.sub call $slot local.tee $b i32.load local.tee $a
    call $kind i32.const 9 i32.ne if (@fail "expected string") return end
    local.get $a call $ptr local.get $a call $len call $json local.set $c
    global.get $status i32.eqz if local.get $b local.get $c i32.store end
    return
  end
  (@ref "invalid op %") (@ref "unbound op %") local.get $op i32.const 128 i32.lt_u select
  call $textLiteral local.tee $a local.get $op call $ioInt
  local.get $a call $fault)

;; Either arm of if can be any Form, just as for eval.
(func $branch (result i32)
  (local $yes i32) (local $no i32) (local $test i32)
  i32.const 3 call $need i32.eqz if i32.const 0 return end
  call $pop local.set $no
  call $pop local.set $yes
  call $pop local.tee $test call $kind i32.const 3 i32.ne if
    (@fail "expected boolean condition (#t or #f)") i32.const 0 return
  end
  local.get $yes local.get $no local.get $test i32.load offset=8 select)

(func $tick
  global.get $step i64.const 1 i64.add global.set $step)
(func $eval (param $v i32) (param $stop i64)
  (local $tagged i32) (local $k i32)
  loop $again
    call $tick
    local.get $v call $kind local.tee $k i32.const 8 i32.eq if
      ;; At the step boundary, bypass the cache to expose the original
      ;; tagged Form in the stream. Otherwise dispatch a hit directly.
      local.get $v i32.load offset=12 global.get $epoch i32.eq
      global.get $step local.get $stop i64.lt_u i32.and if
        local.get $v i32.load offset=20 local.tee $k i32.const 1 i32.and if
          call $tick
          local.get $k i32.const 2 i32.and if
            ;; Fuse a literal depth with roll or pick only if both steps fit.
            global.get $step i64.const 2 i64.add local.get $stop i64.le_u if
              global.get $step i64.const 2 i64.add global.set $step
              local.get $k i32.const 2 i32.shr_u i32.const 255 i32.and global.set $primitive
              global.get $primitive local.get $k i32.const 10 i32.shr_u call $stackOp return
            end
            local.get $v call $lookup call $child call $prepend return
          end
          local.get $k i32.const -2 i32.and call $prepend return
        end
        local.get $k local.tee $v i32.const 2 i32.and if
          call $tick
          local.get $v i32.const 2 i32.shr_u global.set $primitive
          global.get $primitive call $dispatch return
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
            global.get $primitive i32.const 39 i32.eq if
              call $branch local.tee $v i32.eqz if return end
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
  i32.const 0 global.set $commands
  i32.const 0 global.set $boundCount
  call $vec global.set $data
  call $vec global.set $stream
  call $vec global.set $contexts
  i32.const 0 global.set $ioContexts
  call $vec global.set $shadow
  call $map global.set $symbols)
(func (export "status") (result i32) global.get $status)
(func (export "deFault") (param $slot i32)
  local.get $slot i32.eqz if i32.const 0 global.set $status i32.const 0 global.set $faultMsg end)
;; Each VM binds host words or batched commands.
;; The host supplies a STOR map of validated names to consecutive opcodes
;; starting at %128. Binding must preserve a pending fault just like recv.
(func (export "bind") (param $kind i32) (param $p i32) (param $n i32) (result i32)
  (local $ctx i32) (local $previous i32)
  global.get $boundCount if i32.const 0 return end
  global.get $status local.set $previous
  i32.const 0 global.set $status
  local.get $p local.get $n call $parseOne local.set $ctx
  global.get $status i32.const 1 i32.eq if i32.const 0 return end
  local.get $previous global.set $status
  local.get $ctx call $len global.set $boundCount
  local.get $kind if call $vec global.set $commands end
  global.get $contexts local.get $ctx call $vunshift
  local.get $ctx i32.const 1 call $changed
  i32.const 1)

;; Arity bytes at 256..383 give the number of stack slots to borrow.
;; Only consume arguments on success. The result is a Form pointer, zero
;; for no result, -1 to yield, 1/2 for false/true, or 3 for the F64 at 384.
(func $hostWord (param $index i32)
  (local $n i32) (local $base i32) (local $result i32)
  local.get $index i32.load8_u offset=256 local.tee $n call $need i32.eqz if return end
  local.get $index
  global.get $data call $len local.get $n i32.sub local.tee $base call $slot
  call $word local.set $result
  global.get $status if return end
  global.get $data local.get $base call $setLen
  local.get $result i32.eqz if return end
  local.get $result i32.const -1 i32.eq if i32.const 3 global.set $status return end
  local.get $result i32.const 3 i32.eq if
    i32.const 48 i32.const 384 i64.load call $num call $push return
  end
  local.get $result i32.const 3 i32.lt_u if
    local.get $result i32.const 1 i32.sub call $bool call $push return
  end
  local.get $result call $push)
;; Values returned by a host are data, even if they carry the code tag.
(func $parseOne (export "parseOne") (param $p i32) (param $n i32) (result i32)
  (local $v i32)
  local.get $p local.get $n call $parse local.tee $v call $len i32.const 1 i32.ne
  global.get $storElided i32.or if (@fail "expected one form") i32.const 0 return end
  local.get $v i32.const 0 call $vget)
(export "parseJSON" (func $json))
(export "print" (func $print))
(export "real" (func $numReal))
(export "bytes" (func $bytes))
(export "empty" (func $empty))
(func (export "error") (result i32) global.get $faultMsg)
(func (export "fail") (param $p i32) (param $n i32)
  local.get $p local.get $n call $str call $fault)
(func (export "takeCommands") (result i32)
  global.get $commands i32.eqz if i32.const 0 return end
  call $checkHeap
  global.get $commands call $sap
  global.get $commands i32.const 0 call $setLen)
(export "advance" (func $advance))
(export "sap" (func $sap))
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
