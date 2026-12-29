;; Copy live Forms into a contiguous scratch area above the allocation
;; frontier. All rewritten pointers refer to their final addresses, so
;; one memory.copy slides the compacted heap back to the first free page.
;; Only the stacks, current fault, and I/O buffers survive an advance step.
(global $relocation (mut i32) (i32.const 0))

(func $setHeapLimit
  (local $extra i32)
  ;; Give small heaps 1.5 MiB plus their current size for transient work.
  ;; Cap that allowance at the old 4 MiB so large heaps never collect later.
  global.get $heap i32.const 2 i32.mul
  global.get $heap i32.const 1572864 i32.add local.tee $extra
  i32.const 4194304 local.get $extra i32.const 4194304 i32.lt_u select
  i32.add global.set $limit)
(func $headerSize (param $k i32) (result i32)
  i32.const 24 i32.const 16 local.get $k i32.const 8 i32.sub i32.const 4 i32.le_u select)
(func $storage (param $f i32) (result i32)
  (local $k i32)
  local.get $f call $kind local.tee $k i32.const 8 i32.sub i32.const 4 i32.gt_u
  if i32.const 0 return end
  local.get $k i32.const 11 i32.eq if local.get $f call $cap i32.const 2 i32.shl return end
  local.get $k i32.const 12 i32.eq if local.get $f call $cap i32.const 4 i32.shl return end
  ;; Interned symbols never grow. Their old capacity slot holds the hash.
  local.get $f call $len local.get $f call $cap local.get $k i32.const 8 i32.eq select
  i32.const 7 i32.add i32.const -8 i32.and)
(func $copy (param $f i32) (result i32)
  (local $p i32) (local $dest i32) (local $bytes i32) (local $header i32)
  ;; Absence and shared immutable values in page zero stay put.
  local.get $f i32.const 65536 i32.lt_u if local.get $f return end
  local.get $f call $kind i32.const -1 i32.eq if local.get $f i32.load offset=4 return end
  ;; Drop excess capacity of empty containers after a large transient batch.
  local.get $f call $kind i32.const 9 i32.sub i32.const 3 i32.le_u
  local.get $f call $len i32.eqz i32.and if
    local.get $f i32.const 0 i32.store offset=8
    local.get $f i64.const 0 i64.store offset=16
  end
  local.get $f call $kind call $headerSize local.set $header
  local.get $f call $storage local.tee $bytes local.get $header i32.add call $alloc local.tee $p
  global.get $relocation i32.sub local.set $dest
  local.get $p local.get $f local.get $header memory.copy
  local.get $bytes if
    local.get $p local.get $header i32.add local.get $f call $ptr local.get $bytes memory.copy
    local.get $p local.get $p local.get $header i32.add i32.store offset=8
  end
  ;; Leave a forwarding address. Aliases, including saved contexts, retain identity.
  local.get $f i32.const -1 i32.store
  local.get $f local.get $dest i32.store offset=4
  local.get $dest)
(func $fix (param $addr i32)
  local.get $addr local.get $addr i32.load call $copy i32.store)
(func $trace (param $p i32) (param $k i32)
  (local $i i32) (local $entry i32)
  local.get $k i32.eqz if
    local.get $p i32.const 4 i32.add call $fix return
  end
  local.get $k i32.const 8 i32.sub i32.const 4 i32.gt_u if return end
  local.get $k i32.const 11 i32.ge_u if
    block $end loop $scan
      local.get $i local.get $p call $len i32.ge_u br_if $end
      local.get $k i32.const 11 i32.eq if
        local.get $p local.get $i call $vaddr call $fix
      else
        local.get $p local.get $i call $entry local.tee $entry call $fix
        local.get $entry i32.const 4 i32.add call $fix
      end
      local.get $i i32.const 1 i32.add local.set $i br $scan
    end end
  end
  local.get $p call $len if
    local.get $p local.get $p call $ptr global.get $relocation i32.sub i32.store offset=8
  end)
(func $collect (export "collect")
  (local $p i32) (local $start i32) (local $k i32) (local $names i32) (local $count i32)
  global.get $heap local.tee $start local.tee $p i32.const 65536 i32.sub global.set $relocation
  global.get $data call $copy global.set $data
  global.get $stream call $copy global.set $stream
  global.get $contexts call $copy global.set $contexts
  global.get $faultMsg call $copy global.set $faultMsg
  global.get $commands call $copy global.set $commands
  global.get $ioContexts call $copy global.set $ioContexts
  global.get $callContexts call $copy global.set $callContexts
  block $end loop $scan
    local.get $p global.get $heap i32.ge_u br_if $end
    ;; Neither the intern table nor cached bindings are roots. Link the
    ;; surviving names using their future addresses until the heap has moved.
    local.get $p call $kind local.tee $k i32.const 8 i32.eq if
      local.get $p i32.const 0 i32.store offset=12
      local.get $p local.get $names i32.store offset=20
      local.get $p global.get $relocation i32.sub local.set $names
      local.get $count i32.const 1 i32.add local.set $count
    end
    local.get $p local.get $k call $trace
    local.get $p local.get $k call $headerSize i32.add local.get $p call $storage i32.add local.set $p
    br $scan
  end end
  i32.const 65536 local.get $start local.get $p local.get $start i32.sub memory.copy
  local.get $p global.get $relocation i32.sub global.set $heap
  call $vec global.set $shadow
  call $map global.set $symbols
  ;; Reserve once so intermediate tables don't survive the collection.
  local.get $count if
    global.get $symbols local.get $count i32.const 1 i32.sub call $mgrow
    loop $intern
      local.get $names local.tee $p i32.load offset=20 local.set $names
      local.get $p i32.const 0 i32.store offset=20
      global.get $symbols local.get $p call $mslot drop
      local.get $names br_if $intern
    end
  end
  call $setHeapLimit)
(func $checkHeap
  global.get $heap global.get $limit i32.ge_u if call $collect end)
