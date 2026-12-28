import std/[strutils, unittest], best, form, sap, snapshot, stor, storm

suite "SAP snapshots":
  test "numeric payloads and tags remain quoted at full precision":
    let value = "[ #u64 18446744073709551615 #i64 -9223372036854775808 #f32 1.5 %64 ]".parse.parse[0][0]
    check value.refer.sap == """[11,[16,"18446744073709551615"],[32,"-9223372036854775808"],[49,"1.5"],[0,"6",[19,"64"]]]"""

  test "preserves map order, string escaping and boolean literals":
    let value = "{ key 'one\\ntwo other [ #t #f #n #u ] }".parse.parse[0][0]
    check value.refer.sap == """[12,[8,"key"],[9,"one\ntwo"],[8,"other"],[11,[3,true],[3,false],[2],[1]]]"""

suite "worker snapshots":
  test "sends the first contexts and replaces them even at the same depth":
    var vm = initVM()
    var display: Display
    display.update(vm)
    check display.buffer == """[11,[9,"RUNNING"],[16,"0"],[19,"0"],[1],[11],[11],[11]]"""
    vm.addr.stream_in("{ x 'one } %8 'data %9 { x 'two } %8 x".parse.parse[0])
    vm.addr.advance(2)
    display.update(vm)
    check display.buffer.contains("""[11,[12,[8,"x"],[9,"one"]]]""")
    vm.addr.advance(1)
    display.update(vm)
    check display.buffer.contains(""",null,[11,[9,"data"]],""")
    vm.addr.advance()
    display.update(vm)
    check display.buffer.endsWith("""[11,[12,[8,"x"],[9,"two"]]],[11,[9,"data"],[9,"two"]],[11]]""")

  test "escapes control bytes in messages without altering SAP values":
    var vm = initVM()
    var display: Display
    vm.addr.stream_in("'a\\00b '☃ 'oops\\01 %7".parse.parse[0])
    vm.addr.advance()
    display.update(vm)
    check display.buffer == """[11,[9,"FAULT"],[16,"4"],[19,"7"],[9,"oops\u0001"],[11],[11,[9,"a\u0000b"],[9,"☃"]],[11]]"""
