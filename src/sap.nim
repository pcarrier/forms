import std/[deques, tables], form, jsony

# SAP encodes numeric payloads as strings, including 64-bit values.
proc addNumber(str: var string, n: SomeNumber) =
  str.add(",\"")
  when n is SomeFloat:
    str.add($n)
  else:
    str.dumpHook(n)
  str.add('"')

proc addSap*(str: var string, r: Form)

proc addItems(str: var string, items: RefDeq) =
  for item in items:
    str.add(',')
    str.addSap(item[])

proc addSap*(str: var string, items: RefDeq) =
  str.add("[" & $Vec.ord)
  str.addItems(items)
  str.add(']')

proc addSap*(str: var string, r: Form) =
  str.add('[')
  str.dumpHook(r.kind.ord)
  case r.kind:
  of Tag:
    str.addNumber(r.tag)
    str.add(',')
    str.addSap(r.tagged[])
  of Undef, Null: discard
  of Bool:
    if r.b:
      str.add(",true")
    else:
      str.add(",false")
  of Sym:
    str.add(',')
    str.dumpHook(r.sym)
  of Str:
    str.add(',')
    str.dumpHook(r.str)
  of Bin:
    str.add(',')
    str.dumpHook(r.bin)
  of Vec:
    str.addItems(r.vec)
  of Map:
    for k, v in r.map.pairs:
      str.add(',')
      str.addSap(k[])
      str.add(',')
      str.addSap(v[])
  of U64: str.addNumber(r.u64)
  of I64: str.addNumber(r.i64)
  of F64: str.addNumber(r.f64)
  of U32: str.addNumber(r.u32)
  of I32: str.addNumber(r.i32)
  of F32: str.addNumber(r.f32)
  of U16: str.addNumber(r.u16)
  of I16: str.addNumber(r.i16)
  of F16: str.addNumber(r.f16)
  of U8: str.addNumber(r.u8)
  of I8: str.addNumber(r.i8)
  str.add(']')

proc sap*(r: Ref): string =
  result.addSap(r[])
