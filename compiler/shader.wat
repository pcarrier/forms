;; Shader target. The host bindings use the same numbering as the STORM
;; picture environment. Coordinate words refer directly to shade parameters.
(global $shading (mut i32) (i32.const 0))
(func $shaderOp (param $op i32)
  (local $v i32) (local $a i32)
  local.get $op i32.const 130 i32.le_u local.get $op i32.const 152 i32.eq i32.or if
    i32.const 48 i32.const 3 local.get $op i32.const 128 i32.sub
    local.get $op i32.const 152 i32.eq select i64.extend_i32_u call $num call $push return
  end
  local.get $op i32.const 139 i32.sub i32.const 12 i32.lt_u if
    ;; Concert updates just the signal block in memory between frames.
    i32.const 0x41 call $emit i64.const 0 call $sleb
    i32.const 0x2b call $emit i32.const 3 call $emit
    global.get $body local.get $op i32.const 139 i32.sub i32.const 3 i32.shl call $uleb
    i32.const 48 call $produce return
  end
  call $pop local.tee $v i32.const 48 call $is i32.eqz if return end
  local.get $op i32.const 133 i32.eq if
    call $pop local.tee $a i32.const 48 call $is i32.eqz if return end
    local.get $a call $loadLocal
  end
  local.get $v call $loadLocal
  block $done
    local.get $op i32.const 131 i32.eq if global.get $shader_sin call $invoke br $done end
    local.get $op i32.const 132 i32.eq if global.get $shader_cos call $invoke br $done end
    local.get $op i32.const 133 i32.eq if global.get $shader_atan2 call $invoke br $done end
    local.get $op i32.const 134 i32.eq if i32.const 0x9f call $emit br $done end
    local.get $op i32.const 135 i32.eq if i32.const 0x99 call $emit br $done end
    local.get $op i32.const 136 i32.eq if i32.const 0x9c call $emit br $done end
    local.get $op i32.const 137 i32.eq if global.get $shader_log call $invoke br $done end
    local.get $op i32.const 151 i32.eq if global.get $shader_spectrum call $invoke br $done end
    (@fail "unknown shader binding") return
  end
  i32.const 48 call $produce)

(func (export "shader") (param $src i32) (param $size i32) (result i32)
  (local $v i32) (local $i i32)
  i32.const 1 global.set $shading
  loop $arguments
    global.get $params i32.const 0x7c call $byte
    global.get $params call $len i32.const 4 i32.lt_u br_if $arguments
  end
  (@text "{ x %128 y %129 t %130 sin %131 cos %132 atan2 %133 sqrt %134 abs %135 floor %136 log %137 }")
  local.tee $v call $ptr local.get $v call $len call $parse i32.const 0 call $vget call $scope
  local.get $src local.get $size call $parse local.set $v
  global.get $storElided if (@fail "elided source") end
  local.get $v call $sequence
  global.get $status if i32.const 0 return end
  global.get $data call $len i32.const 3 i32.ne if
    (@fail "Leave three #f64 channels per pixel.") i32.const 0 return
  end
  loop $channels
    local.get $i call $slot i32.load local.tee $v i32.const 48 call $is i32.eqz if i32.const 0 return end
    local.get $v call $loadLocal
    local.get $i i32.const 1 i32.add local.tee $i i32.const 3 i32.lt_u br_if $channels
  end
  global.get $shader_color call $invoke
  i32.const 0x0b call $emit
  call $shaderModule)
