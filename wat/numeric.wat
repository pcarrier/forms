;; U64..U8 = 16..19, I64..I8 = 32..35, F64..F16 = 48..50.
;; Keep the low N bits in the heap. Sign extend only on the way into a register.
(func $numIsInt (param $k i32) (result i32)
  (i32.or (i32.eq (i32.and (local.get $k) (i32.const -4)) (i32.const 16))
          (i32.eq (i32.and (local.get $k) (i32.const -4)) (i32.const 32))))

(func $numWidth (param $k i32) (result i64)
  (i64.shr_u (i64.const 64) (i64.and (i64.extend_i32_u (local.get $k)) (i64.const 3))))

(func $numMask (param $k i32) (result i64)
  (i64.shr_u (i64.const -1) (i64.sub (i64.const 64) (call $numWidth (local.get $k)))))

(func $numInt (param $k i32) (param $x i64) (result i32)
  (call $num (local.get $k) (i64.and (local.get $x) (call $numMask (local.get $k)))))

(func $numWord (param $f i32) (result i64)
  (local $k i32) (local $x i64)
  (local.set $k (call $kind (local.get $f)))
  (local.set $x (call $bits (local.get $f)))
  (if (i32.eq (local.get $k) (i32.const 35)) (then (return (i64.extend8_s (local.get $x)))))
  (if (i32.eq (local.get $k) (i32.const 34)) (then (return (i64.extend16_s (local.get $x)))))
  (if (i32.eq (local.get $k) (i32.const 33)) (then (return (i64.extend32_s (local.get $x)))))
  (local.get $x))

;; Encode a positive binary64 directly as binary16. Subnormals are units of
;; 2^-24. At 65520 the rounded significand carries into the infinity exponent.
(func $halfMagnitude (param $x f64) (result i64)
  (local $bits i64)
  (if (f64.ne (local.get $x) (local.get $x)) (then (return (i64.const 0x7e00))))
  (if (f64.ge (local.get $x) (f64.const 65520)) (then (return (i64.const 0x7c00))))
  (if (f64.lt (local.get $x) (f64.const 0x1p-14))
    (then (return (i64.trunc_sat_f64_u (f64.nearest (f64.mul (local.get $x) (f64.const 0x1p24)))))))
  ;; Drop 42 fraction bits. Add just under half a unit, plus one if the
  ;; retained bit is odd, so exact ties round to even. Rebase 1023 to 15.
  (local.set $bits (i64.reinterpret_f64 (local.get $x)))
  (local.set $bits (i64.add (local.get $bits) (i64.add (i64.const 0x1ffffffffff)
    (i64.and (i64.shr_u (local.get $bits) (i64.const 42)) (i64.const 1)))))
  (i64.sub (i64.shr_u (local.get $bits) (i64.const 42)) (i64.const 0xfc000)))

(func $halfReal (param $bits i64) (result f64)
  (local $m i64)
  (local.set $m (i64.and (local.get $bits) (i64.const 0x7fff)))
  (f64.copysign
    (if (result f64) (i64.lt_u (local.get $m) (i64.const 0x400))
      (then (f64.mul (f64.convert_i64_u (local.get $m)) (f64.const 0x1p-24)))
      ;; Restore the exponent bias or map all five exponent bits to all eleven.
      (else (f64.reinterpret_i64 (i64.shl (i64.add (local.get $m)
        (select (i64.const 0x1f8000) (i64.const 0xfc000) (i64.ge_u (local.get $m) (i64.const 0x7c00))))
        (i64.const 42)))))
    (f64.reinterpret_i64 (i64.shl (local.get $bits) (i64.const 48)))))

(func $numFloat (param $k i32) (param $x f64) (result i32)
  (if (i32.eq (local.get $k) (i32.const 50))
    (then (return (call $num (local.get $k) (i64.or (call $halfMagnitude (f64.abs (local.get $x)))
      (i64.and (i64.shr_u (i64.reinterpret_f64 (local.get $x)) (i64.const 48)) (i64.const 0x8000)))))))
  (call $num (local.get $k)
    (if (result i64) (i32.eq (local.get $k) (i32.const 48))
      (then (i64.reinterpret_f64 (local.get $x)))
      (else (i64.extend_i32_u (i32.reinterpret_f32 (f32.demote_f64 (local.get $x))))))))

(func $numReal (param $f i32) (result f64)
  (if (i32.eq (call $kind (local.get $f)) (i32.const 48))
    (then (return (f64.load offset=8 (local.get $f)))))
  (if (i32.eq (call $kind (local.get $f)) (i32.const 50))
    (then (return (call $halfReal (call $bits (local.get $f))))))
  (f64.promote_f32 (f32.load offset=8 (local.get $f))))

;; Sequence, stack and stream bounds compare as unsigned i32. Map negative
;; and oversized indices to an impossible position so has can return false
;; while the other operations report their own bounds errors.
(func $integer (param $f i32) (result i32)
  (local $n i64)
  (if (i32.eqz (call $numIsInt (call $kind (local.get $f))))
    (then (@fail "expected integer") (return (i32.const -1))))
  (local.set $n (call $numWord (local.get $f)))
  (select (i32.wrap_i64 (local.get $n)) (i32.const -1)
          (i64.le_u (local.get $n) (i64.const 0xffffffff))))

;; Share the backwards decimal writer with SAP.
;; An unsigned magnitude also handles the minimum signed 64-bit integer.
(func $prependDecimal (param $end i32) (param $x i64) (param $signed i32) (result i32)
  (local $negative i32)
  (if (local.tee $negative (i32.and (local.get $signed) (i64.lt_s (local.get $x) (i64.const 0))))
    (then (local.set $x (i64.sub (i64.const 0) (local.get $x)))))
  (loop $digit
    (i32.store8 (local.tee $end (i32.sub (local.get $end) (i32.const 1)))
      (i32.add (i32.const 48) (i32.wrap_i64 (i64.rem_u (local.get $x) (i64.const 10)))))
    (local.set $x (i64.div_u (local.get $x) (i64.const 10)))
    (br_if $digit (i64.ne (local.get $x) (i64.const 0))))
  (if (local.get $negative)
    (then (i32.store8 (local.tee $end (i32.sub (local.get $end) (i32.const 1))) (i32.const 45))))
  (local.get $end))

;; Emit scalar spellings directly into the destination. Tags carry their
;; unsigned number in the same slot as U64. Only STOR and SAP pass tags.
;; Integer scratch ends at 192. The host writes floats into bytes 192..255.
(func $writeNumber (param $out i32) (param $f i32) (param $sap i32)
  (local $k i32) (local $p i32) (local $end i32)
  (local.set $k (call $kind (local.get $f)))
  (if (i32.eq (local.get $k) (i32.const 1))
    (then (call $writeLiteral (local.get $out) (@ref "#u")) (return)))
  (if (i32.eq (local.get $k) (i32.const 2))
    (then (call $writeLiteral (local.get $out) (@ref "#n")) (return)))
  (if (i32.eq (local.get $k) (i32.const 3))
    (then
      (call $writeLiteral (local.get $out)
        (select (@ref "#f") (@ref "#t") (i64.eqz (call $bits (local.get $f)))))
      (return)))
  (local.set $end (i32.const 192))
  (if (i32.ge_u (local.get $k) (i32.const 48))
    (then
      (local.set $p (local.get $end))
      (local.set $end (i32.add (local.get $p)
        (call $formatFloat (call $numReal (local.get $f)) (local.get $p)
          (i32.wrap_i64 (call $numWidth (local.get $k)))))))
    (else
      (local.set $p (call $prependDecimal (local.get $end) (call $numWord (local.get $f))
                      (i32.ge_u (local.get $k) (i32.const 32))))))
  ;; For a numeric SAP node, surround the payload with [kind,"..."] before
  ;; appending it so the output buffer only has to check capacity once.
  (if (local.get $sap)
    (then
      (i32.store16 (local.get $end) (i32.const 0x5d22)) ;; "]
      (local.set $end (i32.add (local.get $end) (i32.const 2)))
      (i32.store16 (local.tee $p (i32.sub (local.get $p) (i32.const 2))) (i32.const 0x222c)) ;; ,"
      (local.set $p (call $ioPrependInt (local.get $p) (local.get $k)))
      (i32.store8 (local.tee $p (i32.sub (local.get $p) (i32.const 1))) (i32.const 91))))
  (call $write (local.get $out) (local.get $p) (i32.sub (local.get $end) (local.get $p))))

;; NaN is also the host parser's failure sentinel. Recognize an explicit
;; case-insensitive nan, +nan or -nan before accepting that value.
(func $numNaN (param $p i32) (param $n i32) (result i32)
  (local $c i32)
  (if (i32.eq (local.get $n) (i32.const 4))
    (then
      (local.set $c (i32.load8_u (local.get $p)))
      (if (i32.and (i32.ne (local.get $c) (i32.const 43)) (i32.ne (local.get $c) (i32.const 45)))
        (then (return (i32.const 0))))
      (local.set $p (i32.add (local.get $p) (i32.const 1))))
    (else (if (i32.ne (local.get $n) (i32.const 3)) (then (return (i32.const 0))))))
  (i32.and
    (i32.eq (i32.or (i32.load16_u (local.get $p)) (i32.const 0x2020)) (i32.const 0x616e))
    (i32.eq (i32.or (i32.load8_u offset=2 (local.get $p)) (i32.const 0x20)) (i32.const 0x6e))))

;; Kind 0 is the JSON reader's untyped number. Try signed 64-bit first,
;; then use the float grammar if the token is fractional or overflows.
(func $parseNumber (param $kind i32) (param $src i32) (param $len i32) (result i32)
  (local $p i32) (local $end i32) (local $k i32) (local $negative i32)
  (local $c i32) (local $v i64) (local $limit i64) (local $x f64)
  (if (i32.eqz (local.get $len)) (then (@fail "expected number") (return (call $undef))))
  (block $notInt
    (br_if $notInt (i32.ge_u (local.get $kind) (i32.const 48)))
    (local.set $k (select (local.get $kind) (i32.const 32) (local.get $kind)))
    (local.set $p (local.get $src))
    (local.set $end (i32.add (local.get $src) (local.get $len)))
    (local.set $c (i32.load8_u (local.get $p)))
    (local.set $negative (i32.eq (local.get $c) (i32.const 45)))
    (if (i32.or (local.get $negative) (i32.eq (local.get $c) (i32.const 43)))
      (then
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br_if $notInt (i32.eq (local.get $p) (local.get $end)))))
    ;; Check each digit against the declared width. Signed magnitudes have
    ;; one fewer bit and allow one extra unit for negative inputs.
    (local.set $limit (call $numMask (local.get $k)))
    (if (i32.lt_u (local.get $k) (i32.const 32))
      (then (br_if $notInt (local.get $negative)))
      (else (local.set $limit
        (i64.add (i64.shr_u (local.get $limit) (i64.const 1)) (i64.extend_i32_u (local.get $negative))))))
    (loop $digits
      (local.set $c (i32.sub (i32.load8_u (local.get $p)) (i32.const 48)))
      (br_if $notInt (i32.gt_u (local.get $c) (i32.const 9)))
      (br_if $notInt (i64.gt_u (local.get $v)
        (i64.div_u (i64.sub (local.get $limit) (i64.extend_i32_u (local.get $c))) (i64.const 10))))
      (local.set $v (i64.add (i64.mul (local.get $v) (i64.const 10)) (i64.extend_i32_u (local.get $c))))
      (loop $underscores
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (if (i32.lt_u (local.get $p) (local.get $end))
          (then
            (br_if $underscores (i32.eq (i32.load8_u (local.get $p)) (i32.const 95)))
            (br $digits)))))
    (if (local.get $negative) (then (local.set $v (i64.sub (i64.const 0) (local.get $v)))))
    (return (call $numInt (local.get $k) (local.get $v))))
  (if (i32.and (i32.ne (local.get $kind) (i32.const 0)) (i32.lt_u (local.get $kind) (i32.const 48)))
    (then (@fail "invalid integer") (return (call $undef))))
  (local.set $x (call $parseFloat (local.get $src) (local.get $len) (local.get $kind)))
  (if (f64.ne (local.get $x) (local.get $x))
    (then
      (if (i32.eqz (call $numNaN (local.get $src) (local.get $len)))
        (then
          (if (i32.eqz (local.get $kind)) (then (@fail "invalid number")) (else (@fail "invalid float")))
          (return (call $undef))))))
  (call $numFloat (select (local.get $kind) (i32.const 48) (local.get $kind)) (local.get $x)))

;; Convert a Form to a requested numeric kind. Never cross the floating
;; point boundary during an integer-to-integer conversion.
(func $numCast (param $k i32) (param $v i32) (result i32)
  (local $from i32) (local $word i64) (local $x f64)
  (local.set $from (call $kind (local.get $v)))
  (if (i32.eq (local.get $from) (i32.const 9))
    (then (return (call $parseNumber (local.get $k) (call $ptr (local.get $v)) (call $len (local.get $v))))))
  (if (i32.ge_u (local.get $from) (i32.const 48))
    (then
      (local.set $x (call $numReal (local.get $v)))
      (if (i32.ge_u (local.get $k) (i32.const 48))
        (then (return (call $numFloat (local.get $k) (local.get $x)))))
      ;; Clamp to the destination width. trunc_sat handles NaN and the
      ;; 64-bit maxima, which round up to powers of two as F64.
      (local.set $word (call $numMask (local.get $k)))
      (if (i32.lt_u (local.get $k) (i32.const 32))
        (then (return (call $numInt (local.get $k)
          (i64.trunc_sat_f64_u (f64.min (local.get $x) (f64.convert_i64_u (local.get $word))))))))
      (local.set $word (i64.shr_u (local.get $word) (i64.const 1)))
      (local.set $x (f64.min (local.get $x) (f64.convert_i64_s (local.get $word))))
      (local.set $x (f64.max (local.get $x) (f64.convert_i64_s (i64.xor (local.get $word) (i64.const -1)))))
      (return (call $numInt (local.get $k) (i64.trunc_sat_f64_s (local.get $x))))))
  (if (i32.and (i32.ne (local.get $from) (i32.const 3)) (i32.eqz (call $numIsInt (local.get $from))))
    (then (@fail "expected number") (return (call $undef))))
  (local.set $word (call $numWord (local.get $v)))
  (if (i32.lt_u (local.get $k) (i32.const 48))
    (then (return (call $numInt (local.get $k) (local.get $word)))))
  ;; Every integer in the finite binary16 range is exact in binary64.
  (if (i32.ne (local.get $k) (i32.const 49))
    (then (return (call $numFloat (local.get $k)
      (select (f64.convert_i64_s (local.get $word)) (f64.convert_i64_u (local.get $word))
              (i32.ge_u (local.get $from) (i32.const 32)))))))
  ;; Convert integers directly to F32 to avoid rounding twice.
  (call $num (local.get $k) (i64.extend_i32_u (i32.reinterpret_f32
    (select (f32.convert_i64_s (local.get $word)) (f32.convert_i64_u (local.get $word))
            (i32.ge_u (local.get $from) (i32.const 32)))))))

(func $numVector (param $v i32) (result i32)
  (local $out i32) (local $i i32) (local $item i32) (local $k i32)
  (local.set $k (call $kind (local.get $v)))
  (if (i32.and (i32.ne (local.get $k) (i32.const 12))
               (i32.gt_u (i32.sub (local.get $k) (i32.const 9)) (i32.const 1)))
    (then (@fail "invalid Vec cast") (return (call $undef))))
  (local.set $out (call $vec))
  (block $done (loop $items
    (br_if $done (i32.ge_u (local.get $i) (call $len (local.get $v))))
    (if (i32.eq (local.get $k) (i32.const 12))
      (then
        (local.set $item (call $vec))
        (call $vpush (local.get $item) (call $mkey (local.get $v) (local.get $i)))
        (call $vpush (local.get $item) (call $mval (local.get $v) (local.get $i))))
      (else
        (local.set $item (call $num (i32.const 19)
          (i64.load8_u (i32.add (call $ptr (local.get $v)) (local.get $i)))))))
    (call $vpush (local.get $out) (local.get $item))
    (local.set $i (i32.add (local.get $i) (i32.const 1)))
    (br $items)))
  (local.get $out))

;; A cast consumes the same U8 kind that %3 produces. Validate the target
;; before constructing a Form so arbitrary bytes never become heap kinds.
(func $cast (param $v i32) (param $kindForm i32) (result i32)
  (local $k i32) (local $target i32) (local $out i32)
  (if (i32.eqz (call $is (local.get $kindForm) (i32.const 19)))
    (then (return (call $undef))))
  (local.set $target (i32.load8_u offset=8 (local.get $kindForm)))
  (local.set $k (call $kind (local.get $v)))
  (if (i32.eq (local.get $k) (local.get $target)) (then (return (local.get $v))))
  (if (i32.or (call $numIsInt (local.get $target))
              (i32.le_u (i32.sub (local.get $target) (i32.const 48)) (i32.const 2)))
    (then (return (call $numCast (local.get $target) (local.get $v)))))
  (if (i32.eq (local.get $target) (i32.const 11)) (then (return (call $numVector (local.get $v)))))
  (if (i32.gt_u (i32.sub (local.get $target) (i32.const 8)) (i32.const 2))
    (then (@fail "invalid cast target") (return (call $undef))))
  (if (i32.le_u (i32.sub (local.get $k) (i32.const 8)) (i32.const 2))
    (then (return (call $bytes (local.get $target) (call $ptr (local.get $v)) (call $len (local.get $v))))))
  (if (i32.eq (local.get $target) (i32.const 10))
    (then (@fail "invalid Bin cast") (return (call $undef))))
  ;; Only scalars have a text cast. Tags and containers require >stor.
  (if (i32.and (i32.lt_u (local.get $k) (i32.const 16))
               (i32.gt_u (i32.sub (local.get $k) (i32.const 1)) (i32.const 2)))
    (then (@fail "expected number") (return (call $undef))))
  (call $writeNumber (local.tee $out (call $empty (local.get $target))) (local.get $v) (i32.const 0))
  (if (result i32) (i32.eq (local.get $target) (i32.const 8))
    (then (call $sym (local.get $out))) (else (local.get $out))))

;; Exponentiation by squaring in the same integer ring as multiplication.
(func $numPower (param $x i64) (param $exponent i64) (result i64)
  (local $acc i64)
  (local.set $acc (i64.const 1))
  (block $done (loop $powers
    (br_if $done (i64.eqz (local.get $exponent)))
    (if (i32.and (i32.wrap_i64 (local.get $exponent)) (i32.const 1))
      (then (local.set $acc (i64.mul (local.get $acc) (local.get $x)))))
    (local.set $x (i64.mul (local.get $x) (local.get $x)))
    (local.set $exponent (i64.shr_u (local.get $exponent) (i64.const 1)))
    (br $powers)))
  (local.get $acc))

(func $numFloatOp (param $op i32) (param $k i32) (param $x f64) (param $y f64) (result i32)
  (if (i32.eq (local.get $op) (i32.const 67))
    (then (return (call $numFloat (local.get $k) (f64.div (local.get $x) (local.get $y))))))
  (if (i32.eq (local.get $op) (i32.const 71))
    (then
      ;; STORM returns 1 for 1^NaN and (+/-1)^(+/-Inf). JS returns NaN.
      (if (i32.or (f64.eq (local.get $x) (f64.const 1))
                  (i32.and (f64.eq (local.get $x) (f64.const -1))
                           (f64.eq (f64.abs (local.get $y)) (f64.const inf))))
        (then (return (call $numFloat (local.get $k) (f64.const 1)))))
      (return (call $numFloat (local.get $k) (call $pow (local.get $x) (local.get $y))))))
  (if (i32.eq (local.get $op) (i32.const 75))
    (then (return (call $bool (f64.le (local.get $x) (local.get $y))))))
  (@fail "expected integer")
  (call $undef))

;; Both / and /% use the same quotient. Only /% also needs a remainder.
(func $numDivision (param $op i32) (param $k i32) (param $x i64) (param $y i64) (result i32)
  (local $q i64) (local $quotient i32)
  (if (i64.eqz (local.get $y)) (then (@fail "division by zero") (return (call $undef))))
  ;; WebAssembly traps on low(I64) / -1. Wrap like the narrower widths.
  (if (i32.ge_u (local.get $k) (i32.const 32))
    (then
      (if (i64.eq (local.get $y) (i64.const -1))
        (then (local.set $q (i64.sub (i64.const 0) (local.get $x))))
        (else (local.set $q (i64.div_s (local.get $x) (local.get $y))))))
    (else (local.set $q (i64.div_u (local.get $x) (local.get $y)))))
  (local.set $quotient (call $numInt (local.get $k) (local.get $q)))
  (if (i32.eq (local.get $op) (i32.const 67)) (then (return (local.get $quotient))))
  (call $push (local.get $quotient))
  ;; x - q*y gives the signed or unsigned remainder even when q wrapped.
  (call $numInt (local.get $k) (i64.sub (local.get $x) (i64.mul (local.get $q) (local.get $y)))))

(func $numIntOp (param $op i32) (param $k i32) (param $x i64) (param $y i64) (result i32)
  (local $signed i32)
  (if (i32.le_u (local.get $op) (i32.const 70))
    (then (return (call $numDivision (local.get $op) (local.get $k) (local.get $x) (local.get $y)))))
  (local.set $signed (i32.ge_u (local.get $k) (i32.const 32)))
  (if (i32.eq (local.get $op) (i32.const 71))
    (then
      (if (i32.and (local.get $signed) (i64.lt_s (local.get $y) (i64.const 0)))
        (then (@fail "negative integer exponent") (return (call $undef))))
      (return (call $numInt (local.get $k) (call $numPower (local.get $x) (local.get $y))))))
  (if (i32.eq (local.get $op) (i32.const 75))
    (then (return (call $bool (select (i64.le_s (local.get $x) (local.get $y))
                                      (i64.le_u (local.get $x) (local.get $y)) (local.get $signed))))))
  (if (i32.eq (local.get $op) (i32.const 77))
    (then (return (call $numInt (local.get $k) (i64.and (local.get $x) (local.get $y))))))
  ;; %78 is the last binary integer operation.
  (call $numInt (local.get $k) (i64.or (local.get $x) (local.get $y))))

(func $numShift (param $op i32) (param $k i32) (param $x i64) (param $n i64) (result i32)
  (local $amount i64)
  ;; Only the low six bits of a shift count can affect the result.
  (local.set $amount (i64.and (local.get $n) (i64.sub (call $numWidth (local.get $k)) (i64.const 1))))
  (if (i32.eq (local.get $op) (i32.const 80))
    (then (return (call $numInt (local.get $k) (i64.shl (local.get $x) (local.get $amount))))))
  (call $numInt (local.get $k)
    (select (i64.shr_s (local.get $x) (local.get $amount))
            (i64.shr_u (local.get $x) (local.get $amount))
            (i32.ge_u (local.get $k) (i32.const 32)))))

;; The four basic operations take same-kind operands and produce one result.
;; For add, subtract and multiply the low bits are independent of signedness.
(func $basic (param $op i32) (param $a i32) (param $b i32) (result i32)
  (local $k i32) (local $x f64) (local $y f64) (local $p i32) (local $end i32)
  local.get $a call $kind local.tee $k local.get $b call $kind i32.ne if
    (@fail "kind mismatch") call $undef return
  end
  local.get $k i32.const 48 i32.ge_u if
    local.get $k i32.const 48 i32.eq if
      local.get $a f64.load offset=8 local.set $x
      local.get $b f64.load offset=8 local.set $y
    else
      local.get $a call $numReal local.set $x
      local.get $b call $numReal local.set $y
    end
    block $pack (result f64)
      local.get $op i32.const 64 i32.eq if
        local.get $x local.get $y f64.add br $pack
      end
      local.get $op i32.const 65 i32.eq if
        local.get $x local.get $y f64.sub br $pack
      end
      local.get $op i32.const 66 i32.eq if
        local.get $x local.get $y f64.mul br $pack
      end
      local.get $x local.get $y f64.lt call $bool return
    end
    local.set $x
    local.get $k i32.const 48 i32.eq if
      ;; A binary64 result needs just a fixed-size Form. Keep the common
      ;; bump and stores together. The general allocator handles page growth.
      global.get $heap local.tee $p i32.const 16 i32.add local.tee $end
      memory.size i32.const 16 i32.shl i32.le_u if
        local.get $end global.set $heap
        local.get $p i64.const 48 i64.store
        local.get $p local.get $x f64.store offset=8
        local.get $p return
      end
    end
    local.get $k local.get $x call $numFloat return
  end
  local.get $k i32.const 16 i32.ge_u if
    local.get $op i32.const 64 i32.eq if
      local.get $k local.get $a call $bits local.get $b call $bits i64.add call $numInt return
    end
    local.get $op i32.const 65 i32.eq if
      local.get $k local.get $a call $bits local.get $b call $bits i64.sub call $numInt return
    end
    local.get $op i32.const 66 i32.eq if
      local.get $k local.get $a call $bits local.get $b call $bits i64.mul call $numInt return
    end
    local.get $k i32.const 32 i32.lt_u if
      local.get $a call $bits local.get $b call $bits i64.lt_u call $bool return
    end
    local.get $a call $numWord local.get $b call $numWord i64.lt_s call $bool return
  end
  (if (i32.and (i32.eq (local.get $op) (i32.const 64))
               (i32.le_u (i32.sub (local.get $k) (i32.const 9)) (i32.const 3)))
    (then (return (call $concat (local.get $a) (local.get $b)))))
  (@fail "invalid operand") call $undef)
(func $isBasic (param $op i32) (result i32)
  local.get $op i32.const 64 i32.sub i32.const 2 i32.le_u
  local.get $op i32.const 72 i32.eq i32.or)
(func $numBinary (param $op i32) (param $a i32) (param $b i32) (result i32)
  (local $k i32)
  local.get $op call $isBasic if
    local.get $op local.get $a local.get $b call $basic return
  end
  (if (i32.eq (local.get $op) (i32.const 68))
    (then (return (call $cast (local.get $a) (local.get $b)))))
  (if (i32.eq (local.get $op) (i32.const 74))
    (then (return (call $bool (call $eq (local.get $a) (local.get $b))))))
  (local.set $k (call $kind (local.get $a)))
  (if (i32.ge_u (local.get $op) (i32.const 80))
    (then
      (if (i32.eqz (i32.and (call $numIsInt (local.get $k)) (call $numIsInt (call $kind (local.get $b)))))
        (then (@fail "expected integer") (return (call $undef))))
      (return (call $numShift (local.get $op) (local.get $k)
        (call $numWord (local.get $a)) (call $bits (local.get $b))))))
  (if (i32.ne (local.get $k) (call $kind (local.get $b)))
    (then (@fail "kind mismatch") (return (call $undef))))
  ;; The operands have the same kind. Only signed integers need sign extension.
  (if (i32.le_u (i32.sub (local.get $k) (i32.const 16)) (i32.const 3))
    (then (return (call $numIntOp (local.get $op) (local.get $k)
      (call $bits (local.get $a)) (call $bits (local.get $b))))))
  (if (i32.le_u (i32.sub (local.get $k) (i32.const 32)) (i32.const 3))
    (then (return (call $numIntOp (local.get $op) (local.get $k)
      (call $numWord (local.get $a)) (call $numWord (local.get $b))))))
  (if (i32.eq (local.get $k) (i32.const 48))
    (then (return (call $numFloatOp (local.get $op) (local.get $k)
      (f64.load offset=8 (local.get $a)) (f64.load offset=8 (local.get $b))))))
  (if (i32.gt_u (local.get $k) (i32.const 48))
    (then (return (call $numFloatOp (local.get $op) (local.get $k)
      (call $numReal (local.get $a)) (call $numReal (local.get $b))))))
  (if (i32.eq (local.get $k) (i32.const 3))
    (then
      (if (i32.eq (local.get $op) (i32.const 77))
        (then (return (call $bool (i32.and (i32.load offset=8 (local.get $a)) (i32.load offset=8 (local.get $b)))))))
      (if (i32.eq (local.get $op) (i32.const 78))
        (then (return (call $bool (i32.or (i32.load offset=8 (local.get $a)) (i32.load offset=8 (local.get $b)))))))))
  (@fail "invalid operand")
  (call $undef))

(func $numNot (param $v i32) (result i32)
  (local $k i32)
  (local.set $k (call $kind (local.get $v)))
  (if (i32.eq (local.get $k) (i32.const 3))
    (then (return (call $bool (i64.eqz (call $bits (local.get $v)))))))
  (if (call $numIsInt (local.get $k))
    (then (return (call $numInt (local.get $k) (i64.xor (call $bits (local.get $v)) (i64.const -1))))))
  (@fail "expected int or bool")
  (call $undef))

;; Pop the operands together. The stack is contiguous, so binary operations
;; can read the pair from consecutive slots with a single bounds check.
(func $numeric (param $op i32)
  (local $a i32) (local $first i32) (local $result i32) (local $n i32) (local $stack i32) (local $unary i32)
  ;; Reject unused slots in the numeric range before consuming operands.
  (if (i32.or (i32.eq (local.get $op) (i32.const 69))
              (i32.or (i32.eq (local.get $op) (i32.const 73)) (i32.eq (local.get $op) (i32.const 76))))
    (then (call $dispatchOther (local.get $op)) (return)))
  (local.set $n (call $len (local.tee $stack (global.get $data))))
  (local.set $unary (i32.eq (local.get $op) (i32.const 79)))
  (local.set $n (i32.sub (local.get $n) (select (i32.const 1) (i32.const 2) (local.get $unary))))
  (if (i32.lt_s (local.get $n) (i32.const 0))
    (then
      (if (local.get $unary) (then (@fail "expected 1 operand"))
                             (else (@fail "expected 2 operands")))
      (return)))
  (call $setLen (local.get $stack) (local.get $n))
  (local.set $a (i32.load (local.tee $first (call $slot (local.get $n)))))
  (if (local.get $unary)
    (then (local.set $result (call $numNot (local.get $a))))
    (else
      (local.set $result (call $numBinary (local.get $op)
        (local.get $a) (i32.load offset=4 (local.get $first))))))
  ;; /% has already pushed the quotient into the first vacated slot.
  (call $pushResult (local.get $result)))
