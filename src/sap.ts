export enum Type {
  Tag = 0,
  Undef = 1,
  Null = 2,
  Bool = 3,
  Sym = 8,
  Str = 9,
  Bin = 10,
  Vec = 11,
  Map = 12,
  U64 = 16,
  U32 = 17,
  U16 = 18,
  U8 = 19,
  I64 = 32,
  I32 = 33,
  I16 = 34,
  I8 = 35,
  F64 = 48,
  F32 = 49,
  F16 = 50,
}

type Tag = [Type.Tag, string, Sap];
type Undef = [Type.Undef];
type Null = [Type.Null];
type Bool = [Type.Bool, boolean];
type Sym = [Type.Sym, string];
type Str = [Type.Str, string];
type Bin = [Type.Bin, string];
type Vec = [Type.Vec, ...Sap[]];
type SMap = [Type.Map, ...Sap[]];
type U64 = [Type.U64, string];
type U32 = [Type.U32, string];
type U16 = [Type.U16, string];
type U8 = [Type.U8, string];
type I64 = [Type.I64, string];
type I32 = [Type.I32, string];
type I16 = [Type.I16, string];
type I8 = [Type.I8, string];
type F64 = [Type.F64, string];
type F32 = [Type.F32, string];
type F16 = [Type.F16, string];

export type Sap =
  | Tag
  | Undef
  | Null
  | Bool
  | Sym
  | Str
  | Bin
  | Vec
  | SMap
  | U64
  | U32
  | U16
  | U8
  | I64
  | I32
  | I16
  | I8
  | F64
  | F32
  | F16;

// Only the trusted score reader emits records. Edited programs return vectors and primitives.
export function unpack(value: Sap, records = false): unknown {
  const kind = value[0];
  if (kind === Type.Vec) {
    const items = [];
    for (let i = 1; i < value.length; i++) items.push(unpack(value[i] as Sap, records));
    return items;
  }
  if (records && kind === Type.Map) {
    const entries = [];
    for (let i = 1; i < value.length; i += 2) {
      entries.push([unpack(value[i] as Sap), unpack(value[i + 1] as Sap, true)]);
    }
    return Object.fromEntries(entries);
  }
  if (kind === Type.Str || kind === Type.Bool) return value[1];
  if (kind === Type.Undef) return undefined;
  if (kind === Type.Null) return null;
  if (kind >= Type.U64) return Number(value[1]);
  throw Error("Unexpected value from STORM.");
}
