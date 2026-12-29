;; A vector starts with its U32 length and four bytes of padding.
;; Inputs contain F64s or string pointers. The output contains F64s.
(func $checkIndex (param $vec i32) (param $i i32)
  local.get $i local.get $vec i32.load i32.ge_u if unreachable end)

(func $getFloat (param $vec i32) (param $i i32) (result f64)
  local.get $vec local.get $i call $checkIndex
  local.get $vec local.get $i i32.const 3 i32.shl i32.add f64.load offset=8)

(func $getString (param $vec i32) (param $i i32) (result i32)
  local.get $vec local.get $i call $checkIndex
  local.get $vec local.get $i i32.const 2 i32.shl i32.add i32.load offset=8)

(func $emptyVector (result i32)
  global.get $out i64.const 0 i64.store
  global.get $out)

(func $append (param $vec i32) (param $value f64) (result i32)
  (local $n i32)
  local.get $vec i32.load local.tee $n global.get $capacity i32.ge_u if unreachable end
  local.get $vec local.get $n i32.const 3 i32.shl i32.add local.get $value f64.store offset=8
  local.get $vec local.get $n i32.const 1 i32.add i32.store
  local.get $vec)
