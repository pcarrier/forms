;; Write a WebAssembly binary. The generated function takes two output
;; parameters (address, capacity), then one argument per declared input.
;; A scalar descriptor stores the index of its Wasm local in the payload.
(global $body (mut i32) (i32.const 0))
(global $params (mut i32) (i32.const 0))
(global $locals (mut i32) (i32.const 0))
(global $resultKind (export "resultKind") (mut i32) (i32.const 0))
(global $resultKinds (export "resultKinds") (mut i32) (i32.const 0))
(global $helperCount (mut i32) (i32.const 0))

(func $uleb (param $dst i32) (param $n i32)
  loop $more
    local.get $n i32.const 128 i32.lt_u if
      local.get $dst local.get $n call $byte return
    end
    local.get $dst local.get $n i32.const 128 i32.or call $byte
    local.get $n i32.const 7 i32.shr_u local.set $n br $more
  end)
(func $emit (param $op i32)
  global.get $body local.get $op call $byte)
(func $indexed (param $op i32) (param $index i32)
  local.get $op call $emit global.get $body local.get $index call $uleb)
(func $invoke (param $index i32)
  ;; Helper bodies follow their dependencies in the typed template.
  local.get $index global.get $helperCount i32.ge_u if
    local.get $index i32.const 1 i32.add global.set $helperCount
  end
  i32.const 0x10 local.get $index call $indexed)
(func $sleb (param $n i64)
  loop $more
    local.get $n i64.const 64 i64.add i64.const 128 i64.lt_u if
      local.get $n i32.wrap_i64 i32.const 127 i32.and call $emit return
    end
    local.get $n i32.wrap_i64 i32.const 128 i32.or call $emit
    local.get $n i64.const 7 i64.shr_s local.set $n br $more
  end)

(func $wasmType (param $k i32) (result i32)
  local.get $k i32.const 48 i32.eq local.get $k i32.const 50 i32.eq i32.or if i32.const 0x7c return end
  local.get $k i32.const 49 i32.eq if i32.const 0x7d return end
  local.get $k i32.const 16 i32.eq local.get $k i32.const 32 i32.eq i32.or
  if i32.const 0x7e return end
  i32.const 0x7f)
(func $loadLocal (param $x i32)
  local.get $x call $staticOnly if (@fail "expected a runtime value") return end
  ;; Only emit a literal when the generated program actually consumes it.
  ;; Literal depths used by pick/roll therefore disappear completely.
  local.get $x call $kind i32.const 11 i32.sub i32.const 1 i32.le_u if
    (@fail "expected a runtime value") return
  end
  local.get $x call $child if local.get $x call $child call $constant return end
  i32.const 0x20 local.get $x call $bits i32.wrap_i64 call $indexed)
(func $saveLocal (param $x i32)
  i32.const 0x21 local.get $x call $bits i32.wrap_i64 call $indexed)
(func $capture (param $k i32) (result i32)
  (local $x i32)
  local.get $k global.get $params call $len global.get $locals call $len i32.const 1 i32.shr_u
  i32.add i64.extend_i32_u call $num local.tee $x call $saveLocal
  global.get $locals i32.const 1 call $byte
  global.get $locals local.get $k call $wasmType call $byte
  local.get $x)
(func $produce (param $k i32)
  local.get $k i32.const 50 i32.eq if call $roundHalf end
  local.get $k call $capture call $push)
(func $literal (param $v i32)
  (local $slot i32)
  local.get $v call $kind i64.const 0 call $num local.tee $slot local.get $v i32.store offset=4
  local.get $slot call $push)
(func $constant (param $v i32)
  (local $k i32) (local $t i32)
  local.get $v call $kind i32.const 50 i32.eq if
    i32.const 48 local.get $v call $numReal call $numFloat local.set $v
  end
  local.get $v call $kind local.tee $k call $wasmType local.set $t
  i32.const 0xc0 local.get $t i32.sub call $emit ;; i32.const through f64.const
  local.get $t i32.const 0x7e i32.ge_u if
    local.get $t i32.const 0x7e i32.eq if
      local.get $v call $bits call $sleb
    else
      local.get $v call $numWord i32.wrap_i64 i64.extend_i32_s call $sleb
    end
  else
    global.get $body local.get $v i32.const 8 i32.add
    i32.const 8 i32.const 4 local.get $k i32.const 48 i32.eq select call $write
  end)

(func $sized (param $out i32) (param $src i32)
  local.get $out local.get $src call $len call $uleb
  local.get $out local.get $src call $append)
(func $section (param $out i32) (param $id i32) (param $src i32)
  local.get $out local.get $id call $byte
  local.get $out local.get $src call $sized)

(data (i32.const 512) "\00asm\01\00\00\00")
(data (i32.const 520) "\02\06memory\02\00\03run\00")
(data (i32.const 538) "\20\01\24") ;; local.get 1, global.set
(func $functionBody (result i32)
  global.get $locals global.get $body global.get $privateCalls global.get $output call $packBody)

(func $packBody (param $locals i32) (param $body i32) (param $calls i32) (param $init i32) (result i32)
  (local $function i32)
  call $buffer local.tee $function local.get $locals call $len i32.const 1 i32.shr_u call $uleb
  local.get $function local.get $locals call $append
  local.get $init if
    local.get $function i32.const 538 i32.const 3 call $write
    local.get $function global.get $idxCapacity call $uleb
  end
  local.get $function local.get $body local.get $calls call $writeBody
  local.get $function)

;; form.signature v1: (input kind, UTF-8 name, NUL)*, zero, result kinds.
;; Input names are symbols and kind zero is never a typed input.
(func $signatureSection (param $out i32)
  (local $s i32) (local $i i32)
  call $buffer local.tee $s (@text "form.signature") call $sized
  local.get $s i32.const 1 call $byte
  block $end loop $more
    local.get $i global.get $inputs call $len i32.ge_u br_if $end
    local.get $s global.get $inputs local.get $i call $mval call $kind call $byte
    local.get $s global.get $inputs local.get $i call $mkey call $append
    local.get $s i32.const 0 call $byte
    local.get $i i32.const 1 i32.add local.set $i br $more
  end end
  local.get $s i32.const 0 call $byte
  local.get $s global.get $resultKinds call $append
  local.get $out i32.const 0 local.get $s call $section)

(func $moduleBytes (param $types i32) (result i32)
  (local $out i32) (local $s i32) (local $runType i32)
  global.get $helperCount if global.get $nTypes local.set $runType end
  i32.const 512 i32.const 8 call $str local.set $out
  call $buffer local.tee $s local.get $runType global.get $privateCount i32.add i32.const 1 i32.add call $uleb
  local.get $runType if local.get $s call $copyTypes end
  local.get $s i32.const 0x60 call $byte
  local.get $s global.get $params call $sized
  local.get $s local.get $types call $sized
  local.get $s global.get $privateTypes call $append
  local.get $out i32.const 1 local.get $s call $section

  call $buffer local.tee $s global.get $helperCount global.get $privateCount i32.add i32.const 1 i32.add call $uleb
  local.get $s call $copyFunctions
  local.get $s local.get $runType call $uleb
  local.get $s local.get $runType i32.const 0 call $writePrivate
  local.get $out i32.const 3 local.get $s call $section
  local.get $out call $copyMemory
  global.get $output if local.get $out call $copyGlobals end
  i32.const 520 i32.const 15 call $str local.tee $s global.get $helperCount call $uleb
  local.get $out i32.const 7 local.get $s call $section

  call $buffer local.tee $s global.get $helperCount global.get $privateCount i32.add i32.const 1 i32.add call $uleb
  local.get $s call $copyCode
  local.get $s call $functionBody call $sized
  local.get $s local.get $runType i32.const 1 call $writePrivate
  local.get $out i32.const 10 local.get $s call $section
  ;; Even a program returning a scalar may have built a temporary map.
  global.get $output if
    call $buffer local.tee $s (@text "form.scratch") call $sized
    local.get $s global.get $output call $append
    local.get $out i32.const 0 local.get $s call $section
  end
  local.get $out call $signatureSection
  local.get $out)
