;; STORM state lives in one Wasm instance per worker.
;; Status codes are 0 running, 1 fault, 2 halt, 3 yielded and 4 out of memory after a trap.
(global $data (mut i32) (i32.const 0))
(global $stream (mut i32) (i32.const 0))
(global $contexts (mut i32) (i32.const 0))
(global $step (mut i64) (i64.const 0))
(global $primitive (mut i32) (i32.const 0))
(global $status (mut i32) (i32.const 0))
(global $faultMsg (mut i32) (i32.const 0))
(global $boundCount (mut i32) (i32.const 0))
(global $commands (mut i32) (i32.const 0))
(global $callContexts (mut i32) (i32.const 0))
(global $callStop (mut i64) (i64.const 0))

(func $fault (param $s i32)
  global.get $status i32.const 1 i32.ne if
    local.get $s global.set $faultMsg
    i32.const 1 global.set $status
  end)
;; Unlike a general deque, the data stack starts at slot zero. Even
;; become creates a contiguous copy, and neither end ever rotates.
(func $slotAt (param $base i32) (param $index i32) (result i32)
  local.get $base local.get $index i32.const 2 i32.shl i32.add)
(func $slot (param $index i32) (result i32)
  global.get $data call $ptr local.get $index call $slotAt)
(func $push (param $x i32)
  (local $n i32)
  global.get $status i32.const 1 i32.ne if
    global.get $data call $len local.tee $n global.get $data call $cap i32.eq
    if global.get $data call $vgrow end
    local.get $n call $slot local.get $x i32.store
    global.get $data local.get $n i32.const 1 i32.add call $setLen
  end)
;; Arithmetic and collection operations consume at least one operand.
;; These leave space for the result, and push nothing on a fault.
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
  (local $size i32) (local $p i32)
  local.get $n global.get $data call $len local.tee $size i32.ge_u if
    (@fail "invalid stack index") return
  end
  local.get $size i32.const 1 i32.sub local.get $n i32.sub call $slot local.set $p
  local.get $op i32.const 49 i32.eq if
    local.get $p i32.load call $duplicate call $push return
  end
  local.get $p local.get $n call $roll)
(func $roll (param $p i32) (param $n i32)
  (local $x i32)
  local.get $n i32.const 1 i32.eq if
    local.get $p local.get $p i64.load align=4 i64.const 32 i64.rotl i64.store align=4 return
  end
  local.get $p i32.load local.set $x
  local.get $n i32.const 2 i32.eq if
    local.get $p local.get $p i64.load offset=4 align=4 i64.store align=4
    local.get $p local.get $x i32.store offset=8 return
  end
  local.get $p local.get $p i32.const 4 i32.add local.get $n i32.const 2 i32.shl memory.copy
  local.get $p local.get $n i32.const 2 i32.shl i32.add local.get $x i32.store)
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
  local.get $code i32.const 0 call $prependFrom)
;; Queue only the suffix that direct execution hasn't already handled.
(func $prependFrom (param $code i32) (param $from i32)
  (local $i i32) (local $head i32) (local $cap i32) (local $stream i32)
  local.get $code call $len local.get $from i32.sub local.tee $i i32.eqz if return end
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
    local.get $stream i32.const 0 call $vaddr local.get $code call $ptr local.get $from i32.const 2 i32.shl i32.add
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
    local.get $i i32.const 1 i32.sub local.tee $i local.get $from i32.add call $vget call $vunshift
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
        local.get $v i32.load offset=8 i32.const 2 i32.shl i32.const 2 i32.or return
      end
    end
  end
  local.get $x)
(func $lookup (param $symbol i32) (result i32)
  (local $i i32) (local $ctx i32) (local $x i32) (local $h i32)
  local.get $symbol i32.load offset=16 local.set $h
  block $end loop $more
    local.get $i global.get $contexts call $len i32.ge_u br_if $end
    ;; A non-map scope may be shorter than the key summary offset.
    global.get $contexts local.get $i call $vget local.tee $ctx call $kind i32.const 12 i32.eq if
      local.get $ctx i32.load offset=20 local.get $h i32.shr_u i32.const 1 i32.and if
        local.get $ctx local.get $symbol local.get $h call $mfind local.tee $x if
          local.get $symbol global.get $epoch i32.store offset=12
          local.get $symbol local.get $x call $cacheEntry i32.store offset=20
          local.get $x return
        end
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
(func $set (param $c i32) (param $key i32) (param $value i32) (result i32)
  (local $i i32)
  local.get $c call $kind i32.const 12 i32.eq if
    local.get $c call $edit local.tee $c local.get $key local.get $value call $mset
  else
    local.get $c i32.const 11 call $is i32.eqz if i32.const 0 return end
    local.get $key call $integer local.tee $i local.get $c call $len i32.ge_u
    if (@fail "invalid set index") i32.const 0 return end
    local.get $c call $edit local.tee $c local.get $i call $vaddr
    local.get $value call $share i32.store
  end
  local.get $c)
(func $access (param $c i32) (param $key i32) (param $op i32) (result i32)
  (local $kind i32) (local $i i32) (local $x i32)
  local.get $c call $kind local.tee $kind i32.const 11 i32.sub i32.const 1 i32.le_u if
    local.get $c call $consumed
  end
  local.get $kind i32.const 12 i32.eq if
    local.get $c local.get $key call $mget local.set $x
    local.get $op i32.const 32 i32.eq if
      local.get $x i32.const 0 i32.ne call $bool return
    end
    local.get $x i32.eqz if
      (@text "missing key ") local.get $key call $print call $concat call $fault i32.const 0 return
    end
    local.get $x return
  end
  local.get $kind i32.const 9 i32.sub i32.const 2 i32.gt_u
  if (@fail "expected Map, Vec, Str or Bin") i32.const 0 return end
  local.get $key call $integer local.tee $i local.get $c call $len i32.lt_u local.set $x
  local.get $op i32.const 32 i32.eq if local.get $x call $bool return end
  local.get $x i32.eqz if (@fail "invalid get index") i32.const 0 return end
  local.get $kind i32.const 11 i32.eq if (result i32)
    local.get $c local.get $i call $vaddr i32.load
  else
    i32.const 19 local.get $c call $ptr local.get $i i32.add i64.load8_u call $num
  end)

;; Fixed kernel operations use exactly the numbers in stork.stor.
(func $dispatch (param $op i32)
  (local $b i32)
  local.get $op i32.const 47 i32.eq local.get $op i32.const 49 i32.eq i32.or if
    local.get $op call $pop call $integer call $stackOp return
  end
  local.get $op i32.const 48 i32.eq if
    call $pop drop
    return
  end
  local.get $op i32.const 31 i32.sub i32.const 1 i32.le_u if
    i32.const 2 call $need if call $pop local.set $b call $pop local.get $b local.get $op call $access call $pushResult end return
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
      call $pop local.set $c call $pop local.set $b call $pop local.get $b local.get $c call $set call $pushResult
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
    block $opcode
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
              local.get $v call $lookup call $child local.get $stop call $execute return
            end
            local.get $k i32.const -2 i32.and local.get $stop call $execute return
          end
          local.get $k local.tee $v i32.const 2 i32.and if
            call $tick
            local.get $v i32.const 2 i32.shr_u global.set $primitive
            br $opcode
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
          local.get $k i32.const 11 i32.eq if local.get $tagged local.get $stop call $execute return end
          local.get $k i32.const 19 i32.eq if
            local.get $tagged call $bits i32.wrap_i64 global.set $primitive
            br $opcode
          end
        end
      end
      local.get $v call $push return
    end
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
    ;; The selected operand costs a separate step. A vector needs its
    ;; code tag whether we execute it now or on the next advance.
    local.get $v call $kind i32.const 11 i32.eq if
      i64.const 6 local.get $v call $tag local.set $v
    end
    global.get $step local.get $stop i64.lt_u br_if $again
    global.get $stream local.get $v call $vunshift
  end)

;; Read contiguous quotations in place. Keep the stack height and step count
;; local across ordinary operations and tail calls. Operations that can see
;; or change the stream, scopes or host state run in the normal interpreter.
;; At $flush, $head is the first form still to execute, including the current
;; form if a guard failed. No collection can move our local pointers here.
(func $execute (param $nextCode i32) (param $stop i64)
  (local $until i32) (local $cost i64) (local $v i32) (local $code i32) (local $op i32)
  (local $quote i32) (local $p i32) (local $head i32) (local $end i32)
  (local $step i64) (local $kind i32) (local $addr i32) (local $x i32)
  (local $sp i32) (local $base i32) (local $max i32) (local $depth i32)
  global.get $step local.set $step
  global.get $data call $ptr local.set $base
  global.get $data call $cap local.set $max
  global.get $data call $len local.set $sp
  block $finished block $flush loop $enter
    local.get $nextCode local.tee $quote call $len local.tee $end i32.eqz br_if $finished
    i32.const 0 local.set $head
    local.get $quote i32.load offset=20 br_if $flush
    ;; Four steps cover the longest fused word (lookup, quote, depth, op).
    ;; Near a debugger boundary, queue the quotation for precise stepping.
    local.get $step local.get $end i64.extend_i32_u i64.const 2 i64.shl i64.add
    local.get $stop i64.gt_u br_if $flush
    global.get $heap global.get $limit i32.ge_u br_if $flush
    local.get $quote call $ptr local.set $p
    ;; Each directly executed form pushes at most one more item. Run a
    ;; span that fits even if every form pushes, then check the room again.
    loop $span
      local.get $max local.get $sp i32.eq if
        ;; If reserving space could cross the collection threshold, let the
        ;; interpreter grow only on an actual push, with all roots visible.
        global.get $heap local.get $max i32.const 3 i32.shl i32.add global.get $limit i32.ge_u br_if $flush
        global.get $data local.get $sp call $setLen
        global.get $data call $vgrow
        global.get $data call $ptr local.set $base
        global.get $data call $cap local.set $max
      end
      local.get $max local.get $sp i32.sub local.get $head i32.add local.set $until
      local.get $end local.get $until i32.lt_u if local.get $end local.set $until end
      loop $next
        local.get $p local.get $head call $slotAt i32.load local.set $v
        block $expand block $done
          block $push
            ;; The same descriptor represents a direct tag or a binding.
            ;; Only the binding costs a separate lookup step.
            local.get $v call $kind local.tee $kind i32.const 8 i32.eq if
              local.get $v i32.load offset=12 global.get $epoch i32.ne br_if $flush
              local.get $v i32.load offset=20 local.set $code
              i64.const 2 local.set $cost
            else
              local.get $kind if
                local.get $step i64.const 1 i64.add local.set $step br $push
              end
              local.get $v call $cacheEntry local.set $code
              i64.const 1 local.set $cost
            end
            local.get $code i32.const 3 i32.and i32.const 3 i32.eq if
              local.get $code i32.const 10 i32.shr_u local.tee $depth local.get $sp i32.ge_u br_if $flush
              local.get $step local.get $cost i64.add i64.const 2 i64.add local.set $step
              local.get $code i32.const 2 i32.shr_u i32.const 255 i32.and global.set $primitive
              local.get $base local.get $sp local.get $depth i32.sub i32.const 1 i32.sub call $slotAt local.set $addr
              global.get $primitive i32.const 49 i32.eq if
                local.get $addr i32.load call $duplicate local.set $v br $push
              end
              local.get $addr local.get $depth call $roll
              br $done
            end
            local.get $code i32.const 2 i32.and if
              local.get $code i32.const 2 i32.shr_u local.set $op
              ;; An if whose selected branch is a vector can jump straight
              ;; into it. Other branches use the full eval rules.
              local.get $op i32.const 39 i32.eq if
                local.get $sp i32.const 3 i32.lt_u br_if $flush
                local.get $base local.get $sp i32.const 3 i32.sub call $slotAt local.tee $addr
                i32.load local.tee $x call $kind i32.const 3 i32.ne br_if $flush
                local.get $addr i32.load offset=4 local.get $addr i32.load offset=8
                local.get $x i32.load offset=8 select local.tee $nextCode call $kind i32.const 11 i32.ne br_if $flush
                local.get $sp i32.const 3 i32.sub local.set $sp
                i32.const 39 global.set $primitive
                local.get $step local.get $cost i64.add i64.const 1 i64.add local.set $step br $expand
              end
              local.get $op i32.const 48 i32.eq if
                local.get $sp i32.eqz br_if $flush
                local.get $sp i32.const 1 i32.sub local.set $sp
                local.get $step local.get $cost i64.add local.set $step
                local.get $op global.set $primitive
                br $done
              end
              local.get $op i32.const 49 i32.eq if
                ;; A U8 pick replaces the depth with the copied reference.
                ;; Leave wider or invalid depths to the checked stack word.
                local.get $sp i32.eqz br_if $flush
                local.get $base local.get $sp i32.const 1 i32.sub call $slotAt local.tee $addr
                i32.load local.tee $v call $kind i32.const 19 i32.ne br_if $flush
                local.get $v i32.load offset=8 i32.const 1 i32.add local.tee $depth local.get $sp i32.ge_u br_if $flush
                local.get $addr local.get $addr local.get $depth i32.const 2 i32.shl i32.sub i32.load call $duplicate i32.store
                local.get $step local.get $cost i64.add local.set $step
                local.get $op global.set $primitive
                br $done
              end
              global.get $heap global.get $limit i32.ge_u br_if $flush
              ;; Only operations returning exactly one result belong here.
              ;; The same helpers define their behavior in $dispatch.
              local.get $sp i32.const 2 i32.lt_u br_if $flush
              local.get $base local.get $sp i32.const 2 i32.sub call $slotAt local.set $addr
              local.get $op call $isBasic if
                local.get $op local.get $addr i32.load local.get $addr i32.load offset=4 call $basic local.set $v
              else
                local.get $op i32.const 31 i32.sub i32.const 1 i32.le_u if
                  local.get $addr i32.load local.get $addr i32.load offset=4 local.get $op call $access local.set $v
                else
                  local.get $op i32.const 30 i32.ne br_if $flush
                  local.get $sp i32.const 3 i32.lt_u br_if $flush
                  local.get $addr i32.const 4 i32.sub i32.load
                  local.get $addr i32.load local.get $addr i32.load offset=4 call $set local.set $v
                  local.get $sp i32.const 1 i32.sub local.set $sp
                end
              end
              local.get $sp i32.const 2 i32.sub local.set $sp
              local.get $op global.set $primitive
              local.get $step local.get $cost i64.add local.set $step
              global.get $status if
                ;; The faulting instruction consumed its inputs.
                local.get $head i32.const 1 i32.add local.set $head br $flush
              end
              br $push
            end
            local.get $code i32.const 1 i32.and if
              local.get $code i32.const -2 i32.and local.set $nextCode
              local.get $step local.get $cost i64.add local.set $step br $expand
            end
            local.get $code local.tee $v call $kind i32.const 8 i32.eq br_if $flush
            local.get $step local.get $cost i64.add local.set $step
          end
          local.get $base local.get $sp call $slotAt local.get $v i32.store
          local.get $sp i32.const 1 i32.add local.set $sp
        end
        local.get $head i32.const 1 i32.add local.tee $head local.get $until i32.ne br_if $next
        local.get $head local.get $end i32.eq br_if $finished
        br $span
        end
        ;; A tail call has nothing to save. Otherwise the callee must see
        ;; the rest of the caller ahead of the existing instruction stream.
        local.get $head i32.const 1 i32.add local.tee $head local.get $end i32.ne if
          local.get $quote local.get $head call $prependFrom
        end
        br $enter
      end
    end
  end end
  local.get $quote local.get $head call $prependFrom
  end
  global.get $data local.get $sp call $setLen
  local.get $step global.set $step)

(func $advance (param $slot i32) (param $steps i32)
  local.get $slot if return end
  i64.const -1 global.get $step local.get $steps i64.extend_i32_u i64.add
  local.get $steps i32.const 0 i32.lt_s select call $advanceUntil)
(func $advanceUntil (param $stop i64)
  global.get $status i32.const 1 i32.eq if return end
  i32.const 0 global.set $status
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
(func $init (export "init")
  i32.const 65536 global.set $heap
  call $setHeapLimit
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
  i32.const 0 global.set $callContexts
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
(export "addItem" (func $vpush))
(export "setItem" (func $mset))
(export "item" (func $vget))
(export "number" (func $num))
(export "boolean" (func $bool))
(func (export "double") (param $x f64) (result i32)
  i32.const 48 local.get $x i64.reinterpret_f64 call $num)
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
  ;; The parser already built a private vector in execution order.
  global.get $stream call $len i32.eqz if local.get $forms global.set $stream return end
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

;; Named calls own a fresh stack and stream. The saved scopes stay rooted
;; across collection, even while a host promise suspends the instruction.
(func (export "invoke") (param $name i32) (param $args i32) (param $steps i32) (param $defer i32) (result i32)
  i32.const 0 global.set $status
  i32.const 0 global.set $faultMsg
  local.get $args global.set $data
  call $vec global.set $stream
  global.get $stream local.get $name call $venqueue
  global.get $contexts call $vclone global.set $callContexts
  ;; A sliced call uses resumeProgram and the host enforces its total budget.
  local.get $defer if i32.const 0 return end
  global.get $step local.get $steps i64.extend_i32_u i64.add global.set $callStop
  i32.const 0 call $resumeCall)

;; HALT leaves the checkpoint rooted until the host has decoded the stack.
;; If conversion fails, cancelCall can still restore the previous scopes.
(func (export "commitCall")
  global.get $status i32.const 2 i32.eq if i32.const 0 global.set $callContexts end)

(func $rollbackCall
  global.get $callContexts global.set $contexts
  i32.const 0 global.set $callContexts
  call $vec global.set $shadow
  call $invalidate)

(func (export "cancelCall")
  global.get $callContexts if
    call $rollbackCall
    call $vec global.set $stream
    i32.const 2 global.set $status
  end)

;; Host results are already data. Only the named word and the remaining
;; stream can execute. A resume keeps the original absolute step limit.
(func $resumeCall (export "resumeCall") (param $value i32) (result i32)
  global.get $callContexts i32.eqz global.get $status i32.const 2 i32.eq i32.or if unreachable end
  local.get $value if local.get $value call $push end
  global.get $callStop call $advanceUntil
  ;; RUNNING (budget exhausted) and FAULT both end the call immediately.
  global.get $status i32.const 2 i32.lt_u if call $rollbackCall end
  global.get $data)

;; Return the current stack address, which can move during an advance.
(func (export "resumeProgram") (param $value i32) (param $steps i32) (result i32)
  local.get $value if local.get $value call $push end
  i32.const 0 local.get $steps call $advance
  global.get $data)

;; The host tracks the remaining program budget across yields.
(func (export "steps") (result i64) global.get $step)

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
