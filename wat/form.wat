;; Pointer 0 indicates absence. Numbers and tags take 16 bytes: kind, child
;; (zero for numbers), and 64 payload bits. Only kinds 8..12 need 24 bytes:
;; kind, length, storage pointer, shared flag, capacity and ring head or map
;; key summary. The heap moves only between instructions.
;; Immutable symbols store their byte pointer, binding epoch, hash and
;; packed dispatch entry at offsets 8, 12, 16 and 20 respectively.
(memory (export "memory") 2 16384)
(global $heap (mut i32) (i32.const 65536))
(global $limit (mut i32) (i32.const 0))

(func $alloc (export "alloc") (param $n i32) (result i32)
  (local $p i32) (local $end i32) (local $pages i32)
  (local.set $p (global.get $heap))
  (if (i32.gt_u (local.get $n) (i32.const 1073741824)) (then unreachable))
  (local.set $end (i32.add (local.get $p)
    (i32.and (i32.add (local.get $n) (i32.const 7)) (i32.const -8))))
  (if (i32.gt_u (local.get $end) (i32.shl (memory.size) (i32.const 16)))
    (then
      (local.set $pages (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
      (if (i32.eq (memory.grow (i32.sub (local.get $pages) (memory.size))) (i32.const -1))
        (then i32.const 4 global.set $status unreachable))))
  (global.set $heap (local.get $end))
  (local.get $p))

(func $kind (param $f i32) (result i32) (i32.load (local.get $f)))
(func $len (param $f i32) (result i32) (i32.load offset=4 (local.get $f)))
(func $ptr (param $f i32) (result i32) (i32.load offset=8 (local.get $f)))
(func $bits (param $f i32) (result i64) (i64.load offset=8 (local.get $f)))
(func $cap (param $f i32) (result i32) (i32.load offset=16 (local.get $f)))
(func $setLen (param $f i32) (param $n i32) (i32.store offset=4 (local.get $f) (local.get $n)))
(func $num (param $k i32) (param $bits i64) (result i32)
  (local $p i32)
  (local.set $p (call $alloc (i32.const 16)))
  (i64.store (local.get $p) (i64.extend_i32_u (local.get $k)))
  (i64.store offset=8 (local.get $p) (local.get $bits))
  (local.get $p))
;; Four immutable records between the host return slot and the literal pool.
;; Page zero never moves. Repeated comparisons need no heap allocation.
(data (i32.const 400) "\01")
(data (i32.const 416) "\02")
(data (i32.const 432) "\03")
(data (i32.const 448) "\03\00\00\00\00\00\00\00\01")
(func $undef (result i32) i32.const 400)
(func $null (result i32) i32.const 416)
(func $bool (param $v i32) (result i32)
  i32.const 448 i32.const 432 local.get $v select)
(func $empty (param $k i32) (result i32)
  (local $p i32)
  local.get $k i32.const 1 i32.eq if call $undef return end
  local.get $k i32.const 2 i32.eq if call $null return end
  i32.const 24 call $alloc local.tee $p local.get $k i64.extend_i32_u i64.store
  local.get $p i64.const 0 i64.store offset=8
  local.get $p i64.const 0 i64.store offset=16
  local.get $p)
(func $buffer (result i32) (call $empty (i32.const 9)))
(func $vec (result i32) (call $empty (i32.const 11)))
(func $map (result i32) (call $empty (i32.const 12)))
(func $tagNumber (param $f i32) (result i64) (call $bits (local.get $f)))
(func $child (param $f i32) (result i32) (i32.load offset=4 (local.get $f)))

;; A pick on a unique collection creates a second stack reference (2).
;; A read that consumes one of those references restores uniqueness.
;; Any further duplication or escape makes sharing permanent (1).
(func $duplicate (param $f i32) (result i32)
  local.get $f call $kind i32.const 11 i32.sub i32.const 1 i32.le_u if
    local.get $f local.get $f i32.load offset=12 i32.eqz i32.const 1 i32.add i32.store offset=12
  end
  local.get $f)
(func $consumed (param $f i32)
  local.get $f i32.load offset=12 i32.const 2 i32.eq if
    local.get $f i32.const 0 i32.store offset=12
  end)
(func $share (param $f i32) (result i32)
  (if (i32.le_u (i32.sub (call $kind (local.get $f)) (i32.const 11)) (i32.const 1))
    (then (i32.store offset=12 (local.get $f) (i32.const 1))))
  (local.get $f))
(func $tag (param $n i64) (param $value i32) (result i32)
  (local $f i32)
  (local.set $f (call $num (i32.const 0) (local.get $n)))
  (i32.store offset=4 (local.get $f) (call $share (local.get $value)))
  (local.get $f))

;; Text and binary data use byte lengths, without a trailing NUL.
(func $lastBuffer (param $b i32) (result i32)
  ;; The allocator rounds up by at most seven bytes.
  global.get $heap local.get $b call $ptr i32.sub local.get $b call $cap i32.sub
  i32.const 8 i32.lt_u)
(func $reserveBytes (param $b i32) (param $n i32)
  (local $p i32) (local $double i32)
  (if (i32.le_u (local.get $n) (call $cap (local.get $b))) (then return))
  (local.set $double (i32.mul (call $cap (local.get $b)) (i32.const 2)))
  (if (i32.lt_u (local.get $n) (local.get $double)) (then (local.set $n (local.get $double))))
  (if (i32.lt_u (local.get $n) (i32.const 8)) (then (local.set $n (i32.const 8))))
  ;; Grow the most recent buffer in place, especially during serialization.
  local.get $b call $lastBuffer if
    local.get $b call $ptr local.get $n i32.add global.get $heap i32.sub call $alloc drop
  else
    (local.set $p (call $alloc (local.get $n)))
    (memory.copy (local.get $p) (call $ptr (local.get $b)) (call $len (local.get $b)))
    (i32.store offset=8 (local.get $b) (local.get $p))
  end
  (i32.store offset=16 (local.get $b) (local.get $n)))
(func $write (param $b i32) (param $p i32) (param $n i32)
  (local $old i32)
  (local.set $old (call $len (local.get $b)))
  (call $reserveBytes (local.get $b) (i32.add (local.get $old) (local.get $n)))
  (memory.copy (i32.add (call $ptr (local.get $b)) (local.get $old)) (local.get $p) (local.get $n))
  (call $setLen (local.get $b) (i32.add (local.get $old) (local.get $n))))
(func $byte (param $b i32) (param $c i32)
  (local $n i32)
  (local.set $n (call $len (local.get $b)))
  (call $reserveBytes (local.get $b) (i32.add (local.get $n) (i32.const 1)))
  (i32.store8 (i32.add (call $ptr (local.get $b)) (local.get $n)) (local.get $c))
  (call $setLen (local.get $b) (i32.add (local.get $n) (i32.const 1))))
(func $append (param $b i32) (param $s i32)
  (call $write (local.get $b) (call $ptr (local.get $s)) (call $len (local.get $s))))
(func $bytes (param $k i32) (param $p i32) (param $n i32) (result i32)
  (local $s i32)
  (local.set $s (call $empty (local.get $k)))
  (call $write (local.get $s) (local.get $p) (local.get $n))
  (if (result i32) (i32.eq (local.get $k) (i32.const 8))
    (then (call $sym (local.get $s))) (else (local.get $s))))
(func $str (param $p i32) (param $n i32) (result i32)
  (call $bytes (i32.const 9) (local.get $p) (local.get $n)))

;; Every live spelling has a single symbol. The private index only uses
;; the key half of each entry. $mslot returns the adjacent value slot
;; whether this is a fresh key or an exact byte match.
(global $symbols (mut i32) (i32.const 0))
(func $sym (param $s i32) (result i32)
  (local $last i32) (local $name i32)
  ;; Discard a duplicate spelling immediately if its fresh header and bytes
  ;; are the last allocation. A hit in $mslot never grows the index.
  local.get $s call $lastBuffer
  local.get $s i32.const 24 i32.add local.get $s call $ptr i32.eq i32.and local.set $last
  local.get $s i32.const 8 i32.store
  local.get $s local.get $s call $hashForm i32.store offset=16
  global.get $symbols local.get $s call $mslot i32.const 4 i32.sub i32.load local.tee $name
  local.get $s i32.ne local.get $last i32.and if local.get $s global.set $heap end
  local.get $name)

;; Literal references store the UTF-8 byte length in the low eight bits
;; and the address in the upper bits. Only materialize a Form when needed.
(func $writeLiteral (param $out i32) (param $ref i32)
  (call $write (local.get $out) (i32.shr_u (local.get $ref) (i32.const 8))
                               (i32.and (local.get $ref) (i32.const 255))))
(func $textLiteral (param $ref i32) (result i32)
  (local $out i32)
  (call $writeLiteral (local.tee $out (call $buffer)) (local.get $ref))
  (local.get $out))
(func $failLiteral (param $ref i32)
  (call $fault (call $textLiteral (local.get $ref))))

;; Both the stream and stacks are vectors. A power-of-two ring keeps
;; insertion at either end cheap when prepending quotations.
(func $vaddr (param $v i32) (param $i i32) (result i32)
  (i32.add (call $ptr (local.get $v))
    (i32.shl (i32.and (i32.add (i32.load offset=20 (local.get $v)) (local.get $i))
      (i32.sub (call $cap (local.get $v)) (i32.const 1))) (i32.const 2))))
(func $vget (param $v i32) (param $i i32) (result i32)
  (if (i32.ge_u (local.get $i) (call $len (local.get $v))) (then (return (i32.const 0))))
  (i32.load (call $vaddr (local.get $v) (local.get $i))))
;; Grow a full ring by copying the two spans on either side of the wrap.
(func $vgrow (param $v i32)
  (local $cap i32) (local $p i32) (local $start i32) (local $first i32)
  local.get $v call $cap i32.const 2 i32.mul local.tee $cap i32.eqz if
    i32.const 4 local.set $cap
  end
  local.get $cap i32.const 2 i32.shl call $alloc local.set $p
  local.get $v call $len if
    local.get $v i32.const 0 call $vaddr local.set $start
    local.get $v call $ptr local.get $v call $cap i32.const 2 i32.shl i32.add local.get $start i32.sub local.set $first
    local.get $p local.get $start local.get $first memory.copy
    local.get $p local.get $first i32.add local.get $v call $ptr
    local.get $start local.get $v call $ptr i32.sub memory.copy
  end
  local.get $v local.get $p i32.store offset=8
  local.get $v local.get $cap i32.store offset=16
  local.get $v i32.const 0 i32.store offset=20)
(func $venqueue (param $v i32) (param $x i32)
  (local $n i32)
  (local.set $n (call $len (local.get $v)))
  (if (i32.eq (local.get $n) (call $cap (local.get $v))) (then (call $vgrow (local.get $v))))
  (i32.store (call $vaddr (local.get $v) (local.get $n)) (local.get $x))
  (call $setLen (local.get $v) (i32.add (local.get $n) (i32.const 1))))
(func $vpush (param $v i32) (param $x i32)
  (call $venqueue (local.get $v) (call $share (local.get $x))))
(func $vunshift (param $v i32) (param $x i32)
  (local $n i32)
  (local.set $n (call $len (local.get $v)))
  (if (i32.eq (local.get $n) (call $cap (local.get $v))) (then (call $vgrow (local.get $v))))
  (i32.store offset=20 (local.get $v)
    (i32.sub (i32.load offset=20 (local.get $v)) (i32.const 1)))
  (i32.store (call $vaddr (local.get $v) (i32.const 0)) (call $share (local.get $x)))
  (call $setLen (local.get $v) (i32.add (local.get $n) (i32.const 1))))
(func $vshift (param $v i32) (result i32)
  (if (i32.eqz (call $len (local.get $v))) (then (return (i32.const 0))))
  (call $takeFirst (local.get $v)))
;; Caller has checked that the vector contains at least n items.
(func $vskip (param $v i32) (param $n i32)
  (i32.store offset=20 (local.get $v) (i32.add (i32.load offset=20 (local.get $v)) (local.get $n)))
  (call $setLen (local.get $v) (i32.sub (call $len (local.get $v)) (local.get $n))))
;; The main interpreter loop already checked for an empty stream.
(func $takeFirst (param $v i32) (result i32)
  (local $x i32)
  (local.set $x (i32.load (call $vaddr (local.get $v) (i32.const 0))))
  (call $vskip (local.get $v) (i32.const 1))
  (local.get $x))
(func $vpop (param $v i32) (result i32)
  (local $n i32)
  (if (i32.eqz (call $len (local.get $v))) (then (return (i32.const 0))))
  (local.set $n (i32.sub (call $len (local.get $v)) (i32.const 1)))
  (call $setLen (local.get $v) (local.get $n))
  (i32.load (call $vaddr (local.get $v) (local.get $n))))
(func $vextend (param $out i32) (param $v i32)
  (local $i i32)
  (block $end (loop $again
    (br_if $end (i32.ge_u (local.get $i) (call $len (local.get $v))))
    (call $vpush (local.get $out) (call $vget (local.get $v) (local.get $i)))
    (local.set $i (i32.add (local.get $i) (i32.const 1))) (br $again))))
(func $vclone (param $v i32) (result i32)
  (local $out i32)
  (local.set $out (call $vec))
  (call $vextend (local.get $out) (local.get $v))
  (local.get $out))

;; Maps keep entries packed in insertion order, followed by an open-addressed
;; index twice the entry capacity. Zero buckets are empty, others hold i+1.
(func $entry (param $m i32) (param $i i32) (result i32)
  local.get $m call $ptr local.get $i i32.const 3 i32.shl i32.add)
(func $mkey (param $m i32) (param $i i32) (result i32)
  local.get $m local.get $i call $entry i32.load)
(func $mval (param $m i32) (param $i i32) (result i32)
  local.get $m local.get $i call $entry i32.load offset=4)
(func $eq (param $a i32) (param $b i32) (result i32)
  (local $k i32) (local $i i32)
  local.get $a call $kind local.tee $k local.get $b call $kind i32.ne
  if i32.const 0 return end
  local.get $k i32.const 48 i32.ge_u
  if local.get $a call $numReal local.get $b call $numReal f64.eq return end
  ;; Composite Forms can contain NaN, even when both pointers are identical.
  local.get $a local.get $b i32.eq local.get $k i32.const 8 i32.sub i32.const 2 i32.le_u i32.and
  if i32.const 1 return end
  local.get $k i32.eqz if
    local.get $a call $bits local.get $b call $bits i64.ne if i32.const 0 return end
    local.get $a call $child local.get $b call $child call $eq return
  end
  local.get $k i32.const 8 i32.sub i32.const 4 i32.gt_u
  if local.get $a call $bits local.get $b call $bits i64.eq return end
  local.get $a call $len local.tee $i local.get $b call $len i32.ne if i32.const 0 return end
  ;; Compare eight bytes at a time from the end. Allocation rounds up to
  ;; eight bytes, so a short prefix can load a word and shift out padding.
  local.get $k i32.const 11 i32.lt_u if
    local.get $i i32.eqz if i32.const 1 return end
    local.get $a call $ptr local.set $a
    local.get $b call $ptr local.set $b
    loop $bytes
      local.get $i i32.const 8 i32.le_u if
        local.get $a i64.load local.get $b i64.load i64.xor
        i32.const 8 local.get $i i32.sub i32.const 3 i32.shl i64.extend_i32_u i64.shl i64.eqz return
      end
      local.get $i i32.const 8 i32.sub local.set $i
      local.get $a local.get $i i32.add i64.load align=1
      local.get $b local.get $i i32.add i64.load align=1 i64.ne if i32.const 0 return end
      br $bytes
    end
  end
  block $diff loop $compare
    local.get $i i32.eqz if i32.const 1 return end
    local.get $i i32.const 1 i32.sub local.set $i
    local.get $k i32.const 11 i32.eq if
      local.get $a local.get $i call $vget local.get $b local.get $i call $vget call $eq
      i32.eqz br_if $diff br $compare
    end
    local.get $a local.get $i call $mkey local.get $b local.get $i call $mkey call $eq
    i32.eqz br_if $diff
    local.get $a local.get $i call $mval local.get $b local.get $i call $mval call $eq
    i32.eqz br_if $diff br $compare
  end end
  i32.const 0)
(func $mix (param $h i32) (param $v i32) (result i32)
  local.get $h local.get $v i32.xor i32.const 16777619 i32.mul)
(func $hash (param $key i32) (result i32)
  local.get $key call $kind i32.const 8 i32.eq if local.get $key i32.load offset=16 return end
  ;; Str and Bin are immutable once exposed. Cache their hash in the
  ;; spare last word. A zero hash simply gets recomputed on the next use.
  local.get $key call $kind i32.const 9 i32.sub i32.const 1 i32.le_u if
    local.get $key i32.load offset=20 i32.eqz if
      local.get $key local.get $key call $hashForm i32.store offset=20
    end
    local.get $key i32.load offset=20 return
  end
  local.get $key call $hashForm)
(func $hashForm (param $key i32) (result i32)
  (local $k i32) (local $h i32) (local $i i32)
  i32.const 2166136261 local.get $key call $kind local.tee $k call $mix local.set $h
  local.get $k i32.const 8 i32.sub i32.const 4 i32.gt_u if
    ;; Ignore sign bits so that +0.0 and -0.0 have identical hashes.
    local.get $k i32.eqz if
      local.get $h local.get $key call $child call $hash call $mix local.set $h
    end
    local.get $h local.get $key i32.load offset=8
    i32.const 0x7fff i32.const 0x7fffffff local.get $k i32.const 50 i32.eq select i32.and call $mix
    local.get $key i32.load offset=12 i32.const 2147483647 i32.and call $mix local.tee $h
    local.get $h i32.const 16 i32.shr_u i32.xor return
  end
  block $end loop $again
    local.get $i local.get $key call $len i32.ge_u br_if $end
    local.get $k i32.const 11 i32.eq if
      local.get $h local.get $key local.get $i call $vget call $hash call $mix local.set $h
    else local.get $k i32.const 12 i32.eq if
      local.get $h local.get $key local.get $i call $mkey call $hash call $mix
      local.get $key local.get $i call $mval call $hash call $mix local.set $h
    else
      local.get $h local.get $key call $ptr local.get $i i32.add i32.load8_u call $mix local.set $h
    end end
    local.get $i i32.const 1 i32.add local.set $i br $again
  end end
  local.get $h local.get $h i32.const 16 i32.shr_u i32.xor)
(func $bucket (param $m i32) (param $key i32) (result i32)
  local.get $m local.get $key local.get $key call $hash call $probe)
(func $probe (param $m i32) (param $key i32) (param $h i32) (result i32)
  (local $base i32) (local $mask i32) (local $p i32) (local $i i32)
  local.get $m local.get $m call $cap call $entry local.set $base
  local.get $m call $cap i32.const 2 i32.mul i32.const 1 i32.sub local.set $mask
  block $found loop $probe
    local.get $base local.get $mask local.get $h i32.and i32.const 2 i32.shl i32.add local.tee $p
    i32.load local.tee $i i32.eqz br_if $found
    local.get $m local.get $i i32.const 1 i32.sub call $mkey local.get $key call $eq br_if $found
    local.get $h i32.const 1 i32.add local.set $h br $probe
  end end
  local.get $p)
(func $mget (param $m i32) (param $key i32) (result i32)
  local.get $m call $len i32.eqz if i32.const 0 return end
  local.get $m local.get $key local.get $key call $hash call $mfind)
(func $mfind (param $m i32) (param $key i32) (param $h i32) (result i32)
  (local $i i32)
  local.get $m local.get $key local.get $h call $probe i32.load local.tee $i i32.eqz if i32.const 0 return end
  local.get $m local.get $i i32.const 1 i32.sub call $mval)
(func $mgrow (param $m i32) (param $last i32)
  (local $p i32) (local $cap i32) (local $i i32)
  ;; Round up to a power of two covering the last zero-based index.
  ;; Setting bit 1 ensures a minimum capacity of four.
  i32.const 1 i32.const 32 local.get $last i32.const 2 i32.or i32.clz i32.sub i32.shl local.set $cap
  local.get $cap i32.const 4 i32.shl call $alloc local.set $p
  local.get $p local.get $m call $ptr local.get $m call $len i32.const 3 i32.shl memory.copy
  local.get $m local.get $p i32.store offset=8
  local.get $m local.get $cap i32.store offset=16
  local.get $m local.get $cap call $entry i32.const 0 local.get $cap i32.const 3 i32.shl memory.fill
  block $end loop $again
    local.get $i local.get $m call $len i32.ge_u br_if $end
    local.get $m local.get $m local.get $i call $mkey call $bucket
    local.get $i i32.const 1 i32.add local.tee $i i32.store br $again
  end end)
;; Find or insert the key. The caller fills the value slot.
(func $mslot (param $m i32) (param $key i32) (result i32)
  (local $n i32) (local $p i32) (local $i i32) (local $h i32)
  local.get $key call $hash local.set $h
  local.get $m call $cap if
    local.get $m local.get $key local.get $h call $probe local.tee $p i32.load local.tee $i if
      local.get $m local.get $i i32.const 1 i32.sub call $entry i32.const 4 i32.add return
    end
  end
  local.get $m call $len local.tee $n local.get $m call $cap i32.eq if
    local.get $m local.get $n call $mgrow
    local.get $m local.get $key local.get $h call $probe local.set $p
  end
  ;; Only symbol keys can bind words. The low five hash bits are a
  ;; negative filter for $lookup, never an identity test.
  local.get $key call $kind i32.const 8 i32.eq if
    local.get $m local.get $m i32.load offset=20 i32.const 1 local.get $h i32.shl i32.or i32.store offset=20
  end
  local.get $p local.get $n i32.const 1 i32.add local.tee $i i32.store
  local.get $m local.get $i call $setLen
  local.get $m local.get $n call $entry local.tee $p local.get $key call $share i32.store
  local.get $p i32.const 4 i32.add)
(func $mset (param $m i32) (param $key i32) (param $value i32)
  local.get $m local.get $key call $mslot local.get $value call $share i32.store)
(func $mextend (param $to i32) (param $from i32)
  (local $i i32)
  block $end loop $again
    local.get $i local.get $from call $len i32.ge_u br_if $end
    local.get $to local.get $from local.get $i call $mkey
    local.get $from local.get $i call $mval call $mset
    local.get $i i32.const 1 i32.add local.set $i br $again
  end end)
(func $edit (param $f i32) (result i32)
  (local $out i32) (local $bytes i32)
  local.get $f i32.load offset=12 i32.eqz if local.get $f return end
  ;; Preserve the ring head or map index. Every stored reference is
  ;; already shared. Only stack snapshots need to mark references anew.
  local.get $f call $len i32.eqz if local.get $f call $kind call $empty return end
  ;; After repeated pops, avoid retaining a large ring for a short vector.
  local.get $f call $kind i32.const 11 i32.eq
  local.get $f call $len local.get $f call $cap i32.const 2 i32.shr_u i32.lt_u i32.and
  if local.get $f call $vclone return end
  local.get $f call $storage local.tee $bytes i32.const 24 i32.add call $alloc local.set $out
  local.get $out local.get $f i64.load i64.store
  local.get $out local.get $out i32.const 24 i32.add i64.extend_i32_u i64.store offset=8
  local.get $out local.get $f i64.load offset=16 i64.store offset=16
  local.get $out call $ptr local.get $f call $ptr local.get $bytes memory.copy
  local.get $out)
(func $concat (param $a i32) (param $b i32) (result i32)
  (local $out i32) (local $k i32)
  local.get $a call $kind local.tee $k i32.const 11 i32.lt_u if
    ;; Both Str + Str and Bin + Bin produce a fresh Str.
    call $buffer local.tee $out local.get $a call $append
    local.get $out local.get $b call $append
  else
    local.get $a call $edit local.set $out
    local.get $k i32.const 11 i32.eq if
      local.get $out local.get $b call $vextend
    else
      local.get $out local.get $b call $mextend
    end
  end
  local.get $out)
