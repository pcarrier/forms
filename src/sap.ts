import { roundHalf } from "../wat/runtime.js";

export enum Type {
  Tag = 0, Undef, Null, Bool,
  Sym = 8, Str, Bin, Vec, Map,
  U64 = 16, U32, U16, U8,
  I64 = 32, I32, I16, I8,
  F64 = 48, F32, F16,
}

// SAP encodes numbers as decimal strings.
export type Sap =
  | [Type.Tag, string, Sap]
  | [Type.Undef] | [Type.Null] | [Type.Bool, boolean]
  | [Type.Sym, string] | [Type.Str, string] | [Type.Bin, string]
  | [Type.Vec, ...Sap[]] | [Type.Map, ...Sap[]]
  | [Type.U64, string] | [Type.U32, string] | [Type.U16, string] | [Type.U8, string]
  | [Type.I64, string] | [Type.I32, string] | [Type.I16, string] | [Type.I8, string]
  | [Type.F64, string] | [Type.F32, string] | [Type.F16, string];

// Only symbol keys in the active context maps can be invoked as words.
export function scopeNames(contexts: Sap): string[] {
  const names: string[] = [];
  if (contexts[0] !== Type.Vec) return names;
  const [, ...scopes] = contexts;
  for (const scope of scopes) {
    if (scope[0] !== Type.Map) continue;
    const [, ...entries] = scope;
    for (let i = 0; i < entries.length; i += 2) {
      const key = entries[i];
      if (key[0] === Type.Sym) names.push(key[1]);
    }
  }
  return names;
}

// Only the trusted score reader emits records.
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
  if (kind >= Type.U64) {
    if (value[1] === "inf") return Infinity;
    if (value[1] === "-inf") return -Infinity;
    const n = Number(value[1]);
    // Narrow floats use the shortest decimal that recovers their original bits.
    if (kind === Type.F16) return roundHalf(n);
    if (kind === Type.F32) return Math.fround(n);
    if ((kind === Type.U64 || kind === Type.I64) && !Number.isSafeInteger(n)) return BigInt(value[1]);
    return n;
  }
  throw Error("Unexpected value from STORM.");
}
