;; BEST tokenization, STOR and JSON. These cursors are local to one parse call.
;; Parsing and printing finish within an instruction, before any collection.
(global $txtPos (mut i32) (i32.const 0))
(global $txtEnd (mut i32) (i32.const 0))
(global $storElided (mut i32) (i32.const 0))

(func $txtInit (param $p i32) (param $n i32)
  (global.set $txtPos (local.get $p))
  (global.set $txtEnd (i32.add (local.get $p) (local.get $n)))
  (if (i32.or (i32.lt_u (global.get $txtEnd) (local.get $p))
              (i64.gt_u (i64.extend_i32_u (global.get $txtEnd))
                        (i64.shl (i64.extend_i32_u (memory.size)) (i64.const 16))))
    (then (global.set $txtEnd (local.get $p)) (@fail "invalid input range"))))

(func $txtRange (param $c i32) (param $lo i32) (param $hi i32) (result i32)
  (i32.le_u (i32.sub (local.get $c) (local.get $lo)) (i32.sub (local.get $hi) (local.get $lo))))

(func $txtSpace (param $c i32) (result i32)
  (i32.or (i32.eq (local.get $c) (i32.const 32))
          (call $txtRange (local.get $c) (i32.const 9) (i32.const 13))))

;; -1 at end of input. NUL, like every other byte, can occur in a token.
(func $txtPeek (result i32)
  (if (result i32) (i32.lt_u (global.get $txtPos) (global.get $txtEnd))
    (then (i32.load8_u (global.get $txtPos))) (else (i32.const -1))))

(func $txtTake (result i32)
  (local $c i32)
  (local.set $c (call $txtPeek))
  (if (i32.ge_s (local.get $c) (i32.const 0))
    (then (global.set $txtPos (i32.add (global.get $txtPos) (i32.const 1)))))
  (local.get $c))

(func $txtSkip (result i32)
  (loop $again
    (if (call $txtSpace (call $txtPeek))
      (then (drop (call $txtTake)) (br $again))))
  (call $txtPeek))

(func $txtHex (param $c i32) (param $jsonMode i32) (result i32)
  (if (call $txtRange (local.get $c) (i32.const 48) (i32.const 57))
    (then (return (i32.sub (local.get $c) (i32.const 48)))))
  (if (local.get $jsonMode)
    (then (local.set $c (i32.and (local.get $c) (i32.const -33)))))
  (if (call $txtRange (local.get $c) (i32.const 65) (i32.const 70))
    (then (return (i32.sub (local.get $c) (i32.const 55)))))
  (@fail "invalid hex digit")
  (i32.const 0))

(func $txtHex4 (param $jsonMode i32) (result i32)
  (local $n i32) (local $i i32)
  (loop $next
    (local.set $n (i32.or (i32.shl (local.get $n) (i32.const 4))
                          (call $txtHex (call $txtTake) (local.get $jsonMode))))
    (br_if $next (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 1))) (i32.const 4))))
  (local.get $n))

(func $txtUtf8 (param $out i32) (param $cp i32)
  (local $shift i32) (local $lead i32)
  (if (i32.lt_u (local.get $cp) (i32.const 128))
    (then (call $byte (local.get $out) (local.get $cp)) (return)))
  (local.set $shift (i32.const 6))
  (local.set $lead (i32.const 192))
  (if (i32.ge_u (local.get $cp) (i32.const 2048))
    (then (local.set $shift (i32.const 12)) (local.set $lead (i32.const 224))))
  (if (i32.ge_u (local.get $cp) (i32.const 65536))
    (then (local.set $shift (i32.const 18)) (local.set $lead (i32.const 240))))
  (call $byte (local.get $out) (i32.or (local.get $lead) (i32.shr_u (local.get $cp) (local.get $shift))))
  (loop $next
    (local.set $shift (i32.sub (local.get $shift) (i32.const 6)))
    (call $byte (local.get $out)
      (i32.or (i32.const 128) (i32.and (i32.shr_u (local.get $cp) (local.get $shift)) (i32.const 63))))
    (br_if $next (local.get $shift))))

;; BEST escapes for backspace through carriage return, used in both directions.
(func $txtControl (param $c i32) (result i32)
  (i32.load8_u (i32.add (@addr "btnvfr") (i32.sub (local.get $c) (i32.const 8)))))

(func $txtEscape (param $out i32) (param $jsonMode i32)
  (local $c i32) (local $cp i32) (local $lo i32) (local $i i32)
  (local.set $c (call $txtTake))
  (if (i32.lt_s (local.get $c) (i32.const 0)) (then (@fail "incomplete escape") (return)))
  (if (i32.eq (local.get $c) (i32.const 117)) ;; \uXXXX
    (then
      (local.set $cp (call $txtHex4 (local.get $jsonMode)))
      (if (i32.and (local.get $jsonMode) (call $txtRange (local.get $cp) (i32.const 0xd800) (i32.const 0xdfff)))
        (then
          (if (i32.or (i32.gt_u (local.get $cp) (i32.const 0xdbff))
                      (i32.ne (call $txtTake) (i32.const 92)))
            (then (@fail "unpaired surrogate") (return)))
          (if (i32.ne (call $txtTake) (i32.const 117)) (then (@fail "unpaired surrogate") (return)))
          (local.set $lo (call $txtHex4 (local.get $jsonMode)))
          (if (i32.eqz (call $txtRange (local.get $lo) (i32.const 0xdc00) (i32.const 0xdfff)))
            (then (@fail "unpaired surrogate") (return)))
          (local.set $cp
            (i32.add (i32.const 65536)
              (i32.or (i32.shl (i32.and (local.get $cp) (i32.const 1023)) (i32.const 10))
                      (i32.and (local.get $lo) (i32.const 1023)))))))
      (call $txtUtf8 (local.get $out) (local.get $cp)) (return)))
  (block $emit
    (br_if $emit (i32.eq (local.get $c) (i32.const 34)))
    (br_if $emit (i32.eq (local.get $c) (i32.const 92)))
    (if (local.get $jsonMode)
      (then (br_if $emit (i32.eq (local.get $c) (i32.const 47))))
      (else
        (br_if $emit (i32.eq (local.get $c) (i32.const 39)))
        (br_if $emit (i32.eq (local.get $c) (i32.const 32)))))
    (local.set $i (i32.const 8))
    (loop $control
      ;; JSON has no vertical tab escape.
      (if (i32.and (i32.eq (local.get $c) (call $txtControl (local.get $i)))
                   (i32.or (i32.eqz (local.get $jsonMode)) (i32.ne (local.get $i) (i32.const 11))))
        (then (local.set $c (local.get $i)) (br $emit)))
      (br_if $control (i32.le_u (local.tee $i (i32.add (local.get $i) (i32.const 1))) (i32.const 13))))
    (if (local.get $jsonMode) (then (@fail "invalid JSON escape") (return)))
    ;; BEST also permits a byte encoded as two uppercase hex digits.
    (local.set $cp (call $txtHex (local.get $c) (i32.const 0)))
    (if (i32.lt_s (call $txtPeek) (i32.const 0)) (then (@fail "incomplete escape") (return)))
    (local.set $c (i32.or (i32.shl (local.get $cp) (i32.const 4)) (call $txtHex (call $txtTake) (i32.const 0)))))
  (call $byte (local.get $out) (local.get $c)))

;; Opening quotes are consumed by the caller. Only double quotes need a
;; closing delimiter. Everything else, even a bracket, ends at whitespace.
(func $txtToken (param $quoted i32) (param $jsonMode i32) (result i32)
  (local $out i32) (local $c i32) (local $start i32) (local $size i32)
  (local.set $out (call $buffer))
  (local.set $start (global.get $txtPos))
  (block $done
    (loop $next
      (local.set $c (call $txtPeek))
      (if (i32.lt_s (local.get $c) (i32.const 0))
        (then
          (if (local.get $quoted) (then (@fail "unclosed string")))
          (br $done)))
      (if (local.get $quoted)
        (then
          (br_if $done (i32.eq (local.get $c) (i32.const 34)))
          (if (local.get $jsonMode)
            (then
              (if (i32.lt_u (local.get $c) (i32.const 32))
                (then (@fail "invalid JSON string") (br $done)))
              (if (i32.ge_u (local.get $c) (i32.const 128))
                (then
                  (local.set $size (call $ioRuneLen (global.get $txtPos) (global.get $txtEnd)))
                  (if (i32.eqz (local.get $size)) (then (@fail "invalid JSON string") (br $done)))
                  (global.set $txtPos (i32.add (global.get $txtPos) (local.get $size)))
                  (br $next))))))
        (else (br_if $done (call $txtSpace (local.get $c)))))
      (if (i32.eq (local.get $c) (i32.const 92))
        (then
          (call $write (local.get $out) (local.get $start) (i32.sub (global.get $txtPos) (local.get $start)))
          (drop (call $txtTake))
          (call $txtEscape (local.get $out) (local.get $jsonMode))
          (local.set $start (global.get $txtPos))
          (br_if $done (i32.eq (global.get $status) (i32.const 1))))
        (else (drop (call $txtTake))))
      (br $next)))
  (call $write (local.get $out) (local.get $start) (i32.sub (global.get $txtPos) (local.get $start)))
  (if (local.get $quoted) (then (drop (call $txtTake))))
  (local.get $out))

;; Both the standard and URL-safe base64 alphabets are accepted.
(func $storDigit64 (param $c i32) (result i32)
  (if (call $txtRange (local.get $c) (i32.const 65) (i32.const 90))
    (then (return (i32.sub (local.get $c) (i32.const 65)))))
  (if (call $txtRange (local.get $c) (i32.const 97) (i32.const 122))
    (then (return (i32.sub (local.get $c) (i32.const 71)))))
  (if (call $txtRange (local.get $c) (i32.const 48) (i32.const 57))
    (then (return (i32.add (local.get $c) (i32.const 4)))))
  (if (i32.or (i32.eq (local.get $c) (i32.const 43)) (i32.eq (local.get $c) (i32.const 45)))
    (then (return (i32.const 62))))
  (if (i32.or (i32.eq (local.get $c) (i32.const 47)) (i32.eq (local.get $c) (i32.const 95)))
    (then (return (i32.const 63))))
  (@fail "invalid base64")
  (i32.const 0))

(func $storDecode64 (param $s i32) (result i32)
  (local $p i32) (local $end i32) (local $out i32) (local $c i32)
  (local $bits i32) (local $n i32) (local $padded i32)
  (local.set $out (call $buffer))
  (local.set $p (call $ptr (local.get $s)))
  (local.set $end (i32.add (local.get $p) (call $len (local.get $s))))
  (block $done (loop $next
    (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
    (local.set $c (i32.load8_u (local.get $p)))
    (local.set $p (i32.add (local.get $p) (i32.const 1)))
    (br_if $next (call $txtSpace (local.get $c)))
    (if (i32.eq (local.get $c) (i32.const 61))
      (then (local.set $padded (i32.const 1)) (br $next)))
    (if (local.get $padded) (then (@fail "invalid base64") (br $done)))
    (local.set $bits (i32.or (i32.shl (local.get $bits) (i32.const 6)) (call $storDigit64 (local.get $c))))
    (br_if $done (i32.eq (global.get $status) (i32.const 1)))
    (local.set $n (i32.add (local.get $n) (i32.const 6)))
    (if (i32.ge_u (local.get $n) (i32.const 8))
      (then
        (local.set $n (i32.sub (local.get $n) (i32.const 8)))
        (call $byte (local.get $out) (i32.shr_u (local.get $bits) (local.get $n)))))
    (br $next)))
  (if (i32.eq (local.get $n) (i32.const 6)) (then (@fail "invalid base64")))
  (local.get $out))

;; STOR uses the Form numeric kinds directly. A zero kind here denotes an
;; ordinary #tag. Only the exact spellings #u8..#u64, #i8..#i64, #f16..#f64 apply.
(func $storNumKind (param $p i32) (param $n i32) (result i32)
  (local $family i32) (local $base i32) (local $width i32)
  (if (i32.eqz (call $txtRange (local.get $n) (i32.const 3) (i32.const 4))) (then (return (i32.const 0))))
  (local.set $family (i32.load8_u offset=1 (local.get $p)))
  (if (i32.eq (local.get $family) (i32.const 117)) (then (local.set $base (i32.const 16))))
  (if (i32.eq (local.get $family) (i32.const 105)) (then (local.set $base (i32.const 32))))
  (if (i32.eq (local.get $family) (i32.const 102)) (then (local.set $base (i32.const 48))))
  (if (i32.eqz (local.get $base)) (then (return (i32.const 0))))
  (if (i32.eq (local.get $n) (i32.const 3))
    (then
      (if (i32.and (i32.ne (local.get $base) (i32.const 48))
                   (i32.eq (i32.load8_u offset=2 (local.get $p)) (i32.const 56)))
        (then (return (i32.add (local.get $base) (i32.const 3)))))
      (return (i32.const 0))))
  (local.set $width (i32.load16_u offset=2 (local.get $p)))
  (if (i32.eq (local.get $width) (i32.const 0x3436)) (then (return (local.get $base)))) ;; 64
  (if (i32.eq (local.get $width) (i32.const 0x3233)) (then (return (i32.add (local.get $base) (i32.const 1))))) ;; 32
  (if (i32.eq (local.get $width) (i32.const 0x3631)) (then (return (i32.add (local.get $base) (i32.const 2))))) ;; 16
  (i32.const 0))

;; Recognize decimal opcode syntax without side effects. Quoted symbols
;; like \'%256 need escaping when printed, even outside the U8 range.
(func $storOpcode (param $token i32) (result i32)
  (local $p i32) (local $end i32) (local $c i32)
  (local.set $p (call $ptr (local.get $token)))
  (local.set $end (i32.add (local.get $p) (call $len (local.get $token))))
  (if (i32.lt_u (call $len (local.get $token)) (i32.const 2)) (then (return (i32.const 0))))
  (local.set $p (i32.add (local.get $p) (i32.const 1)))
  (local.set $c (i32.load8_u (local.get $p)))
  (if (i32.or (i32.eq (local.get $c) (i32.const 45)) (i32.eq (local.get $c) (i32.const 43)))
    (then
      (local.set $p (i32.add (local.get $p) (i32.const 1)))
      (if (i32.eq (local.get $p) (local.get $end)) (then (return (i32.const 0))))))
  (loop $digit
    (local.set $c (i32.sub (i32.load8_u (local.get $p)) (i32.const 48)))
    (if (i32.gt_u (local.get $c) (i32.const 9)) (then (return (i32.const 0))))
    (loop $underscores
      (local.set $p (i32.add (local.get $p) (i32.const 1)))
      (if (i32.lt_u (local.get $p) (local.get $end))
        (then
          (br_if $underscores (i32.eq (i32.load8_u (local.get $p)) (i32.const 95)))
          (br $digit)))))
  (i32.const 1))

;; A numeric literal or opcode needs only its value after parsing. The reader
;; owns all storage since $start here. Keep the error message on failure.
(func $literalNumber (param $start i32) (param $kind i32) (param $p i32) (param $n i32) (result i32)
  (local $value i32)
  local.get $kind local.get $p local.get $n call $parseNumber local.set $value
  global.get $status i32.const 1 i32.eq if i32.const 0 return end
  local.get $start local.get $value i32.const 16 memory.copy
  local.get $start i32.const 16 i32.add global.set $heap
  local.get $start)

(func $storPrefix (param $token i32) (param $depth i32) (result i32)
  (local $p i32) (local $n i32) (local $c i32) (local $kind i32)
  (local $arg i32) (local $tagValue i64)
  (local.set $p (call $ptr (local.get $token)))
  (local.set $n (call $len (local.get $token)))
  (if (i32.eq (local.get $n) (i32.const 2))
    (then
      (local.set $c (i32.load8_u offset=1 (local.get $p)))
      (if (i32.eq (local.get $c) (i32.const 117)) (then (return (call $undef))))
      (if (i32.eq (local.get $c) (i32.const 110)) (then (return (call $null))))
      (if (i32.eq (local.get $c) (i32.const 102)) (then (return (call $bool (i32.const 0)))))
      (if (i32.eq (local.get $c) (i32.const 116)) (then (return (call $bool (i32.const 1)))))
      (if (i32.eq (local.get $c) (i32.const 101))
        (then (global.set $storElided (i32.const 1)) (return (call $sym (local.get $token)))))
      (if (i32.eq (i32.or (local.get $c) (i32.const 32)) (i32.const 98))
        (then
          (local.set $arg (call $storRead (local.get $depth) (i32.const 0)))
          (if (i32.eqz (local.get $arg)) (then (return (i32.const 0))))
          (if (i32.ne (call $kind (local.get $arg)) (i32.const 9))
            (then (@fail "#b needs a string") (return (i32.const 0))))
          (if (i32.eq (local.get $c) (i32.const 66))
            (then (local.set $arg (call $storDecode64 (local.get $arg)))))
          (return (call $bytes (i32.const 10) (call $ptr (local.get $arg)) (call $len (local.get $arg))))))))
  (local.set $kind (call $storNumKind (local.get $p) (local.get $n)))
  (if (local.get $kind)
    (then
      ;; Read a plain numeric token without interning its digits. Comments,
      ;; quoted symbols and other forms still go through the full reader.
      (if (i32.and (i32.lt_u (local.get $depth) (i32.const 256))
                   (call $txtRange (call $txtSkip) (i32.const 43) (i32.const 57)))
        (then
          (local.set $arg (call $txtToken (i32.const 0) (i32.const 0)))
          (if (i32.eq (global.get $status) (i32.const 1)) (then (return (i32.const 0))))
          (return (call $literalNumber (local.get $token) (local.get $kind)
            (call $ptr (local.get $arg)) (call $len (local.get $arg))))))
      (local.set $arg (call $storRead (local.get $depth) (i32.const 0)))
      (if (i32.eqz (local.get $arg)) (then (return (i32.const 0))))
      (if (i32.ne (call $kind (local.get $arg)) (i32.const 8))
        (then (call $fault (call $concat (@text "expected symbol after ") (local.get $token))) (return (i32.const 0))))
      (return (call $parseNumber (local.get $kind) (call $ptr (local.get $arg)) (call $len (local.get $arg))))))

  ;; Any remaining # token must be a decimal tag followed by another form.
  (if (i32.eq (local.get $n) (i32.const 1))
    (then (@fail "invalid #form") (return (i32.const 0))))
  (local.set $arg (call $parseNumber (i32.const 16) (i32.add (local.get $p) (i32.const 1))
                                                  (i32.sub (local.get $n) (i32.const 1))))
  (if (i32.eq (global.get $status) (i32.const 1)) (then (return (i32.const 0))))
  (local.set $tagValue (call $bits (local.get $arg)))
  (local.set $arg (call $storRead (local.get $depth) (i32.const 0)))
  (if (i32.eqz (local.get $arg)) (then (return (i32.const 0))))
  (call $tag (local.get $tagValue) (local.get $arg)))

;; A missing form (zero) ends the current container. A #u value is a real Form.
;; close = -1 for the top level, 0 for a required argument, or a delimiter byte.
(func $storRead (param $depth i32) (param $close i32) (result i32)
  (local $token i32) (local $first i32) (local $c i32) (local $escaped i32)
  (if (i32.ge_u (local.get $depth) (i32.const 256))
    (then (@fail "STOR depth limit") (return (i32.const 0))))
  (local.set $depth (i32.add (local.get $depth) (i32.const 1)))
  (loop $read
    (if (i32.eq (global.get $status) (i32.const 1)) (then (return (i32.const 0))))
    (local.set $c (call $txtSkip))
    (if (i32.lt_s (local.get $c) (i32.const 0))
      (then
        (if (i32.eq (local.get $close) (i32.const 125)) (then (@fail "unclosed map")))
        (if (i32.or (i32.eq (local.get $close) (i32.const 93)) (i32.eq (local.get $close) (i32.const 41)))
          (then (@fail "unclosed vector")))
        (if (i32.eqz (local.get $close)) (then (@fail "unexpected end of input")))
        (return (i32.const 0))))
    ;; An apostrophe or double quote begins a string, a backslash before
    ;; either quote begins a symbol whose spelling bypasses STOR syntax.
    (local.set $escaped (i32.eq (local.get $c) (i32.const 92)))
    (if (local.get $escaped) (then (drop (call $txtTake)) (local.set $c (call $txtPeek))))
    (if (i32.or (i32.eq (local.get $c) (i32.const 39)) (i32.eq (local.get $c) (i32.const 34)))
      (then
        (drop (call $txtTake))
        (local.set $token (call $txtToken (i32.eq (local.get $c) (i32.const 34)) (i32.const 0)))
        (if (local.get $escaped) (then (return (call $sym (local.get $token)))))
        (return (local.get $token))))
    (if (local.get $escaped) (then (global.set $txtPos (i32.sub (global.get $txtPos) (i32.const 1)))))
    (local.set $token (call $txtToken (i32.const 0) (i32.const 0)))
    (if (i32.eq (global.get $status) (i32.const 1)) (then (return (i32.const 0))))
    (local.set $first (i32.load8_u (call $ptr (local.get $token))))
    (if (i32.eq (call $len (local.get $token)) (i32.const 1))
      (then
        (if (i32.and (i32.gt_s (local.get $close) (i32.const 0)) (i32.eq (local.get $first) (local.get $close)))
          (then (return (i32.const 0))))
        ;; [ and { differ by the ASCII case bit. Both close two bytes later.
        (if (i32.eq (i32.or (local.get $first) (i32.const 32)) (i32.const 123))
          (then (return (call $storContainer (local.get $depth) (i32.add (local.get $first) (i32.const 2))))))
        (if (i32.eq (local.get $first) (i32.const 40))
          (then (return (call $tag (i64.const 6) (call $storContainer (local.get $depth) (i32.const 41))))))))
    (if (i32.eq (local.get $first) (i32.const 35))
      (then
        (if (i32.eq (call $len (local.get $token)) (i32.const 2))
          (then
            (if (i32.eq (i32.load8_u offset=1 (call $ptr (local.get $token))) (i32.const 99))
              (then ;; #c skips one whole form, including any nested forms.
                (drop (call $storRead (local.get $depth) (i32.const 0)))
                (br $read)))))
        (return (call $storPrefix (local.get $token) (local.get $depth)))))
    (if (i32.eq (local.get $first) (i32.const 37))
      (then
        (if (call $storOpcode (local.get $token))
          (then (return (call $tag (i64.const 6)
            (call $literalNumber (local.get $token) (i32.const 19)
              (i32.add (call $ptr (local.get $token)) (i32.const 1))
              (i32.sub (call $len (local.get $token)) (i32.const 1))))))))))
  (call $sym (local.get $token)))

(func $storContainer (param $depth i32) (param $close i32) (result i32)
  (local $result i32) (local $a i32) (local $b i32) (local $mapMode i32)
  (local.set $mapMode (i32.eq (local.get $close) (i32.const 125)))
  (local.set $result (if (result i32) (local.get $mapMode) (then (call $map)) (else (call $vec))))
  (block $done (loop $next
    (local.set $a (call $storRead (local.get $depth) (local.get $close)))
    (br_if $done (i32.eqz (local.get $a)))
    (br_if $done (i32.eq (global.get $status) (i32.const 1)))
    (if (local.get $mapMode)
      (then
        (local.set $b (call $storRead (local.get $depth) (local.get $close)))
        (br_if $done (i32.eq (global.get $status) (i32.const 1)))
        (if (i32.eqz (local.get $b)) (then (@fail "unclosed map") (br $done)))
        (call $mset (local.get $result) (local.get $a) (local.get $b)))
      (else (call $vpush (local.get $result) (local.get $a))))
    (br $next)))
  (local.get $result))

(func $parse (param $p i32) (param $n i32) (result i32)
  (call $txtInit (local.get $p) (local.get $n))
  (global.set $storElided (i32.const 0))
  (call $storContainer (i32.const 0) (i32.const -1)))

;; STOR output. Write directly to a single buffer, including nested forms.
(func $storEncode64 (param $out i32) (param $bin i32)
  (local $alphabet i32) (local $p i32) (local $end i32) (local $bits i32) (local $n i32)
  (local.set $alphabet (@addr "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"))
  (local.set $p (call $ptr (local.get $bin)))
  (local.set $end (i32.add (local.get $p) (call $len (local.get $bin))))
  (block $done (loop $next
    (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
    (local.set $bits (i32.or (i32.shl (local.get $bits) (i32.const 8)) (i32.load8_u (local.get $p))))
    (local.set $n (i32.add (local.get $n) (i32.const 8)))
    (loop $digit
      (local.set $n (i32.sub (local.get $n) (i32.const 6)))
      (call $byte (local.get $out)
        (i32.load8_u (i32.add (local.get $alphabet)
          (i32.and (i32.shr_u (local.get $bits) (local.get $n)) (i32.const 63)))))
      (br_if $digit (i32.ge_u (local.get $n) (i32.const 6))))
    (local.set $p (i32.add (local.get $p) (i32.const 1)))
    (br $next)))
  (if (local.get $n)
    (then
      (local.set $bits (i32.shl (local.get $bits) (i32.sub (i32.const 6) (local.get $n))))
      (call $byte (local.get $out)
        (i32.load8_u (i32.add (local.get $alphabet) (i32.and (local.get $bits) (i32.const 63)))))
      (call $byte (local.get $out) (i32.const 61))
      (if (i32.eq (local.get $n) (i32.const 2)) (then (call $byte (local.get $out) (i32.const 61)))))))

(func $storEscape (param $out i32) (param $c i32) (param $binary i32)
  (local $hex i32)
  (if (i32.or (i32.eqz (local.get $c))
              (i32.and (local.get $binary) (i32.ge_u (local.get $c) (i32.const 128))))
    (then
      (local.set $hex (@addr "0123456789ABCDEF"))
      (call $byte (local.get $out) (i32.const 92))
      (call $byte (local.get $out) (i32.load8_u (i32.add (local.get $hex) (i32.shr_u (local.get $c) (i32.const 4)))))
      (call $byte (local.get $out) (i32.load8_u (i32.add (local.get $hex) (i32.and (local.get $c) (i32.const 15)))))
      (return)))
  (if (call $txtRange (local.get $c) (i32.const 8) (i32.const 13))
    (then
      (call $byte (local.get $out) (i32.const 92))
      (call $byte (local.get $out) (call $txtControl (local.get $c)))
      (return)))
  (if (i32.or (i32.eq (local.get $c) (i32.const 32)) (i32.eq (local.get $c) (i32.const 92)))
    (then (call $byte (local.get $out) (i32.const 92))))
  (call $byte (local.get $out) (local.get $c)))

(func $storQuoteSym (param $f i32) (result i32)
  (local $c i32)
  (if (i32.eqz (call $len (local.get $f))) (then (return (i32.const 1))))
  (local.set $c (i32.load8_u (call $ptr (local.get $f))))
  (if (i32.eq (local.get $c) (i32.const 37))
    (then (return (call $storOpcode (local.get $f)))))
  (if (call $txtRange (local.get $c) (i32.const 34) (i32.const 35)) (then (return (i32.const 1))))
  (if (call $txtRange (local.get $c) (i32.const 39) (i32.const 41)) (then (return (i32.const 1))))
  (i32.or (i32.eq (i32.or (local.get $c) (i32.const 32)) (i32.const 123))
          (i32.eq (i32.or (local.get $c) (i32.const 32)) (i32.const 125))))

(func $storPrintText (param $out i32) (param $f i32)
  (local $p i32) (local $end i32) (local $binary i32)
  (local.set $binary (i32.eq (call $kind (local.get $f)) (i32.const 10)))
  (if (local.get $binary)
    (then
      (if (i32.ge_u (call $len (local.get $f)) (i32.const 16))
        (then
          (call $writeLiteral (local.get $out) (@ref "#B '"))
          (call $storEncode64 (local.get $out) (local.get $f))
          (return)))
      (call $writeLiteral (local.get $out) (@ref "#b "))))
  (if (i32.eq (call $kind (local.get $f)) (i32.const 8))
    (then (if (call $storQuoteSym (local.get $f)) (then (call $writeLiteral (local.get $out) (@ref "\\'")))))
    (else (call $byte (local.get $out) (i32.const 39))))
  (local.set $p (call $ptr (local.get $f)))
  (local.set $end (i32.add (local.get $p) (call $len (local.get $f))))
  (block $done (loop $next
    (br_if $done (i32.ge_u (local.get $p) (local.get $end)))
    (call $storEscape (local.get $out) (i32.load8_u (local.get $p)) (local.get $binary))
    (local.set $p (i32.add (local.get $p) (i32.const 1)))
    (br $next))))

(func $storPrintNum (param $out i32) (param $f i32)
  (local $k i32)
  (local.set $k (call $kind (local.get $f)))
  (if (i32.ge_u (local.get $k) (i32.const 16))
    (then
      (call $byte (local.get $out) (i32.const 35))
      (call $byte (local.get $out)
        (select (i32.const 117)
          (select (i32.const 105) (i32.const 102) (i32.lt_u (local.get $k) (i32.const 48)))
          (i32.lt_u (local.get $k) (i32.const 32))))
      (call $ioInt (local.get $out) (i32.wrap_i64 (call $numWidth (local.get $k))))
      (call $byte (local.get $out) (i32.const 32))))
  (call $writeNumber (local.get $out) (local.get $f) (i32.const 0)))

(func $storPrintItem (param $out i32) (param $f i32) (param $depth i32)
  (local $k i32) (local $child i32) (local $open i32) (local $i i32)
  (if (i32.eq (global.get $status) (i32.const 1)) (then return))
  (if (i32.ge_u (local.get $depth) (i32.const 256)) (then (@fail "STOR depth limit") (return)))
  (local.set $depth (i32.add (local.get $depth) (i32.const 1)))
  (local.set $k (call $kind (local.get $f)))
  (if (i32.eqz (local.get $k))
    (then
      (local.set $child (call $child (local.get $f)))
      (if (i64.eq (call $tagNumber (local.get $f)) (i64.const 6))
        (then
          (if (i32.eq (call $kind (local.get $child)) (i32.const 19))
            (then
              (call $byte (local.get $out) (i32.const 37))
              (call $writeNumber (local.get $out) (local.get $child) (i32.const 0))
              (return)))
          (if (i32.eq (call $kind (local.get $child)) (i32.const 11))
            (then (local.set $open (i32.const 40))))))
      (if (i32.eqz (local.get $open))
        (then
          (call $byte (local.get $out) (i32.const 35))
          (call $writeNumber (local.get $out) (local.get $f) (i32.const 0))
          (call $byte (local.get $out) (i32.const 32))
          (call $storPrintItem (local.get $out) (local.get $child) (local.get $depth))
          (return)))
      (local.set $f (local.get $child))))
  (if (call $txtRange (local.get $k) (i32.const 8) (i32.const 10))
    (then (call $storPrintText (local.get $out) (local.get $f)) (return)))
  (if (i32.eq (local.get $k) (i32.const 11)) (then (local.set $open (i32.const 91))))
  (if (i32.eq (local.get $k) (i32.const 12)) (then (local.set $open (i32.const 123))))
  (if (i32.eqz (local.get $open))
    (then (call $storPrintNum (local.get $out) (local.get $f)) (return)))
  (call $byte (local.get $out) (local.get $open))
  (block $done (loop $next
    (br_if $done (i32.ge_u (local.get $i) (call $len (local.get $f))))
    (br_if $done (i32.eq (global.get $status) (i32.const 1)))
    (call $byte (local.get $out) (i32.const 32))
    (call $storPrintItem (local.get $out)
      (if (result i32) (i32.eq (local.get $k) (i32.const 12))
        (then
          (call $storPrintItem (local.get $out) (call $mkey (local.get $f) (local.get $i)) (local.get $depth))
          (call $byte (local.get $out) (i32.const 32))
          (call $mval (local.get $f) (local.get $i)))
        (else (call $vget (local.get $f) (local.get $i))))
      (local.get $depth))
    (local.set $i (i32.add (local.get $i) (i32.const 1)))
    (br $next)))
  (call $byte (local.get $out) (i32.const 32))
  (call $byte (local.get $out) (i32.add (local.get $open)
    (select (i32.const 1) (i32.const 2) (i32.eq (local.get $open) (i32.const 40))))))

(func $print (param $f i32) (result i32)
  (local $out i32)
  (local.set $out (call $buffer))
  (call $storPrintItem (local.get $out) (local.get $f) (i32.const 0))
  (local.get $out))

;; JSON permits only space, tab, LF and CR between tokens.
(func $txtJsonSkip (result i32)
  (local $c i32)
  (loop $next
    (local.set $c (call $txtPeek))
    (if (i32.or (call $txtRange (local.get $c) (i32.const 9) (i32.const 10))
                (i32.or (i32.eq (local.get $c) (i32.const 13)) (i32.eq (local.get $c) (i32.const 32))))
      (then (drop (call $txtTake)) (br $next))))
  (local.get $c))

;; Consume a fixed keyword without allocating a temporary string.
(func $txtJsonWord (param $ref i32)
  (local $p i32) (local $end i32)
  (local.set $p (i32.shr_u (local.get $ref) (i32.const 8)))
  (local.set $end (i32.add (local.get $p) (i32.and (local.get $ref) (i32.const 255))))
  (loop $next
    (if (i32.ne (call $txtTake) (i32.load8_u (local.get $p)))
      (then (@fail "invalid JSON atom") (return)))
    (br_if $next (i32.lt_u (local.tee $p (i32.add (local.get $p) (i32.const 1))) (local.get $end)))))

(func $txtJsonDigits
  (if (i32.eqz (call $txtRange (call $txtPeek) (i32.const 48) (i32.const 57)))
    (then (@fail "invalid number") (return)))
  (loop $next
    (drop (call $txtTake))
    (br_if $next (call $txtRange (call $txtPeek) (i32.const 48) (i32.const 57)))))

(func $txtJsonAtom (param $c i32) (result i32)
  (local $p i32)
  (if (i32.eq (local.get $c) (i32.const 116))
    (then (call $txtJsonWord (@ref "true")) (return (call $bool (i32.const 1)))))
  (if (i32.eq (local.get $c) (i32.const 102))
    (then (call $txtJsonWord (@ref "false")) (return (call $bool (i32.const 0)))))
  (if (i32.eq (local.get $c) (i32.const 110))
    (then (call $txtJsonWord (@ref "null")) (return (call $null))))
  ;; Scan only the JSON grammar before sharing STOR's numeric conversion.
  ;; The caller checks the delimiter after a value, including a leading zero.
  (local.set $p (global.get $txtPos))
  (if (i32.eq (local.get $c) (i32.const 45))
    (then (drop (call $txtTake)))
    (else (if (i32.eqz (call $txtRange (local.get $c) (i32.const 48) (i32.const 57)))
      (then (@fail "expected JSON value") (return (call $undef))))))
  (if (i32.eq (call $txtPeek) (i32.const 48))
    (then (drop (call $txtTake)))
    (else (call $txtJsonDigits)))
  (if (i32.eq (call $txtPeek) (i32.const 46))
    (then (drop (call $txtTake)) (call $txtJsonDigits)))
  (if (i32.eq (i32.or (call $txtPeek) (i32.const 32)) (i32.const 101))
    (then
      (drop (call $txtTake))
      (local.set $c (call $txtPeek))
      (if (i32.or (i32.eq (local.get $c) (i32.const 43)) (i32.eq (local.get $c) (i32.const 45)))
        (then (drop (call $txtTake))))
      (call $txtJsonDigits)))
  (if (i32.eq (global.get $status) (i32.const 1)) (then (return (call $undef))))
  (call $parseNumber (i32.const 0) (local.get $p) (i32.sub (global.get $txtPos) (local.get $p))))

(func $txtJsonItem (param $depth i32) (result i32)
  (local $c i32) (local $key i32) (local $value i32) (local $result i32)
  (local $isMap i32) (local $close i32)
  (if (i32.ge_u (local.get $depth) (i32.const 256))
    (then (@fail "JSON depth limit") (return (call $undef))))
  (local.set $depth (i32.add (local.get $depth) (i32.const 1)))
  (local.set $c (call $txtJsonSkip))
  (if (i32.eq (local.get $c) (i32.const 34))
    (then (drop (call $txtTake)) (return (call $txtToken (i32.const 1) (i32.const 1)))))
  (local.set $isMap (i32.eq (local.get $c) (i32.const 123)))
  (if (i32.eqz (i32.or (local.get $isMap) (i32.eq (local.get $c) (i32.const 91))))
    (then (return (call $txtJsonAtom (local.get $c)))))
  (local.set $close (i32.add (call $txtTake) (i32.const 2)))
  (local.set $result (if (result i32) (local.get $isMap) (then (call $map)) (else (call $vec))))
  (if (i32.eq (call $txtJsonSkip) (local.get $close)) (then (drop (call $txtTake)) (return (local.get $result))))
  (block $done (loop $next
    (if (local.get $isMap)
      (then
        (drop (call $txtJsonSkip))
        (if (i32.ne (call $txtTake) (i32.const 34)) (then (@fail "expected JSON key") (br $done)))
        (local.set $key (call $txtToken (i32.const 1) (i32.const 1)))
        (br_if $done (i32.eq (global.get $status) (i32.const 1)))
        (drop (call $txtJsonSkip))
        (if (i32.ne (call $txtTake) (i32.const 58)) (then (@fail "missing JSON colon") (br $done)))))
    (local.set $value (call $txtJsonItem (local.get $depth)))
    (br_if $done (i32.eq (global.get $status) (i32.const 1)))
    (if (local.get $isMap)
      (then (call $mset (local.get $result) (local.get $key) (local.get $value)))
      (else (call $vpush (local.get $result) (local.get $value))))
    (drop (call $txtJsonSkip))
    (local.set $c (call $txtTake))
    (br_if $done (i32.eq (local.get $c) (local.get $close)))
    (br_if $next (i32.eq (local.get $c) (i32.const 44)))
    (@fail "expected comma, ] or }")))
  (local.get $result))

(func $json (param $p i32) (param $n i32) (result i32)
  (local $f i32)
  (call $txtInit (local.get $p) (local.get $n))
  (local.set $f (call $txtJsonItem (i32.const 0)))
  (if (i32.ne (global.get $status) (i32.const 1))
    (then
      (if (i32.ge_s (call $txtJsonSkip) (i32.const 0)) (then (@fail "trailing JSON data")))))
  (local.get $f))
