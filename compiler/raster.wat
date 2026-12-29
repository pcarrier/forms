;; The generated pixel function is the last definition. The build retains
;; the module prefix and the compiler supplies that function's body.
(import "math" "sin" (func $sin (param f64) (result f64)))
(import "math" "cos" (func $cos (param f64) (result f64)))
(import "math" "atan2" (func $atan2 (param f64 f64) (result f64)))
(import "math" "log" (func $log (param f64) (result f64)))
(memory (export "memory") 1)

;; Memory holds twelve F64 music signals, 128 F64 bins, then RGBA pixels.
(func $spectrum (param $x f64) (result f64)
  local.get $x local.get $x f64.ne if f64.const 0 return end
  local.get $x f64.const 128 f64.mul f64.const 127 f64.min i32.trunc_sat_f64_u
  i32.const 3 i32.shl f64.load offset=96)

;; Match Uint8ClampedArray, including round-to-nearest-even at half units.
(func $channel (param $x f64) (result i32)
  local.get $x f64.abs f64.const inf f64.lt i32.eqz if unreachable end
  local.get $x f64.const 255 f64.mul f64.const 255 f64.min f64.nearest i32.trunc_sat_f64_u)
(func $color (param $r f64) (param $g f64) (param $b f64) (result i32)
  i32.const 0xff000000
  local.get $b call $channel i32.const 16 i32.shl i32.or
  local.get $g call $channel i32.const 8 i32.shl i32.or
  local.get $r call $channel i32.or)

;; Compute coordinates at pixel centers. Keep one call per strip of rows
;; across the JS boundary even for native-resolution screenshots.
(func (export "run") (param $width i32) (param $height i32) (param $time f64)
                     (param $row i32) (param $end i32)
  (local $column i32) (local $dst i32)
  (local $w f64) (local $h f64) (local $y f64) (local $x f64)
  local.get $width f64.convert_i32_u local.set $w
  local.get $height f64.convert_i32_u local.set $h
  local.get $row local.get $width i32.mul i32.const 2 i32.shl local.set $dst
  block $done loop $rows
    local.get $row local.get $end i32.ge_u br_if $done
    local.get $h local.get $row i32.const 1 i32.shl f64.convert_i32_u f64.sub
    f64.const 1 f64.sub local.get $h f64.div local.set $y
    i32.const 0 local.set $column
    loop $columns
      local.get $dst
      local.get $column i32.const 1 i32.shl i32.const 1 i32.add f64.convert_i32_u local.tee $x
      local.get $w f64.sub local.get $h f64.div
      local.get $y local.get $time
      local.get $x f64.const 0.5 f64.mul local.get $w f64.div
      call $shade i32.store offset=1120
      local.get $dst i32.const 4 i32.add local.set $dst
      local.get $column i32.const 1 i32.add local.tee $column local.get $width i32.lt_u br_if $columns
    end
    local.get $row i32.const 1 i32.add local.set $row br $rows
  end end)
(func $shade (param f64 f64 f64 f64) (result i32) unreachable)
