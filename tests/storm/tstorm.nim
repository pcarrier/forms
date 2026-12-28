import std/[deques, unittest], best, form, stor, storm

proc load(vm: var VM, source: string) =
  vm.addr.stream_in(source.parse.parse[0])

suite "STORM":
  test "each-kv quotes symbols and executable values in insertion order":
    const stork = staticRead("../../src/stork.stor")
    var vm = initVM()
    vm.load(stork)
    vm.load("literal missing { a %7 b ( %0 ) } [ swap ] each-kv { } [ %7 ] each-kv 'end")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ missing %7 a ( %0 ) b 'end ]"

  test "each-kv can step through the body and resume the original continuation":
    var vm = initVM()
    vm.load("{ 'x #t 'y #f } [ %51 ] %26 'end")
    vm.addr.advance(3)
    check vm.step == 3
    check vm.data.len == 0
    vm.addr.advance(4)
    check vm.data.reform.print == "[ #t 'x ]"
    vm.addr.advance(4)
    check vm.data.reform.print == "[ #t 'x #f 'y ]"
    vm.addr.advance()
    check vm.data.reform.print == "[ #t 'x #f 'y 'end ]"

  test "frequencies counts equal forms and dissoc leaves other owners intact":
    const stork = staticRead("../../src/stork.stor")
    var vm = initVM()
    vm.load(stork)
    vm.load("[ ] frequencies [ #u8 1 #u16 1 #u8 1 'x 'x ] frequencies")
    vm.load("dup 'x dissoc 'absent dissoc")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data[0].print == "{ }"
    check vm.data[1].print == "{ #u8 1 #u64 2 #u16 1 #u64 1 'x #u64 2 }"
    check vm.data[2].print == "{ #u8 1 #u64 2 #u16 1 #u64 1 }"

  test "collection primitives report missing or ill-typed arguments":
    for program in ["%19", "%26", "%27", "%28", "[ ] [ ] %26", "{ } #f %26",
                    "{ } %27", "[ ] 'key %28"]:
      var vm = initVM()
      vm.load(program)
      vm.addr.advance()
      check vm.status == FAULT

  test "inclusive comparisons respect operand order and equality":
    var vm = initVM()
    const stork = staticRead("../../src/stork.stor")
    vm.load(stork)
    vm.load("""
      #u16 2 #u16 3 <= #u16 3 #u16 3 <= #u16 4 #u16 3 <=
      #u16 2 #u16 3 >= #u16 3 #u16 3 >= #u16 4 #u16 3 >=
    """)
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ #t #t #f #f #t #t ]"

  test "js faults without an evaluator or with invalid arguments":
    var plain = initVM()
    plain.load("'source %13 'tail")
    plain.addr.advance()
    check plain.status == FAULT
    check plain.fault == "js requires a JavaScript evaluator"
    check plain.stream.reform.print == "[ 'tail ]"

    for program in ["%13", "#u8 1 %13"]:
      var vm = initVM()
      var called = false
      vm.evalJS = proc(source: string) = called = true
      vm.load(program)
      vm.addr.advance()
      check vm.status == FAULT
      check not called

  test "js and %13 consume their source and continue in the same step budget":
    const stork = staticRead("../../src/stork.stor")
    var vm = initVM()
    var calls: seq[string]
    vm.evalJS = proc(source: string) = calls.add(source)
    vm.load(stork)
    vm.addr.advance()
    let start = vm.step
    vm.load("'first %13 'second js 'tail")
    vm.addr.advance(4)
    check vm.step == start + 4
    check calls == @["first"]
    check vm.data.reform.print == "[ 'second ]"
    check vm.stream.reform.print == "[ %13 'tail ]"
    vm.addr.advance(2)
    check vm.status == HALT
    check vm.step == start + 6
    check calls == @["first", "second"]
    check vm.data.reform.print == "[ 'tail ]"

  test "stepping through aliases leaves the next form at the front":
    var vm = initVM()
    vm.load("{ a b b %0 } %8 a 'tail")
    vm.addr.advance(3)
    check vm.stream.reform.print == "[ b 'tail ]"
    vm.addr.advance(1)
    check vm.stream.reform.print == "[ %0 'tail ]"
    vm.addr.advance(1)
    check vm.status == HALT
    check vm.step == 5
    vm.addr.advance()
    check vm.data.reform.print == "[ 'tail ]"

  test "alias loops respect the step limit and missing aliases preserve the tail":
    var vm = initVM()
    vm.load("{ a a } %8 a 'tail")
    vm.addr.advance(10000)
    check vm.step == 10000
    check vm.stream.reform.print == "[ a 'tail ]"
    vm = initVM()
    vm.load("{ a missing } %8 a 'tail")
    vm.addr.advance()
    check vm.status == FAULT
    check vm.step == 4
    check vm.fault == "undefined symbol missing"
    check vm.stream.reform.print == "[ 'tail ]"

  test "nested eval counts the lookup but leaves its result pending":
    var vm = initVM()
    vm.load("{ x 'ok } %8 'x %94 %2 'tail")
    vm.addr.advance(5)
    check vm.step == 6
    check vm.stream.reform.print == "[ 'ok 'tail ]"

  test "lookup falls through scopes and respects shadowing":
    var vm = initVM()
    vm.load("{ x 'outer y 'other } %8 { x 'inner } %8 x y %9 x missing")
    vm.addr.advance()
    check vm.data.reform.print == "[ 'inner 'other 'outer ]"
    check vm.status == FAULT
    check vm.fault == "undefined symbol missing"

  test "the same executable observes changes in scope":
    var vm = initVM()
    vm.load("{ x 'outer readX ( x ) } %8 readX { x 'inner } %8 readX %9 readX")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ 'outer 'inner 'outer ]"

  test "become replaces bindings even for a symbol already executed":
    var vm = initVM()
    let x = formSym("x").refer
    vm.load("{ x 'before } %8")
    vm.stream.addLast(x)
    let cont = "[ [ ] [ { x 'after } ] [ ] ]".parse.parse[0][0].refer
    cont.vec[2].vec.addLast(x)
    vm.stream.addLast(cont)
    vm.load("%12")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ 'after ]"

  test "tucked and executable forms run in order, one step at a time":
    var vm = initVM()
    vm.load("'last")
    vm.addr.tuck_in("( 'a 'b ) [ 'c 'd ] %2 ( )".parse.parse[0])
    vm.addr.advance(1)
    check vm.stream.reform.print == "[ 'a 'b [ 'c 'd ] %2 ( ) 'last ]"
    vm.addr.advance(4)
    check vm.step == 6 # %2 also evaluates its argument.
    check vm.stream.reform.print == "[ 'c 'd ( ) 'last ]"
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ 'a 'b 'c 'd 'last ]"

  test "editing a copy leaves the original vector and map intact":
    var vm = initVM()
    vm.load("[ 'a 'b ] #u8 0 %49 'l %22 'r %24")
    vm.addr.advance()
    check vm.data.reform.print == "[ [ 'a 'b ] [ 'l 'a 'b 'r ] ]"
    vm.load("%23 %48 %25 %48 #u8 1 'c %30")
    vm.load("{ 'k 'before } #u8 0 %49 'k 'after %30")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ [ 'a 'b ] [ 'a 'c ] { 'k 'before } { 'k 'after } ]"

  test "container operations preserve references held outside the VM":
    var vm = initVM()
    let original = "[ 'a 'b ]".parse.parse[0][0].refer
    vm.data.addLast(original)
    vm.load("%23 %51 [ 'c ] %64")
    vm.addr.advance()
    check vm.status == HALT
    check original.print == "[ 'a 'b ]"
    check vm.data.reform.print == "[ 'a [ 'b 'c ] ]"

  test "adding shared containers does not edit the program or an alias":
    var vm = initVM()
    vm.load("{ v [ 'a ] m { 'k 'old } } %8 v v %64 v m { 'k 'new } %64 m")
    vm.addr.advance()
    check vm.status == HALT
    check vm.data.reform.print == "[ [ 'a 'a ] [ 'a ] { 'k 'new } { 'k 'old } ]"
