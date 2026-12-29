;; Grids occupy contiguous, row-major ranges of the numeric field.
(func $gridDimension (result i32)
  (local $v f64) (local $n i32)
  call $popReal local.tee $v i32.trunc_sat_f64_u local.tee $n f64.convert_i32_u local.get $v f64.ne
  local.get $n i32.eqz i32.or if (@fail "expected positive grid dimensions") end
  local.get $n)

(func $gridRange (param $base f64) (param $cols i32) (param $rows i32) (result i32)
  ;; Check the product before narrowing it to a byte count.
  local.get $base local.get $cols f64.convert_i32_u local.get $rows f64.convert_i32_u f64.mul call $fieldRange)

(func $gridAddr (param $base i32) (param $index i32) (result i32)
  local.get $base local.get $index i32.const 3 i32.shl i32.add)

(func $gridWall (param $base i32) (param $index i32) (result i32)
  local.get $base local.get $index call $gridAddr f64.load f64.const 0 f64.ne)

;; Take one sample per cell length, excluding the two endpoints.
(func $gridLine (param $src i32) (param $cols i32) (param $rows i32) (param $size f64)
                (param $x f64) (param $y f64) (param $x2 f64) (param $y2 f64) (result i32)
  (local $dx f64) (local $dy f64) (local $steps f64) (local $i f64)
  (local $col i32) (local $row i32)
  local.get $x2 local.get $x f64.sub local.tee $dx local.get $dx f64.mul
  local.get $y2 local.get $y f64.sub local.tee $dy local.get $dy f64.mul
  f64.add f64.sqrt local.get $size f64.div f64.ceil local.set $steps
  ;; No segment in the grid can be longer than its width plus its height.
  local.get $size f64.const 0 f64.gt local.get $size f64.const inf f64.lt i32.and
  local.get $steps local.get $cols local.get $rows i32.add f64.convert_i32_u f64.le i32.and
  i32.eqz if (@fail "invalid grid line") i32.const 0 return end
  f64.const 1 local.set $i
  block $done loop $next
    local.get $i local.get $steps f64.ge br_if $done
    local.get $x local.get $dx local.get $i f64.mul local.get $steps f64.div f64.add
    local.get $size f64.div f64.floor i32.trunc_sat_f64_s local.tee $col local.get $cols i32.ge_u
    if i32.const 0 return end
    local.get $y local.get $dy local.get $i f64.mul local.get $steps f64.div f64.add
    local.get $size f64.div f64.floor i32.trunc_sat_f64_s local.tee $row local.get $rows i32.ge_u
    if i32.const 0 return end
    local.get $src local.get $row local.get $cols i32.mul local.get $col i32.add call $gridWall
    if i32.const 0 return end
    local.get $i f64.const 1 f64.add local.set $i br $next
  end end
  i32.const 1)

;; A shortcut must be clear through every cell between two centers. Compare
;; distances to the next grid edges in integer units. On a tie the segment
;; crosses a corner, so both adjacent cells must be clear as well.
(func $gridVisible (param $src i32) (param $cols i32) (param $p i32) (param $goal i32)
                   (param $limit i32) (result i32)
  (local $sx i32) (local $sy i32) (local $dx i32) (local $dy i32) (local $err i32)
  local.get $goal local.get $cols i32.rem_u local.get $p local.get $cols i32.rem_u i32.sub local.set $dx
  local.get $goal local.get $cols i32.div_u local.get $p local.get $cols i32.div_u i32.sub local.set $dy
  i32.const 1 local.set $sx
  local.get $cols local.set $sy
  local.get $dx i32.const 0 i32.lt_s if
    i32.const -1 local.set $sx i32.const 0 local.get $dx i32.sub local.set $dx
  end
  local.get $dy i32.const 0 i32.lt_s if
    i32.const 0 local.get $cols i32.sub local.set $sy i32.const 0 local.get $dy i32.sub local.set $dy
  end
  local.get $dx local.get $dy i32.add local.get $limit i32.gt_u if i32.const 0 return end
  local.get $dy local.get $dx i32.sub local.set $err
  loop $next
    local.get $err i32.eqz if
      local.get $src local.get $p local.get $sx i32.add call $gridWall
      local.get $src local.get $p local.get $sy i32.add call $gridWall i32.or if i32.const 0 return end
      local.get $p local.get $sx i32.add local.set $p
      local.get $dy i32.const 1 i32.shl local.set $err
    end
    local.get $err i32.const 0 i32.lt_s if
      local.get $p local.get $sx i32.add local.set $p
      local.get $err local.get $dy i32.const 1 i32.shl i32.add local.set $err
    else
      local.get $p local.get $sy i32.add local.set $p
      local.get $err local.get $dx i32.const 1 i32.shl i32.sub local.set $err
    end
    local.get $src local.get $p call $gridWall if i32.const 0 return end
    local.get $p local.get $goal i32.ne br_if $next
  end
  i32.const 1)

;; Claim a free cell once. Inherit the parent's waypoint if visible, otherwise
;; head to the parent itself. Each waypoint is strictly closer in BFS order.
(func $gridVisit (param $src i32) (param $dst i32) (param $cols i32) (param $limit i32) (param $tail i32)
                 (param $p i32) (param $q i32) (result i32)
  (local $out i32) (local $goal i32)
  local.get $dst local.get $q call $gridAddr local.tee $out f64.load f64.const -1 f64.ne
  if local.get $tail return end
  local.get $src local.get $q call $gridWall if local.get $tail return end
  local.get $dst local.get $p call $gridAddr f64.load i32.trunc_f64_u local.set $goal
  local.get $src local.get $cols local.get $q local.get $goal local.get $limit call $gridVisible
  if local.get $goal local.set $p end
  local.get $out local.get $p f64.convert_i32_u f64.store
  local.get $tail local.get $q i32.store
  local.get $tail i32.const 4 i32.add)

(func $gridFlood (param $src i32) (param $dst i32) (param $cols i32) (param $n i32) (param $start f64)
  (local $p i32) (local $col i32) (local $head i32) (local $tail i32) (local $i i32) (local $walls i32)
  (local $limit i32)
  local.get $start i32.trunc_sat_f64_u local.tee $p f64.convert_i32_u local.get $start f64.ne
  local.get $p local.get $n i32.ge_u i32.or if (@fail "invalid flood start") return end
  loop $init
    local.get $dst local.get $i call $gridAddr f64.const -1 f64.store
    local.get $walls local.get $src local.get $i call $gridWall i32.or local.set $walls
    local.get $i i32.const 1 i32.add local.tee $i local.get $n i32.lt_u br_if $init
  end
  local.get $walls i32.eqz if
    loop $clear
      local.get $dst local.get $i i32.const 1 i32.sub local.tee $i call $gridAddr local.get $start f64.store
      local.get $i br_if $clear
    end
    return
  end
  local.get $src local.get $p call $gridWall if return end
  local.get $dst local.get $p call $gridAddr local.get $start f64.store
  local.get $n i32.const 2 i32.shl call $alloc local.tee $head local.get $p i32.store
  local.get $head i32.const 4 i32.add local.set $tail
  ;; Cap total shortcut traversal at 2^26 edge crossings. Long narrow
  ;; corridors otherwise cost quadratic work within one VM instruction.
  i32.const 67108864 local.get $n i32.div_u local.set $limit
  ;; Breadth first, breaking ties in up, down, left, right order.
  loop $next
    local.get $head i32.load local.tee $p local.get $cols i32.rem_u local.set $col
    local.get $p local.get $cols i32.ge_u if
      local.get $src local.get $dst local.get $cols local.get $limit local.get $tail local.get $p
      local.get $p local.get $cols i32.sub call $gridVisit local.set $tail
    end
    local.get $p local.get $cols i32.add local.get $n i32.lt_u if
      local.get $src local.get $dst local.get $cols local.get $limit local.get $tail local.get $p
      local.get $p local.get $cols i32.add call $gridVisit local.set $tail
    end
    local.get $col if
      local.get $src local.get $dst local.get $cols local.get $limit local.get $tail local.get $p
      local.get $p i32.const 1 i32.sub call $gridVisit local.set $tail
    end
    local.get $col i32.const 1 i32.add local.get $cols i32.lt_u if
      local.get $src local.get $dst local.get $cols local.get $limit local.get $tail local.get $p
      local.get $p i32.const 1 i32.add call $gridVisit local.set $tail
    end
    local.get $head i32.const 4 i32.add local.tee $head local.get $tail i32.lt_u br_if $next
  end)

;; Resample one axis. A slice is a single value horizontally, a row vertically.
;; Sample at the centers of the denser grid. Multiple hits retain the maximum.
(func $gridAxis (param $src i32) (param $dst i32) (param $from i32) (param $to i32)
                (param $slice i32) (param $lines i32)
  (local $steps f64) (local $i f64) (local $a i32) (local $b i32) (local $previous i32)
  (local $end i32)
  local.get $from f64.convert_i32_u local.get $to f64.convert_i32_u f64.max local.set $steps
  local.get $slice i32.const 3 i32.shl local.set $slice
  loop $line
    f64.const 0.5 local.set $i
    loop $sample
      local.get $src local.get $i local.get $from f64.convert_i32_u f64.mul local.get $steps f64.div
      i32.trunc_sat_f64_u local.get $slice i32.mul i32.add local.set $a
      local.get $dst local.get $i local.get $to f64.convert_i32_u f64.mul local.get $steps f64.div
      i32.trunc_sat_f64_u local.get $slice i32.mul i32.add local.set $b
      local.get $b local.get $previous i32.ne if
        local.get $b local.tee $previous local.get $a local.get $slice memory.copy
      else
        local.get $b local.get $slice i32.add local.set $end
        loop $pool
          local.get $b local.get $b f64.load local.get $a f64.load f64.max f64.store
          local.get $a i32.const 8 i32.add local.set $a
          local.get $b i32.const 8 i32.add local.tee $b local.get $end i32.lt_u br_if $pool
        end
      end
      local.get $i f64.const 1 f64.add local.tee $i local.get $steps f64.lt br_if $sample
    end
    local.get $src local.get $from local.get $slice i32.mul i32.add local.set $src
    local.get $dst local.get $to local.get $slice i32.mul i32.add local.set $dst
    local.get $lines i32.const 1 i32.sub local.tee $lines br_if $line
  end)

(func $gridResize (param $src i32) (param $dst i32) (param $w i32) (param $h i32)
                  (param $cols i32) (param $rows i32)
  (local $tmp i32)
  local.get $h local.get $rows i32.eq if
    local.get $src local.get $dst local.get $w local.get $cols i32.const 1 local.get $h call $gridAxis return
  end
  local.get $w local.get $cols i32.eq if
    local.get $src local.get $dst local.get $h local.get $rows local.get $w i32.const 1 call $gridAxis return
  end
  ;; Choose the smaller intermediate grid. Even swapping a 1 x N grid to
  ;; N x 1 then takes linear work. Compare areas before narrowing to i32.
  local.get $cols f64.convert_i32_u local.get $h f64.convert_i32_u f64.mul
  local.get $w f64.convert_i32_u local.get $rows f64.convert_i32_u f64.mul f64.le if
    local.get $cols local.get $h i32.mul i32.const 3 i32.shl call $alloc local.set $tmp
    local.get $src local.get $tmp local.get $w local.get $cols i32.const 1 local.get $h call $gridAxis
    local.get $tmp local.get $dst local.get $h local.get $rows local.get $cols i32.const 1 call $gridAxis
  else
    local.get $w local.get $rows i32.mul i32.const 3 i32.shl call $alloc local.set $tmp
    local.get $src local.get $tmp local.get $h local.get $rows local.get $w i32.const 1 call $gridAxis
    local.get $tmp local.get $dst local.get $w local.get $cols i32.const 1 local.get $rows call $gridAxis
  end)

(func $grid (param $op i32)
  (local $src i32) (local $dst i32) (local $cols i32) (local $rows i32)
  (local $outBase f64) (local $w i32) (local $h i32) (local $start f64)
  (local $size f64) (local $x f64) (local $y f64) (local $x2 f64) (local $y2 f64)
  local.get $op i32.const 3 i32.ge_u if local.get $op call $gridQuery return end
  local.get $op i32.eqz if
    i32.const 8 call $need i32.eqz if return end
    call $popReal local.set $y2 call $popReal local.set $x2
    call $popReal local.set $y call $popReal local.set $x call $popReal local.set $size
  else
    local.get $op i32.const 1 i32.eq if
      i32.const 5 call $need i32.eqz if return end
      call $popReal local.set $outBase call $popReal local.set $start
    else
      i32.const 6 call $need i32.eqz if return end
      call $gridDimension local.set $h call $gridDimension local.set $w call $popReal local.set $outBase
    end
  end
  call $gridDimension local.set $rows call $gridDimension local.set $cols
  call $popReal local.get $cols local.get $rows call $gridRange local.set $src
  global.get $status if return end
  local.get $op i32.eqz if
    local.get $src local.get $cols local.get $rows local.get $size
    local.get $x local.get $y local.get $x2 local.get $y2 call $gridLine call $bool call $push return
  end
  local.get $op i32.const 1 i32.eq if local.get $cols local.set $w local.get $rows local.set $h end
  local.get $outBase local.get $w local.get $h call $gridRange local.set $dst
  global.get $status if return end
  local.get $src local.get $dst local.get $w local.get $h i32.mul call $gridAddr i32.lt_u
  local.get $dst local.get $src local.get $cols local.get $rows i32.mul call $gridAddr i32.lt_u i32.and
  if (@fail "grid ranges overlap") return end
  local.get $op i32.const 1 i32.eq if
    local.get $src local.get $dst local.get $cols local.get $cols local.get $rows i32.mul local.get $start call $gridFlood
  else
    local.get $src local.get $dst local.get $cols local.get $rows local.get $w local.get $h call $gridResize
  end)

;; Spatial queries share the same obstruction grid, coordinate system and
;; interior line test. Return zero for an occluded or out-of-bounds sample.
;; ray@  grid cols rows size x y angle distance values -- value
;; nearest-visible  grid cols rows size x y radius records count stride -- slot or -1
(func $gridQuery (param $op i32)
  (local $cols i32) (local $rows i32) (local $grid i32) (local $size f64)
  (local $x f64) (local $y f64) (local $x2 f64) (local $y2 f64)
  (local $angle f64) (local $distance f64) (local $col i32) (local $row i32) (local $sample f64)
  (local $base f64) (local $count f64) (local $stride i32) (local $p i32)
  (local $end i32) (local $best i32) (local $dx f64) (local $dy f64) (local $d2 f64)
  local.get $op i32.const 3 i32.eq if
    i32.const 10 call $need i32.eqz if return end
    call $gridDimension local.set $stride
    call $popReal local.set $count
    call $popReal local.set $base
    call $popReal local.set $distance
  else
    i32.const 9 call $need i32.eqz if return end
    call $popReal local.set $base
    call $popReal local.set $distance
    call $popReal local.set $angle
  end
  call $popReal local.set $y call $popReal local.set $x call $popReal local.set $size
  call $gridDimension local.set $rows call $gridDimension local.set $cols
  call $popReal local.get $cols local.get $rows call $gridRange local.set $grid
  global.get $status if return end
  local.get $size f64.const 0 f64.gt local.get $size f64.const inf f64.lt i32.and
  local.get $distance f64.const 0 f64.ge i32.and local.get $distance f64.const inf f64.lt i32.and
  local.get $x f64.abs f64.const inf f64.lt i32.and
  local.get $y f64.abs f64.const inf f64.lt i32.and
  local.get $angle f64.abs f64.const inf f64.lt i32.and
  i32.eqz if (@fail "invalid grid query") return end

  local.get $op i32.const 4 i32.eq if
    local.get $base local.get $cols local.get $rows call $gridRange local.set $p
    global.get $status if return end
    block $miss
      local.get $x local.get $distance local.get $angle call $cos f64.mul f64.add local.tee $x2
      local.get $size f64.div f64.floor i32.trunc_sat_f64_s local.tee $col local.get $cols i32.ge_u br_if $miss
      local.get $y local.get $distance local.get $angle call $sin f64.mul f64.add local.tee $y2
      local.get $size f64.div f64.floor i32.trunc_sat_f64_s local.tee $row local.get $rows i32.ge_u br_if $miss
      local.get $row local.get $cols i32.mul local.get $col i32.add local.set $col
      local.get $grid local.get $col call $gridWall br_if $miss
      local.get $p local.get $col call $gridAddr f64.load local.tee $sample f64.const 0 f64.eq br_if $miss
      local.get $grid local.get $cols local.get $rows local.get $size
      local.get $x local.get $y local.get $x2 local.get $y2 call $gridLine i32.eqz br_if $miss
      local.get $sample call $pushReal return
    end
    f64.const 0 call $pushReal return
  end

  ;; Each record starts with x,y. Preserve input order for equal distances.
  ;; Cap the worst case number of line samples per instruction as for flood!.
  local.get $stride i32.const 2 i32.lt_u
  local.get $count local.get $count f64.floor f64.ne i32.or
  local.get $count local.get $cols local.get $rows i32.add f64.convert_i32_u f64.mul
  f64.const 67108864 f64.gt i32.or if (@fail "invalid point table") return end
  local.get $base local.get $count local.get $stride f64.convert_i32_u f64.mul call $fieldRange local.set $p
  global.get $status if return end
  local.get $stride i32.const 3 i32.shl local.set $stride
  local.get $p local.get $count i32.trunc_f64_u local.get $stride i32.mul i32.add local.set $end
  local.get $distance local.get $distance f64.mul local.set $distance
  block $done loop $scan
    local.get $p local.get $end i32.ge_u br_if $done
    local.get $p f64.load local.tee $x2 local.get $x f64.sub local.tee $dx local.get $dx f64.mul
    local.get $p f64.load offset=8 local.tee $y2 local.get $y f64.sub local.tee $dy local.get $dy f64.mul
    f64.add local.tee $d2 local.get $distance f64.lt if
      local.get $grid local.get $cols local.get $rows local.get $size
      local.get $x local.get $y local.get $x2 local.get $y2 call $gridLine if
        local.get $d2 local.set $distance
        local.get $p local.set $best
      end
      global.get $status if return end
    end
    local.get $p local.get $stride i32.add local.set $p br $scan
  end end
  local.get $best i32.const 65536 i32.sub i32.const 3 i32.shr_u f64.convert_i32_u
  f64.const -1 local.get $best select call $pushReal)
