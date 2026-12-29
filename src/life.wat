(module
  (import "form" "memory" (memory 2 16384))
  (import "form" "alloc" (func $alloc (param i32) (result i32)))
  (import "form" "empty" (func $empty (param i32) (result i32)))
  (import "form" "parseJSON" (func $json (param i32 i32) (result i32)))
  (import "tally" "run" (func $tally (param i32 i32 i32 i32 i32) (result i32)))
  (import "transition" "run" (func $transition (param i32 i32 i32) (result i32)))
  (import "canvas" "present" (func $send (param i32 i32 i32 i32 i32 i32 i32 i32 i32)))

  ;; One input per turn between STORM's singletons and literal pool.
  ;; Idle turns never parse JSON or poll the host.
  (func (export "canvas-event") (param i32) (result i32)
    (local $size i32)
    i32.const 512 i32.load local.tee $size if
      i32.const 512 i32.const 0 i32.store
      i32.const 516 local.get $size call $json return
    end
    i32.const 1 call $empty)
  (func (export "yield-frame") (param i32) (result i32) i32.const -1)

  ;; Send cells and all counters together before reclaiming scratch space.
  (func $present (param $ptr i32) (param $count i32) (param $population i32) (param $base i32)
    local.get $ptr local.get $count local.get $population
    local.get $base i32.load offset=4 i32.load offset=8
    local.get $base i32.load offset=8 i32.load offset=8
    local.get $base i32.load offset=12 i32.load offset=8
    local.get $base i32.load offset=16 i32.load offset=8
    local.get $base i32.load offset=20 i32.load offset=8
    local.get $base i32.load offset=24 i32.load offset=8 call $send)

  ;; A host word may borrow memory past the allocation frontier until it
  ;; returns. Leave space for the 24-byte Bin header before the live indices.
  (func $start (result i32)
    i32.const 0 call $alloc i32.const 24 i32.add)
  (func $reserve (param $end i32)
    (local $pages i32)
    local.get $end i32.const 65535 i32.add i32.const 16 i32.shr_u local.tee $pages
    memory.size i32.gt_u if
      local.get $pages memory.size i32.sub memory.grow i32.const -1 i32.eq if unreachable end
    end)
  (func $finish (param $start i32) (param $end i32) (result i32)
    (local $bin i32) (local $size i32)
    i32.const 10 call $empty local.set $bin
    local.get $end local.get $start i32.sub local.tee $size if
      ;; Commit only the live bytes. The rest can immediately be reused.
      local.get $size call $alloc local.get $start i32.ne if unreachable end
      local.get $bin local.get $size i32.store offset=4
      local.get $bin local.get $start i32.store offset=8
      local.get $bin local.get $size i32.store offset=16
    end
    local.get $bin)

  ;; A STORM map stores pairs of pointers in insertion order. Each key
  ;; here is a U32 index, and its payload starts eight bytes into the Form.
  (func $key (param $entry i32) (result i32)
    (local $p i32)
    local.get $entry i32.load local.tee $p i32.load i32.const 17 i32.ne if unreachable end
    local.get $p i32.load offset=8)
  (func $binBytes (param $board i32) (result i32)
    local.get $board i32.load i32.const 10 i32.ne if unreachable end
    local.get $board i32.load offset=4 i32.const 3 i32.and if unreachable end
    local.get $board i32.load offset=4)

  ;; The compiled tally consumes a U32 vector with an eight-byte header.
  ;; Seeding and clearing produce maps. Playback produces packed boards.
  (func $vector (param $board i32) (param $dst i32) (result i32)
    (local $p i32) (local $n i32) (local $out i32) (local $end i32)
    local.get $board i32.load offset=8 local.set $p
    local.get $dst i32.const 8 i32.add local.set $out
    local.get $board i32.load i32.const 12 i32.eq if
      local.get $board i32.load offset=4 local.tee $n i32.const 2 i32.shl
      local.get $out i32.add local.tee $end call $reserve
      block $done loop $copy
        local.get $out local.get $end i32.ge_u br_if $done
        local.get $out local.get $p call $key i32.store
        local.get $out i32.const 4 i32.add local.set $out
        local.get $p i32.const 8 i32.add local.set $p
        br $copy
      end end
    else
      local.get $board call $binBytes local.set $n
      local.get $out local.get $n i32.add call $reserve
      local.get $out local.get $p local.get $n memory.copy
      local.get $n i32.const 2 i32.shr_u local.set $n
    end
    local.get $dst local.get $n i64.extend_i32_u i64.store
    local.get $n)

  ;; Two bits per score, for nine neighbor counts in each of two states.
  ;; Build the table once from the compiled Form rule, outside the GC heap.
  (global $rules (mut i64) (i64.const -1))
  (func $initRules
    (local $score i32) (local $bits i64)
    i32.const 18 local.set $score
    loop $next
      local.get $bits i64.const 2 i64.shl
      i32.const 0 i32.const 0 local.get $score i32.const 1 i32.sub local.tee $score
      call $transition i64.extend_i32_u i64.or local.set $bits
      local.get $score br_if $next
    end
    local.get $bits global.set $rules)

  ;; (board cols rows scale generation fps delay -- next-board)
  (func (export "life-step") (param $base i32) (result i32)
    (local $cols i32) (local $rows i32)
    (local $cells i32) (local $n i32) (local $area i32) (local $capacity i32)
    (local $map i32) (local $p i32) (local $end i32) (local $preview i32)
    (local $live i32) (local $visible i32) (local $index i32) (local $state i32)
    local.get $base i32.load offset=4 i32.load offset=8 local.set $cols
    local.get $base i32.load offset=8 i32.load offset=8 local.set $rows
    local.get $base i32.load call $start local.tee $cells call $vector local.tee $n i32.eqz if
      i32.const 0 i32.const 0 i32.const 0 local.get $base call $present
      i32.const 10 call $empty return
    end
    global.get $rules i64.const -1 i64.eq if call $initRules end
    ;; Round twice min(area, 9 * population) up to a power of two.
    local.get $cols local.get $rows i32.mul local.set $area
    local.get $n i32.const 9 i32.mul local.set $capacity
    local.get $area local.get $capacity i32.lt_u if local.get $area local.set $capacity end
    i32.const 1 i32.const 33 local.get $capacity i32.const 1 i32.sub i32.clz
    i32.sub i32.shl local.set $capacity

    ;; The output map has a length, capacity pairs and capacity buckets.
    local.get $cells i32.const 8 i32.add local.get $n i32.const 2 i32.shl i32.add local.set $map
    local.get $map i32.const 4 i32.add local.tee $p
    local.get $capacity i32.const 3 i32.shl i32.add local.tee $preview
    local.get $capacity i32.const 2 i32.shl i32.add call $reserve
    local.get $map local.get $capacity local.get $cells local.get $cols local.get $rows
    call $tally drop
    local.get $p local.get $map i32.load i32.const 0x7fffffff i32.and
    i32.const 3 i32.shl i32.add local.set $end

    ;; Consume pairs in order. Compact live indices behind the read cursor
    ;; and reuse the hash buckets for the preview copied by the browser.
    local.get $cells local.set $live
    block $done loop $pair
      local.get $p local.get $end i32.ge_u br_if $done
      global.get $rules local.get $p i32.load offset=4 i32.const 1 i32.shl
      i64.extend_i32_u i64.shr_u i32.wrap_i64 i32.const 3 i32.and local.tee $state if
        local.get $preview local.get $visible i32.const 2 i32.shl i32.add
        local.get $p i32.load local.tee $index i32.const 2 i32.shl local.get $state i32.or i32.store
        local.get $visible i32.const 1 i32.add local.set $visible
        local.get $state i32.const 1 i32.and if
          local.get $live local.get $index i32.store
          local.get $live i32.const 4 i32.add local.set $live
        end
      end
      local.get $p i32.const 8 i32.add local.set $p
      br $pair
    end end
    local.get $preview local.get $visible local.get $n local.get $base call $present
    local.get $cells local.get $live call $finish)

  ;; (board old-cols cols rows -- resized-board)
  (func (export "life-resize") (param $base i32) (result i32)
    (local $old i32) (local $cols i32) (local $rows i32) (local $board i32)
    (local $p i32) (local $end i32) (local $start i32) (local $out i32)
    (local $index i32) (local $x i32) (local $y i32)
    local.get $base i32.load offset=4 i32.load offset=8 local.set $old
    local.get $base i32.load offset=8 i32.load offset=8 local.set $cols
    local.get $base i32.load offset=12 i32.load offset=8 local.set $rows
    local.get $base i32.load local.tee $board i32.load offset=8 local.set $p
    local.get $p local.get $board call $binBytes i32.add local.set $end
    call $start local.tee $start local.tee $out local.get $board i32.load offset=4 i32.add call $reserve
    block $done loop $cell
      local.get $p local.get $end i32.ge_u br_if $done
      local.get $p i32.load local.tee $index local.get $old i32.rem_u local.tee $x local.get $cols i32.lt_u
      local.get $index local.get $old i32.div_u local.tee $y local.get $rows i32.lt_u i32.and if
        local.get $out local.get $y local.get $cols i32.mul local.get $x i32.add i32.store
        local.get $out i32.const 4 i32.add local.set $out
      end
      local.get $p i32.const 4 i32.add local.set $p
      br $cell
    end end
    local.get $start local.get $out call $finish)

  ;; (board stamp toggle? -- edited-board)
  (func (export "life-edit") (param $base i32) (result i32)
    (local $board i32) (local $stamp i32) (local $toggle i32) (local $size i32)
    (local $start i32) (local $out i32) (local $p i32) (local $end i32)
    (local $entry i32) (local $remaining i32) (local $index i32)
    local.get $base i32.load local.tee $board call $binBytes local.set $size
    local.get $base i32.load offset=4 local.tee $stamp i32.load i32.const 12 i32.ne if unreachable end
    local.get $base i32.load offset=8 i32.load offset=8 local.set $toggle
    local.get $stamp i32.load offset=8 local.set $entry
    local.get $stamp i32.load offset=4 local.set $remaining
    call $start local.tee $start local.get $size i32.add local.tee $end local.tee $out
    local.get $remaining i32.const 2 i32.shl i32.add call $reserve
    local.get $start local.get $board i32.load offset=8 local.get $size memory.copy
    block $done loop $mark
      local.get $remaining i32.eqz br_if $done
      local.get $entry call $key local.set $index
      ;; The stamp is a map, so its keys are already distinct. Compare
      ;; only to the original board, preserving the order of both inputs.
      local.get $start local.set $p
      block $found loop $search
        local.get $p local.get $end i32.ge_u if
          local.get $out local.get $index i32.store
          local.get $out i32.const 4 i32.add local.set $out
          br $found
        end
        local.get $p i32.load local.get $index i32.eq if
          local.get $toggle if
            local.get $end i32.const 4 i32.sub local.set $out
            local.get $p local.get $p i32.const 4 i32.add local.get $out local.get $p i32.sub memory.copy
            br $done
          end
          br $found
        end
        local.get $p i32.const 4 i32.add local.set $p
        br $search
      end end
      local.get $entry i32.const 8 i32.add local.set $entry
      local.get $remaining i32.const 1 i32.sub local.set $remaining
      br $mark
    end end
    local.get $start local.get $out call $finish)
)
