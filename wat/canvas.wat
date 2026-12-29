;; Up to 1024 × 1024 cells at 24 px, plus both grid axes and the background.
;; Six optional host words. Rectangles and label pairs accumulate as JSON,
;; so presenting a frame never walks an extra tree of temporary Forms.
(global $ioWidth (mut i32) (i32.const 0))
(global $ioHeight (mut i32) (i32.const 0))
(global $ioDelay (mut i32) (i32.const 0))
(global $ioRects (mut i32) (i32.const 0))
(global $ioRectCount (mut i32) (i32.const 0))
(global $ioLabels (mut i32) (i32.const 0))
(global $ioLabelCount (mut i32) (i32.const 0))
(global $ioEvents (mut i32) (i32.const 0))

(func $ioGC
  (global.set $ioContexts (call $copy (global.get $ioContexts)))
  (global.set $ioRects (call $copy (global.get $ioRects)))
  (global.set $ioLabels (call $copy (global.get $ioLabels)))
  (global.set $ioEvents (call $copy (global.get $ioEvents))))

(func $resetIO
  (global.set $ioContexts (i32.const 0))
  (global.set $ioRects (i32.const 0))
  (global.set $ioLabels (i32.const 0))
  (global.set $ioEvents (i32.const 0))
  (global.set $ioWidth (i32.const 0))
  (global.set $ioHeight (i32.const 0))
  (global.set $ioDelay (i32.const 0))
  (global.set $ioRectCount (i32.const 0))
  (global.set $ioLabelCount (i32.const 0)))

(func $setupCanvas
  (if (global.get $ioEvents) (then return))
  (global.set $ioRects (call $buffer))
  (global.set $ioLabels (call $buffer))
  (global.set $ioEvents (call $vec)))

(func $event (param $f i32)
  (call $vpush (global.get $ioEvents) (local.get $f)))

;; Validate before narrowing to i32. In particular a large U64 must never
;; wrap into a valid pixel coordinate or into the special pause delay of -1.
(func $ioArg (param $depth i32) (param $min i32) (param $max i32) (result i32)
  (local $f i32) (local $k i32) (local $v i64)
  (local.set $k (call $kind (local.tee $f (call $peek (local.get $depth)))))
  (if (i32.eqz (call $numIsInt (local.get $k)))
    (then (@fail "expected integer") (return (i32.const 0))))
  (local.set $v (call $numWord (local.get $f)))
  (if (i32.or
        (i32.and (i32.eq (local.get $k) (i32.const 16)) (i64.lt_s (local.get $v) (i64.const 0)))
        (i32.or (i64.lt_s (local.get $v) (i64.extend_i32_s (local.get $min)))
                (i64.gt_s (local.get $v) (i64.extend_i32_s (local.get $max)))))
    (then (@fail "canvas value out of range") (return (i32.const 0))))
  (i32.wrap_i64 (local.get $v)))

(func $ioColor (param $f i32) (result i32)
  (local $p i32) (local $end i32) (local $c i32)
  (block $invalid
    (br_if $invalid (i32.ne (call $kind (local.get $f)) (i32.const 9)))
    (br_if $invalid (i32.ne (call $len (local.get $f)) (i32.const 7)))
    (local.set $p (call $ptr (local.get $f)))
    (br_if $invalid (i32.ne (i32.load8_u (local.get $p)) (i32.const 35)))
    (local.set $end (i32.add (local.get $p) (i32.const 6)))
    (loop $hex
      (local.set $c (i32.load8_u (local.tee $p (i32.add (local.get $p) (i32.const 1)))))
      (br_if $invalid
        (i32.and (i32.gt_u (i32.sub (local.get $c) (i32.const 48)) (i32.const 9))
                 (i32.gt_u (i32.sub (i32.or (local.get $c) (i32.const 32)) (i32.const 97)) (i32.const 5))))
      (br_if $hex (i32.lt_u (local.get $p) (local.get $end))))
    (return (call $ptr (local.get $f))))
  (@fail "expected #rrggbb")
  (i32.const 0))

(func $ioClearRects
  (global.set $ioRectCount (i32.const 0))
  (call $setLen (global.get $ioRects) (i32.const 0)))

(func $ioField (param $p i32) (param $n i32) (result i32)
  (i32.store8 (local.tee $p (i32.sub (local.get $p) (i32.const 1))) (i32.const 44))
  (call $ioPrependInt (local.get $p) (local.get $n)))

;; A validated rectangle fits in 34 bytes including a possible leading comma.
;; Format it right to left in scratch space and grow the output at most once.
(func $ioRect (param $x i32) (param $y i32) (param $w i32) (param $h i32) (param $color i32)
  (local $p i32)
  (i32.store8 (i32.const 182) (i32.const 34))
  (memory.copy (i32.const 183) (local.get $color) (i32.const 7))
  (i32.store8 (i32.const 190) (i32.const 34))
  (i32.store8 (i32.const 191) (i32.const 93))
  (local.set $p (call $ioField (i32.const 182) (local.get $h)))
  (local.set $p (call $ioField (local.get $p) (local.get $w)))
  (local.set $p (call $ioField (local.get $p) (local.get $y)))
  (local.set $p (call $ioField (local.get $p) (local.get $x)))
  (i32.store8 (local.tee $p (i32.sub (local.get $p) (i32.const 1))) (i32.const 91))
  (if (global.get $ioRectCount)
    (then (i32.store8 (local.tee $p (i32.sub (local.get $p) (i32.const 1))) (i32.const 44))))
  (call $write (global.get $ioRects) (local.get $p) (i32.sub (i32.const 192) (local.get $p)))
  (global.set $ioRectCount (i32.add (global.get $ioRectCount) (i32.const 1))))

(func $ioSize
  (local $w i32) (local $h i32)
  (if (i32.lt_u (call $len (global.get $data)) (i32.const 2))
    (then (@fail "canvas-size needs width and height") (return)))
  (local.set $w (call $ioArg (i32.const 1) (i32.const 1) (i32.const 24576)))
  (local.set $h (call $ioArg (i32.const 0) (i32.const 1) (i32.const 24576)))
  (if (global.get $status) (then return))
  (drop (call $pop))
  (drop (call $pop))
  (global.set $ioWidth (local.get $w))
  (global.set $ioHeight (local.get $h))
  (call $ioClearRects))

(func $ioClear
  (local $color i32)
  (if (i32.eqz (global.get $ioWidth))
    (then (@fail "call canvas-size first") (return)))
  (if (i32.eqz (call $len (global.get $data)))
    (then (@fail "canvas-clear needs color") (return)))
  (local.set $color (call $ioColor (call $peek (i32.const 0))))
  (if (global.get $status) (then return))
  (drop (call $pop))
  (call $ioClearRects)
  (call $ioRect (i32.const 0) (i32.const 0) (global.get $ioWidth) (global.get $ioHeight) (local.get $color)))

(func $ioDraw
  (local $x i32) (local $y i32) (local $w i32) (local $h i32) (local $color i32)
  (if (i32.eqz (global.get $ioWidth))
    (then (@fail "call canvas-size first") (return)))
  (if (i32.lt_u (call $len (global.get $data)) (i32.const 5))
    (then (@fail "canvas-rect needs x y w h color") (return)))
  (if (i32.ge_u (global.get $ioRectCount) (i32.const 1050625))
    (then (@fail "too many rectangles") (return)))
  ;; Argument checks leave the stack intact and $fault keeps the first error.
  (local.set $x (call $ioArg (i32.const 4) (i32.const -24576) (i32.const 24576)))
  (local.set $y (call $ioArg (i32.const 3) (i32.const -24576) (i32.const 24576)))
  (local.set $w (call $ioArg (i32.const 2) (i32.const 0) (i32.const 24576)))
  (local.set $h (call $ioArg (i32.const 1) (i32.const 0) (i32.const 24576)))
  (local.set $color (call $ioColor (call $peek (i32.const 0))))
  (if (global.get $status) (then return))
  (call $ioRect (local.get $x) (local.get $y) (local.get $w) (local.get $h) (local.get $color))
  (call $setLen (global.get $data) (i32.sub (call $len (global.get $data)) (i32.const 5))))

(func $ioLabel
  (local $name i32) (local $text i32)
  (block $invalid
    (br_if $invalid (i32.lt_u (call $len (global.get $data)) (i32.const 2)))
    (br_if $invalid (i32.ne (call $kind (local.tee $name (call $peek (i32.const 1)))) (i32.const 9)))
    (br_if $invalid (i32.ne (call $kind (local.tee $text (call $peek (i32.const 0)))) (i32.const 9)))
    (if (i32.ge_u (global.get $ioLabelCount) (i32.const 256))
      (then (@fail "too many labels") (return)))
    (if (global.get $ioLabelCount) (then (call $byte (global.get $ioLabels) (i32.const 44))))
    (call $byte (global.get $ioLabels) (i32.const 91))
    (call $ioQuote (global.get $ioLabels) (local.get $name))
    (call $byte (global.get $ioLabels) (i32.const 44))
    (call $ioQuote (global.get $ioLabels) (local.get $text))
    (call $byte (global.get $ioLabels) (i32.const 93))
    (global.set $ioLabelCount (i32.add (global.get $ioLabelCount) (i32.const 1)))
    (drop (call $pop))
    (drop (call $pop))
    (return))
  (@fail "canvas-label needs name and text"))

(func $ioFrame
  (local $delay i32)
  (if (i32.eqz (call $len (global.get $data)))
    (then (@fail "frame needs delay in ms") (return)))
  (local.set $delay (call $ioArg (i32.const 0) (i32.const -1) (i32.const 2147483647)))
  (if (global.get $status) (then return))
  (drop (call $pop))
  (global.set $ioDelay (local.get $delay))
  (global.set $status (i32.const 3))) ;; YIELDED

(func $canvas (param $op i32)
  (local $input i32)
  (if (i32.eq (local.get $op) (i32.const 128)) (then (call $ioSize) (return)))
  (if (i32.eq (local.get $op) (i32.const 129)) (then (call $ioClear) (return)))
  (if (i32.eq (local.get $op) (i32.const 130)) (then (call $ioDraw) (return)))
  (if (i32.eq (local.get $op) (i32.const 131)) (then (call $ioLabel) (return)))
  (if (i32.eq (local.get $op) (i32.const 132))
    (then
      (local.set $input (call $vshift (global.get $ioEvents)))
      (call $push (if (result i32) (local.get $input) (then (local.get $input)) (else (call $undef))))
      (return)))
  (if (i32.eq (local.get $op) (i32.const 133)) (then (call $ioFrame) (return)))
  (@fail "unknown canvas op"))

;; Deliver [status, error, frame] as one string. Only the dimensions,
;; input queue and private buffer capacity survive across frames.
(func $packet (result i32)
  (local $out i32)
  (local.set $out (call $buffer))
  (call $reserveBytes (local.get $out)
    (i32.add (i32.const 128)
      (i32.add (call $len (global.get $ioRects)) (call $len (global.get $ioLabels)))))
  (call $byte (local.get $out) (i32.const 91))
  (call $ioQuote (local.get $out) (call $ioStatus))
  (call $byte (local.get $out) (i32.const 44))
  (if (i32.eq (global.get $status) (i32.const 1))
    (then (call $ioQuote (local.get $out) (global.get $faultMsg)))
    (else (call $writeLiteral (local.get $out) (@ref "\"\""))))
  (call $writeLiteral (local.get $out) (@ref ",{\"width\":"))
  (call $ioInt (local.get $out) (global.get $ioWidth))
  (call $writeLiteral (local.get $out) (@ref ",\"height\":"))
  (call $ioInt (local.get $out) (global.get $ioHeight))
  (call $writeLiteral (local.get $out) (@ref ",\"delay\":"))
  (call $ioInt (local.get $out) (global.get $ioDelay))
  (call $writeLiteral (local.get $out) (@ref ",\"rects\":["))
  (call $append (local.get $out) (global.get $ioRects))
  (call $writeLiteral (local.get $out) (@ref "],\"labels\":["))
  (call $append (local.get $out) (global.get $ioLabels))
  (call $writeLiteral (local.get $out) (@ref "]}]"))
  (call $ioClearRects)
  (call $setLen (global.get $ioLabels) (i32.const 0))
  (global.set $ioLabelCount (i32.const 0))
  (global.set $ioDelay (i32.const 0))
  (local.get $out))
