;; SAP encodes each numeric payload, including a tag, as a
;; decimal string. Array indices and kind numbers are ordinary JSON numbers.
(global $ioContexts (mut i32) (i32.const 0))

(func $ioStatus (result i32)
  (if (i32.eqz (global.get $status)) (then (return (@text "RUNNING"))))
  (if (i32.eq (global.get $status) (i32.const 1)) (then (return (@text "FAULT"))))
  (if (i32.eq (global.get $status) (i32.const 2)) (then (return (@text "HALT"))))
  (@text "YIELDED"))

;; Build decimal digits backwards in the IO scratch area (128..191).
;; Return the address of the first digit or the minus sign.
(func $ioPrependInt (param $end i32) (param $n i32) (result i32)
  (local $v i32)
  (local.set $v (select (i32.sub (i32.const 0) (local.get $n)) (local.get $n)
                       (i32.lt_s (local.get $n) (i32.const 0))))
  (loop $digit
    (i32.store8 (local.tee $end (i32.sub (local.get $end) (i32.const 1)))
                (i32.add (i32.const 48) (i32.rem_u (local.get $v) (i32.const 10))))
    (br_if $digit (local.tee $v (i32.div_u (local.get $v) (i32.const 10)))))
  (if (i32.lt_s (local.get $n) (i32.const 0))
    (then (i32.store8 (local.tee $end (i32.sub (local.get $end) (i32.const 1))) (i32.const 45))))
  (local.get $end))

(func $ioInt (param $out i32) (param $n i32)
  (local $p i32)
  (local.set $p (call $ioPrependInt (i32.const 192) (local.get $n)))
  (call $write (local.get $out) (local.get $p) (i32.sub (i32.const 192) (local.get $p))))

(func $ioEscape (param $out i32) (param $c i32)
  (local $low i32)
  (call $byte (local.get $out) (i32.const 92))
  ;; Double quote and backslash.
  (if (i32.ge_u (local.get $c) (i32.const 32))
    (then (call $byte (local.get $out) (local.get $c)) (return)))
  (if (i32.eq (local.get $c) (i32.const 8))
    (then (call $byte (local.get $out) (i32.const 98)) (return)))
  (if (i32.eq (local.get $c) (i32.const 9))
    (then (call $byte (local.get $out) (i32.const 116)) (return)))
  (if (i32.eq (local.get $c) (i32.const 10))
    (then (call $byte (local.get $out) (i32.const 110)) (return)))
  (if (i32.eq (local.get $c) (i32.const 12))
    (then (call $byte (local.get $out) (i32.const 102)) (return)))
  (if (i32.eq (local.get $c) (i32.const 13))
    (then (call $byte (local.get $out) (i32.const 114)) (return)))
  ;; All other control bytes use lowercase hexadecimal escapes.
  (call $append (local.get $out) (@text "u00"))
  (call $byte (local.get $out) (i32.add (i32.const 48) (i32.shr_u (local.get $c) (i32.const 4))))
  (local.set $low (i32.and (local.get $c) (i32.const 15)))
  (call $byte (local.get $out) (i32.add (local.get $low)
    (select (i32.const 48) (i32.const 87) (i32.lt_u (local.get $low) (i32.const 10))))))

;; Like jsony, replace invalid binary bytes with U+FFFD in the text transport.
(func $ioRuneLen (param $p i32) (param $end i32) (result i32)
  (local $a i32) (local $b i32) (local $size i32) (local $i i32)
  (local.set $a (i32.load8_u (local.get $p)))
  (if (i32.or (i32.lt_u (local.get $a) (i32.const 194))
              (i32.gt_u (local.get $a) (i32.const 244))) (then (return (i32.const 0))))
  (local.set $size (i32.add (i32.const 2) (i32.add
    (i32.ge_u (local.get $a) (i32.const 224)) (i32.ge_u (local.get $a) (i32.const 240)))))
  (if (i32.lt_u (i32.sub (local.get $end) (local.get $p)) (local.get $size))
    (then (return (i32.const 0))))
  (local.set $b (i32.load8_u offset=1 (local.get $p)))
  ;; Exclude overlong sequences, UTF-16 surrogates and points above U+10FFFF.
  (if (i32.and (i32.eq (local.get $a) (i32.const 224)) (i32.lt_u (local.get $b) (i32.const 160)))
    (then (return (i32.const 0))))
  (if (i32.and (i32.eq (local.get $a) (i32.const 237)) (i32.ge_u (local.get $b) (i32.const 160)))
    (then (return (i32.const 0))))
  (if (i32.and (i32.eq (local.get $a) (i32.const 240)) (i32.lt_u (local.get $b) (i32.const 144)))
    (then (return (i32.const 0))))
  (if (i32.and (i32.eq (local.get $a) (i32.const 244)) (i32.ge_u (local.get $b) (i32.const 144)))
    (then (return (i32.const 0))))
  (local.set $i (i32.const 1))
  (loop $more
    (if (i32.ne (i32.and (i32.load8_u (i32.add (local.get $p) (local.get $i))) (i32.const 192))
                (i32.const 128)) (then (return (i32.const 0))))
    (br_if $more (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 1))) (local.get $size))))
  (local.get $size))

(func $ioQuote (param $out i32) (param $text i32)
  (local $p i32) (local $start i32) (local $end i32) (local $c i32) (local $size i32)
  (local.set $p (local.tee $start (call $ptr (local.get $text))))
  (local.set $end (i32.add (local.get $p) (call $len (local.get $text))))
  (call $byte (local.get $out) (i32.const 34))
  (block $done (loop $next
    (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
    (local.set $c (i32.load8_u (local.get $p)))
    (if (i32.ge_u (local.get $c) (i32.const 128))
      (then
        (if (local.tee $size (call $ioRuneLen (local.get $p) (local.get $end)))
          (then
            (local.set $p (i32.add (local.get $p) (local.get $size)))
            (br $next))))
      (else
        (if (i32.and (i32.ge_u (local.get $c) (i32.const 32))
              (i32.and (i32.ne (local.get $c) (i32.const 34)) (i32.ne (local.get $c) (i32.const 92))))
          (then
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (br $next)))))
    (call $write (local.get $out) (local.get $start) (i32.sub (local.get $p) (local.get $start)))
    (if (i32.ge_u (local.get $c) (i32.const 128))
      (then (call $append (local.get $out) (@text "�")))
      (else (call $ioEscape (local.get $out) (local.get $c))))
    (local.set $start (local.tee $p (i32.add (local.get $p) (i32.const 1))))
    (br $next)))
  (call $write (local.get $out) (local.get $start) (i32.sub (local.get $p) (local.get $start)))
  (call $byte (local.get $out) (i32.const 34)))

(func $ioSapNumber (param $out i32) (param $f i32)
  (call $byte (local.get $out) (i32.const 34))
  (call $append (local.get $out) (call $numberText (local.get $f)))
  (call $byte (local.get $out) (i32.const 34)))

(func $ioSapItem (param $out i32) (param $f i32)
  (call $byte (local.get $out) (i32.const 44))
  (call $ioSap (local.get $out) (local.get $f)))

(func $ioSap (param $out i32) (param $f i32)
  (local $k i32) (local $i i32)
  (local.set $k (call $kind (local.get $f)))
  (call $byte (local.get $out) (i32.const 91))
  (call $ioInt (local.get $out) (local.get $k))
  (block $close
    (if (i32.eqz (local.get $k))
      (then
        (call $byte (local.get $out) (i32.const 44))
        (call $ioSapNumber (local.get $out) (call $num (i32.const 16) (call $tagNumber (local.get $f))))
        (call $ioSapItem (local.get $out) (call $child (local.get $f)))
        (br $close)))
    (br_if $close (i32.lt_u (local.get $k) (i32.const 3))) ;; undef, null
    (if (i32.eq (local.get $k) (i32.const 3))
      (then
        (if (i64.eqz (call $bits (local.get $f)))
          (then (call $append (local.get $out) (@text ",false")))
          (else (call $append (local.get $out) (@text ",true"))))
        (br $close)))
    (if (i32.lt_u (local.get $k) (i32.const 11))
      (then
        (call $byte (local.get $out) (i32.const 44))
        (call $ioQuote (local.get $out) (local.get $f))
        (br $close)))
    (if (i32.ge_u (local.get $k) (i32.const 16))
      (then
        (call $byte (local.get $out) (i32.const 44))
        (call $ioSapNumber (local.get $out) (local.get $f))
        (br $close)))
    ;; Vectors are flat lists of values, maps alternate keys and values.
    (loop $items
      (br_if $close (i32.ge_u (local.get $i) (call $len (local.get $f))))
      (if (i32.eq (local.get $k) (i32.const 11))
        (then (call $ioSapItem (local.get $out) (call $vget (local.get $f) (local.get $i))))
        (else
          (call $ioSapItem (local.get $out) (call $mkey (local.get $f) (local.get $i)))
          (call $ioSapItem (local.get $out) (call $mval (local.get $f) (local.get $i)))))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $items)))
  (call $byte (local.get $out) (i32.const 93)))

(func $sap (param $f i32) (result i32)
  (local $out i32)
  (call $ioSap (local.tee $out (call $buffer)) (local.get $f))
  (local.get $out))

;; Retaining a shallow copy keeps the context identities alive across GC.
(func $ioSameContexts (result i32)
  (local $i i32)
  (if (i32.eqz (global.get $ioContexts)) (then (return (i32.const 0))))
  (local.set $i (call $len (global.get $ioContexts)))
  (if (i32.ne (local.get $i) (call $len (global.get $contexts))) (then (return (i32.const 0))))
  (block $same (loop $check
    (br_if $same (i32.eqz (local.get $i)))
    (local.set $i (i32.sub (local.get $i) (i32.const 1)))
    (if (i32.ne (call $vget (global.get $contexts) (local.get $i))
                (call $vget (global.get $ioContexts) (local.get $i)))
      (then (return (i32.const 0))))
    (br $check)))
  (i32.const 1))

(func $snapshot (result i32)
  (local $out i32)
  (local.set $out (call $buffer))
  (call $append (local.get $out) (@text "[11"))
  (call $ioSapItem (local.get $out) (call $ioStatus))
  (call $ioSapItem (local.get $out) (call $num (i32.const 16) (global.get $step)))
  (call $ioSapItem (local.get $out) (call $num (i32.const 19) (i64.extend_i32_u (global.get $primitive))))
  (call $ioSapItem (local.get $out)
    (if (result i32) (i32.eq (global.get $status) (i32.const 1))
      (then (global.get $faultMsg)) (else (call $undef))))
  (if (call $ioSameContexts)
    (then (call $append (local.get $out) (@text ",null")))
    (else
      (call $ioSapItem (local.get $out) (global.get $contexts))
      (global.set $ioContexts (call $vclone (global.get $contexts)))))
  (call $ioSapItem (local.get $out) (global.get $data))
  (call $ioSapItem (local.get $out) (global.get $stream))
  (call $byte (local.get $out) (i32.const 93))
  (local.get $out))
