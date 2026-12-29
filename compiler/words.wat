;; STORK's def reads two forms from the instruction stream. Unlike a call
;; to an ordinary word, neither the name nor the value is evaluated.
(global $defName (mut i32) (i32.const 0))
(global $eachIndexWord (mut i32) (i32.const 0))
(global $doWhileWord (mut i32) (i32.const 0))
(global $indexScope (mut i32) (i32.const 0))

(global $getOrName (mut i32) (i32.const 0))
(global $plusName (mut i32) (i32.const 0))
(global $setName (mut i32) (i32.const 0))

;; When both lookups refer to the same map and key, combine the read and
;; write in m k delta m k default get-or + set into one table probe.
(func $accumulation (param $forms i32) (param $i i32) (result i32)
  (local $base i32) (local $default i32)
  local.get $i i32.const 2 i32.add local.get $forms call $len i32.ge_u if i32.const 0 return end
  local.get $forms local.get $i i32.const 1 i32.add call $vget global.get $plusName i32.ne
  local.get $forms local.get $i i32.const 2 i32.add call $vget global.get $setName i32.ne i32.or
  global.get $data call $len i32.const 6 i32.lt_u i32.or if i32.const 0 return end
  global.get $data call $len i32.const 6 i32.sub call $slot local.set $base
  local.get $base i32.load call $kind i32.const 63 i32.ne
  local.get $base i32.load local.get $base i32.load offset=12 i32.ne i32.or
  local.get $base i32.load offset=4 local.get $base i32.load offset=16 i32.ne i32.or
  local.get $base i32.load offset=8 call $kind i32.const 17 i32.ne i32.or
  local.get $base i32.load offset=20 call $kind i32.const 17 i32.ne i32.or
  if i32.const 0 return end
  call $pop local.set $default call $pop drop call $pop drop
  i32.const 30 local.get $default call $collection
  i32.const 1)

;; A spelling alone must never trigger STORK lowering in a bare program.
(func $libraryName (param $name i32) (result i32)
  global.get $bootstrapSize if (result i32) local.get $name call $sym else i32.const 0 end)

(func $resetWords
  call $resetQuotes
  (@text "get-or") call $libraryName global.set $getOrName
  (@text "+") call $libraryName global.set $plusName
  (@text "set") call $libraryName global.set $setName
  ;; A fresh top-level dictionary keeps definitions separate from STORK.
  global.get $contexts call $map call $venqueue
  (@text "def") call $libraryName global.set $defName
  global.get $stork (@text "each-index") call $sym call $mget global.set $eachIndexWord
  global.get $stork (@text "do-while") call $sym call $mget global.set $doWhileWord
  i32.const 0 global.set $indexScope)

(func $define (param $forms i32) (param $i i32) (param $depth i32)
  (local $name i32) (local $scope i32)
  local.get $i i32.const 2 i32.add local.get $forms call $len i32.ge_u if
    (@fail "def needs a name and a value") return
  end
  ;; Definitions in a branch or loop may only change a scope entered
  ;; inside that quotation. Otherwise a conditional write could escape.
  global.get $active call $len i32.const 1 i32.gt_u
  global.get $contexts call $len local.get $depth i32.eq i32.and if
    (@fail "cannot define in caller scope") return
  end
  local.get $forms local.get $i i32.const 1 i32.add call $vget local.tee $name call $checkName
  global.get $status if return end
  ;; Copy on write. The literal map may be entered again at another call.
  global.get $contexts call $vpop call $edit local.tee $scope
  local.get $name local.get $forms local.get $i i32.const 2 i32.add call $vget call $mset
  global.get $contexts local.get $scope call $venqueue)

;; The index and limit are independent of the stack carried around the
;; loop. The quotation sees all three bindings from STORK's each-index.
(func $eachIndex
  (local $body i32) (local $limit i32) (local $index i32) (local $start i32) (local $outer i32)
  call $pop local.tee $body i32.const 11 call $is i32.eqz if return end
  call $pop local.tee $limit i32.const 17 call $is i32.eqz if return end
  global.get $eachBase call $loopStart
  call $fork local.tee $start call $vclone global.set $data
  i32.const 0 call $emitI32 i32.const 17 call $capture local.set $index
  i32.const 0x02 i32.const 0x40 call $indexed ;; block
  i32.const 0x03 i32.const 0x40 call $indexed ;; loop
  local.get $index call $loadLocal local.get $limit call $loadLocal
  i32.const 0x4f call $emit ;; i32.ge_u
  i32.const 0x0d i32.const 1 call $indexed ;; br_if done

  global.get $indexScope local.set $outer
  call $map global.set $indexScope
  global.get $indexScope (@text "i") call $sym local.get $index call $mset
  global.get $indexScope (@text "limit") call $sym local.get $limit call $mset
  global.get $indexScope (@text "body") call $sym local.get $body call $mset
  global.get $contexts global.get $indexScope call $venqueue
  local.get $body call $sequence
  global.get $contexts call $vpop drop
  local.get $outer global.set $indexScope
  global.get $mixing if global.get $eachStep call $charge call $flushCharge end

  local.get $start i32.const 0 call $join
  local.get $index call $loadLocal i32.const 1 call $emitI32 i32.const 0x6a call $emit
  local.get $index call $saveLocal
  i32.const 0x0c i32.const 0 call $indexed ;; br loop
  i32.const 0x0b call $emit i32.const 0x0b call $emit
  local.get $start global.set $data call $loopEnd)

(func $doWhile
  (local $body i32) (local $start i32) (local $scope i32) (local $test i32)
  call $pop local.tee $body i32.const 11 call $is i32.eqz if return end
  global.get $doBase call $loopStart
  call $fork local.tee $start call $vclone global.set $data
  i32.const 0x03 i32.const 0x40 call $indexed ;; loop
  ;; A direct reference to the private recursive word must take the
  ;; ordinary recursion fallback instead of resolving an outer binding.
  call $map local.tee $scope (@text "~do-while~") call $sym i64.const 6 local.get $body call $tag call $mset
  global.get $contexts local.get $scope call $venqueue
  local.get $body call $sequence
  global.get $mixing if global.get $doStep call $charge call $flushCharge end
  global.get $contexts call $vpop drop
  call $pop local.tee $test i32.const 3 call $is i32.eqz if return end
  ;; The test can alias a loop variable replaced by the parallel assignment.
  local.get $test call $loadLocal
  local.get $start i32.const 0 call $join
  i32.const 0x0d i32.const 0 call $indexed ;; br_if loop
  i32.const 0x0b call $emit
  local.get $start global.set $data call $loopEnd)
