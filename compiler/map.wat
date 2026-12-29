;; Each output map stores its size, then $capacity insertion-ordered
;; (Str pointer or U32, U32) pairs, then $capacity buckets. Each occupied bucket
;; points to a pair. Input strings remain immutable throughout a run.
(func $mapIndex (param $map i32) (result i32)
  local.get $map i32.const 4 i32.add
  global.get $capacity i32.const 3 i32.shl i32.add)

;; Reuse the last probe across has, get and set on the same key.
;; Buckets never move. Reset the cache before reusing the input buffer.
(global $lastMap (mut i32) (i32.const 0))
(global $lastKey (mut i32) (i32.const 0))
(global $lastSlot (mut i32) (i32.const 0))
(func $emptyMap (result i32)
  i32.const 0 global.set $lastSlot
  global.get $out i32.const 0 i32.store
  global.get $out call $mapIndex i32.const 0
  global.get $capacity i32.const 2 i32.shl memory.fill
  global.get $out)

;; No Wasm32 map can have 2^31 entries. Mark numeric keys in the high bit
;; only when returning the map, keeping ordinary updates free of tagging.
(func $markU32Keys (param $map i32) (result i32)
  local.get $map local.get $map i32.load i32.const 0x80000000 i32.or i32.store
  local.get $map)

(func $sameKey (param $a i32) (param $b i32) (result i32)
  (local $n i32)
  local.get $a local.get $b i32.eq if i32.const 1 return end
  local.get $a i32.load local.tee $n local.get $b i32.load i32.ne
  if i32.const 0 return end
  loop $bytes
    local.get $n i32.eqz if i32.const 1 return end
    local.get $n i32.const 1 i32.sub local.set $n
    local.get $a local.get $n i32.add i32.load8_u offset=4
    local.get $b local.get $n i32.add i32.load8_u offset=4
    i32.eq br_if $bytes
  end
  i32.const 0)

;; Return the address of the matching pair, or zero. On a miss with room
;; to insert, $lastSlot points to the first free bucket along the probe.
(func $find (param $map i32) (param $key i32) (param $numeric i32) (result i32)
  (local $hash i32) (local $i i32) (local $n i32) (local $base i32)
  (local $slot i32) (local $pair i32)
  local.get $map global.get $lastMap i32.eq local.get $key global.get $lastKey i32.eq i32.and if
    global.get $lastSlot if global.get $lastSlot i32.load return end
  end
  local.get $numeric if
    ;; Take the high bits of the product to spread power-of-two strides.
    local.get $key i32.const 0x9e3779b9 i32.mul
    global.get $capacity i32.const 1 i32.sub i32.clz i32.shr_u local.set $hash
  else
    i32.const 2166136261 local.set $hash
    local.get $key i32.load local.set $n
    block $hashed loop $bytes
      local.get $i local.get $n i32.eq br_if $hashed
      local.get $hash local.get $key local.get $i i32.add i32.load8_u offset=4
      i32.xor i32.const 16777619 i32.mul local.set $hash
      local.get $i i32.const 1 i32.add local.set $i br $bytes
    end end
  end
  local.get $map call $mapIndex local.set $base
  global.get $capacity local.set $n
  block $found loop $probe
    local.get $base local.get $hash global.get $capacity i32.const 1 i32.sub
    i32.and i32.const 2 i32.shl i32.add local.tee $slot
    i32.load local.tee $pair i32.eqz br_if $found
    local.get $pair i32.load local.get $key local.get $numeric
    if (param i32 i32) (result i32) i32.eq else call $sameKey end br_if $found
    local.get $hash i32.const 1 i32.add local.set $hash
    local.get $n i32.const 1 i32.sub local.tee $n br_if $probe
    i32.const 0 return
  end end
  local.get $map global.set $lastMap
  local.get $key global.set $lastKey
  local.get $slot global.set $lastSlot
  local.get $pair)

(func $has (param $map i32) (param $key i32) (param $numeric i32) (result i32)
  local.get $map local.get $key local.get $numeric call $find i32.const 0 i32.ne)

(func $get (param $map i32) (param $key i32) (param $numeric i32) (result i32)
  (local $pair i32)
  local.get $map local.get $key local.get $numeric call $find local.tee $pair i32.eqz if unreachable end
  local.get $pair i32.load offset=4)

(func $insert (param $map i32) (param $key i32) (result i32)
  (local $pair i32) (local $n i32)
  local.get $map i32.load local.tee $n global.get $capacity i32.ge_u if
    ;; Mark an exhausted builder so the host can distinguish it from a bad key.
    local.get $map i32.const -1 i32.store unreachable
  end
  local.get $map i32.const 4 i32.add local.get $n i32.const 3 i32.shl i32.add local.set $pair
  global.get $lastSlot local.get $pair i32.store
  local.get $pair local.get $key i32.store
  local.get $map local.get $n i32.const 1 i32.add i32.store
  local.get $pair)

(func $set (param $map i32) (param $key i32) (param $numeric i32) (param $value i32) (result i32)
  (local $pair i32)
  local.get $map local.get $key local.get $numeric call $find local.tee $pair i32.eqz if
    local.get $map local.get $key call $insert local.set $pair
  end
  local.get $pair local.get $value i32.store offset=4
  local.get $map)

(func $accumulate (param $map i32) (param $key i32) (param $numeric i32)
    (param $delta i32) (param $default i32) (result i32)
  (local $pair i32)
  local.get $map local.get $key local.get $numeric call $find local.tee $pair if
    local.get $pair i32.load offset=4 local.set $default
  else
    local.get $map local.get $key call $insert local.set $pair
  end
  local.get $pair local.get $default local.get $delta i32.add i32.store offset=4
  local.get $map)

;; Pairs keep their order and input string pointers. Every occupied
;; bucket, however, must point to a pair in the new map.
(func $copyMap (param $src i32) (result i32)
  (local $i i32) (local $pair i32) (local $slot i32)
  i32.const 0 global.set $lastSlot
  global.get $out local.get $src local.get $src i32.load
    i32.const 3 i32.shl i32.const 4 i32.add memory.copy
  local.get $src call $mapIndex local.set $slot
  loop $more
    local.get $slot local.get $i i32.add i32.load local.tee $pair if
      local.get $pair local.get $src i32.sub global.get $out i32.add local.set $pair
    end
    global.get $out call $mapIndex local.get $i i32.add local.get $pair i32.store
    local.get $i i32.const 4 i32.add local.tee $i global.get $capacity i32.const 2 i32.shl i32.lt_u br_if $more
  end
  global.get $out)
