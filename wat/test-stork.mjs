import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./harness.mjs";
import { control } from "./stork-control.mjs";
import { numbers } from "./stork-numbers.mjs";

// A sample of every kind, including symbols and code as inert values.
const kinds = [
  ["Tag", 0, "#7 #n"], ["Undef", 1, "#u"], ["Null", 2, "#n"], ["Bool", 3, "#f"],
  ["Sym", 8, "word"], ["Str", 9, "'word"], ["Bin", 10, "#b 'word"],
  ["Vec", 11, "[ ]"], ["Map", 12, "{ }"],
  ["U64", 16, "#u64 1"], ["U32", 17, "#u32 1"], ["U16", 18, "#u16 1"], ["U8", 19, "#u8 1"],
  ["I64", 32, "#i64 -1"], ["I32", 33, "#i32 -1"], ["I16", 34, "#i16 -1"], ["I8", 35, "#i8 -1"],
  ["F64", 48, "#f64 1"], ["F32", 49, "#f32 1"], ["F16", 50, "#f16 1"],
];
const samples = kinds.map(([, , sample]) => sample).join(" ");
const predicates = {
  "tag?": [0], "undef?": [1], "null?": [2], "bool?": [3], "sym?": [8],
  "str?": [9], "bin?": [10], "vec?": [11], "map?": [12], "container?": [8, 9, 10, 11, 12],
  "u?": [16, 17, 18, 19], "i?": [32, 33, 34, 35], "f?": [48, 49, 50],
  "num?": [16, 17, 18, 19, 32, 33, 34, 35, 48, 49, 50],
};

const types = [
  ["CodeTag", "CodeTag", "#u64 6"],
  ...kinds.map(([name, id]) => [name + "Kind", name + "Kind", "#u8 " + id]),
  ["kind", `[ ${samples} ] [ kind ] map`, "[ " + kinds.map(([, id]) => "#u8 " + id).join(" ") + " ]"],
  ...Object.entries(predicates).map(([name, ids]) => [
    name, `[ ${samples} ] [ ${name} ] map`,
    "[ " + kinds.map(([, id]) => ids.includes(id) ? "#t" : "#f").join(" ") + " ]",
  ]),
  ["size", "'π size [ #f ] size #i16 0 size", "#i32 2 #i32 1 #u8 2"],
  ["size", "#n size", null, "kind has no size"],
  ["tag", "'a #u64 42 tag", "#42 'a"],
  ["split-tag", "#18446744073709551615 #42 #n split-tag", "#42 #n #u64 18446744073709551615"],
  ["untag", "#7 #8 'a untag", "#8 'a"],
  ["tag-number", "literal ( halt ) tag-number", "#u64 6"],
  [">immediate", "[ halt ] >immediate", "( halt )"],
  ["immediate>", "literal %0 immediate>", "#u8 0"],
  [">stor", "[ #u8 1 'abc ] >stor", `"[ #u8 1 'abc ]"`],
  ["stor>", `"foo %0 [ #n ]" stor>`, "foo %0 [ #n ]"],
  ["json>", "'[1,1.0,1e0] json>", "[ #i64 1 #f64 1 #f64 1 ]"],
  ["json>", "json>", null, "stack underflow"],
  ["json>", "#n json>", null, "expected string"],
];

const stack = [
  ["dup", "'a dup", "'a 'a"],
  ["drop", "'a 'b drop", "'a"],
  ["drop", "drop", null, "stack underflow"],
  ["nip", "'a 'b nip", "'b"],
  ["over", "'a 'b over", "'a 'b 'a"],
  ["over2", "'a 'b 'c over2", "'a 'b 'c 'a"],
  ["pick", "'a 'b 'c 'd #i16 3 pick", "'a 'b 'c 'd 'a"],
  ["pick", "'a #u8 1 pick", null, "invalid stack index"],
  ["roll", "'a #u8 0 roll", "'a"],
  ["roll", "'base 'a 'b 'c 'd #i16 3 roll", "'base 'b 'c 'd 'a"],
  ["roll", "literal %0 literal x #u64 1 roll", "x %0"],
  ["roll", "'a #i32 1 roll", null, "invalid stack index"],
  ["roll", "#u8 0 roll", null, "invalid stack index"],
  ["swap", "'a 'b swap", "'b 'a"],
  ["rot", "'a 'b 'c rot", "'b 'c 'a"],
  ["dip", "'a literal %0 [ dup ] dip", "'a 'a %0"],
];

const collections = [
  ["lpush", "[ 'b ] 'a lpush", "[ 'a 'b ]"],
  ["rpush", "[ 'a ] 'b rpush", "[ 'a 'b ]"],
  ["lpop", "[ 'a 'b ] lpop", "[ 'b ] 'a"],
  ["rpop", "[ 'a 'b ] rpop", "[ 'a ] 'b"],
  ["lpop", "[ ] lpop", null, "pop from empty vector"],
  ["rpop", "[ ] rpop", null, "pop from empty vector"],
  ["get", "{ 'k #u } 'k get 'π #u8 1 get", "#u #u8 128"],
  ["get", "[ ] #u8 0 get", null, "invalid get index"],
  ["get-or", "{ 'k #u } 'k #t get-or { } 'k #t get-or", "#u #t"],
  ["has", "{ 'k #u } 'k has [ ] #i8 -1 has", "#t #f"],
  ["set", "[ 'a ] dup #u8 0 'b set", "[ 'a ] [ 'b ]"],
  ["set", "{ } 'k #f set 'k #t set", "{ 'k #t }"],
  ["set", "[ ] #u8 0 'b set", null, "invalid set index"],
  ["map", "[ #i8 3 #i8 4 ] [ dup + ] map", "[ #i8 6 #i8 8 ]"],
  ["map", "[ ] [ fault ] map", "[ ]"],
  ["each", "#i8 0 [ #i8 3 #i8 4 ] [ + ] each", "#i8 7"],
  ["each", "[ foo %0 ( fault ) ] [ ] each", "foo %0 ( fault )"],
  ["each", "[ ] [ fault ] each", ""],
  ["each-kv", "{ x 'a %0 ( fault ) } [ ] each-kv", "x 'a %0 ( fault )"],
  ["each-kv", "[ ] [ ] each-kv", null, "each-kv needs map and quotation"],
  ["dissoc", "{ a #t b #f } dup literal a dissoc", "{ a #t b #f } { b #f }"],
  ["dissoc", "{ 'k #n } 'missing dissoc", "{ 'k #n }"],
  ["frequencies", "[ 'a 'b 'a #n ] frequencies", "{ 'a #u64 2 'b #u64 1 #n #u64 1 }"],
];

const cases = [...types, ...stack, ...collections, ...control, ...numbers];

// Read expectations as unexecuted STOR. Comparing the complete typed stack
// catches extra operands, wrong widths and accidentally evaluated code.
for (const [word, program, expected, fault] of cases) {
  test(`STORK ${word} · ${program}`, async () => {
    const m = await runtime();
    m.bootstrap();
    m.recv(program);
    assert.equal(m.vm.error(), "", "invalid test program");
    m.advance(100_000);
    const [, status, , , error, , data] = m.snapshot();
    if (fault) {
      assert.equal(status[1], "FAULT");
      assert.equal(error[1], fault);
      return;
    }
    assert.equal(status[1], "HALT", error[1]);
    m.vm.init(); // A deliberate halt may have left instructions in the stream.
    m.recv(expected);
    assert.equal(m.vm.error(), "", "invalid stack expectation");
    assert.deepEqual(data, m.snapshot()[7]);
  });
}

test("every STORK binding has a direct case and every fixed opcode has a name", async () => {
  const m = await runtime();
  m.bootstrap();
  const [, ...entries] = m.snapshot()[5][1];
  const names = new Set(), ops = new Set();
  for (let i = 0; i < entries.length; i += 2) {
    names.add(entries[i][1]);
    const [kind, tag, body] = entries[i + 1];
    if (kind === 0 && tag === "6" && body[0] === 19) ops.add(Number(body[1]));
  }
  for (const [word, program] of cases) assert.ok(program.split(/\s+/).includes(word), program);
  assert.deepEqual(new Set(cases.map(([word]) => word)), names);
  for (let op = 0; op < 256; op++) {
    m.vm.init();
    m.recv("%" + op);
    m.advance(1);
    const error = m.vm.error();
    if (op >= 128) assert.equal(error, "unbound op %" + op);
    else if (ops.has(op)) assert.notEqual(error, "invalid op %" + op);
    else assert.equal(error, "invalid op %" + op);
  }
});
