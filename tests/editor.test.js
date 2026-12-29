import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { runtime, stork } from "../wat/harness.mjs";
import { scopeNames } from "../src/sap";
import { formTokens } from "../src/syntax";
import { completionRange, declarations, publicName, suggestions } from "../src/complete";
import { definitionAt, moveLocations, setPrelude, updateVocabulary, vocabulary } from "../src/editor";

function tokens(source) {
  return [...formTokens(source)].map(({ start, end, kind }) => [kind, source.slice(start, end)]);
}

test("comments consume exactly one form, including tagged numbers and nested programs", () => {
  expect(tokens('#c one #c #i32 42 #c #6 [ [ "#c" ] ( dup ) ] #c #c a b %48 %')).toEqual([
    ["comment", "#c one"], ["comment", "#c #i32 42"], ["comment", '#c #6 [ [ "#c" ] ( dup ) ]'],
    ["comment", "#c #c a b"], ["number", "%48"], ["word", "%"],
  ]);
  const partial = '#c { a [ ( dup #c "unfinished';
  expect(tokens(partial)).toEqual([["comment", partial]]);
});

test("BEST boundaries, escapes and unfinished quotes survive highlighting", () => {
  const values = ['"line\n\\"two"', "'first\\ second", '\\"#c foo"', "\\'#t", '"unfinished\\'];
  expect(tokens(values.join(" "))).toEqual(values.map(v => ["literal", v]));
  expect(tokens("foo\u00a0bar\t[x ]\r#f16 0.125")).toEqual([
    ["word", "foo\u00a0bar"], ["word", "[x"], ["close", "]"], ["number", "#f16"], ["payload", "0.125"],
  ]);
});

test("completion respects comments, literals, typed payloads and names being introduced", () => {
  for (const text of ['#c [ a ( b ) ', '#c "#c" #c du', '"a \\"wo', "'du", "#u8 ", "#f32 1.0", "#b ", "%48",
                      "def ", "def #c name du", "literal du"]) {
    expect(completionRange(text, text.length), text).toBeUndefined();
  }
  const text = '#c [ dup ] >f6typo\n';
  expect(completionRange(text, text.indexOf("typo"))).toEqual({ start: 11, end: 18, prefix: ">f6" });
  expect(completionRange("😀\n", 3)).toEqual({ start: 3, end: 3, prefix: "" });
});

test("offline STORK declarations match live public symbols exactly", async () => {
  const vm = await runtime();
  vm.bootstrap();
  const names = scopeNames(vm.snapshot()[5]).filter(publicName);
  expect(declarations(stork).map(b => b.name).sort()).toEqual(names.sort());
});

test("VM completion uses symbol keys, respects leave and filters private names", async () => {
  const vm = await runtime();
  vm.bootstrap();
  setPrelude(stork);
  vm.recv("{ 'a-string #f #u32 42 #f entered #t ~private~ #t dup #u } enter");
  vm.advance();
  const input = { value: "" };
  const names = () => {
    updateVocabulary(scopeNames(vm.snapshot()[5]));
    return vocabulary(input, [input], 0);
  };
  const active = names();
  expect([...active.keys()]).toContain("entered");
  expect(active.has("a-string")).toBe(false);
  expect(active.has("~private~")).toBe(false);
  expect([...active.keys()].filter(name => name === "dup")).toHaveLength(1);
  vm.recv("leave");
  vm.advance();
  expect(names().has("entered")).toBe(false);
});

test("names in draft blocks follow execution order and the caret, including after an insertion", () => {
  setPrelude(stork);
  updateVocabulary(["later", "my-fader", "generated", "generated", "~base~"]);
  const a = { value: '#c "Chords · choose a voicing"\n{ triad ( dup * ) alt #u32 5 } enter' };
  const b = { value: "def current #f\ncu\ndef future #u" };
  const c = { value: "def later #t" };
  const d = { value: "[ my-fader 0 100 1 ] #u32 40 slider" };
  const words = () => vocabulary(b, [a, d, b, c], b.value.indexOf("\ndef"));
  expect(words().get("triad")).toBe("Chords");
  expect(words().get("alt")).toBe("Chords");
  expect(words().get("my-fader")).toBe("slider");
  expect(words().get("dup")).toBe("STORK");
  expect(words().get("current")).toBe("local");
  expect(words().get("generated")).toBe("scope");
  expect(words().has("later")).toBe(false);
  expect(words().has("future")).toBe(false);
  expect(vocabulary(b, [a, b, d, c], 0).has("my-fader")).toBe(false);
  a.value = "#c [ def ignored #f ] { data #t } drop { gone #f } enter leave def new-name (";
  for (const name of ["triad", "ignored", "data", "gone"]) expect(words().has(name)).toBe(false);
  expect(words().has("new-name")).toBe(true);
});

test("word matching preserves punctuation and offers subwords and type prefixes", () => {
  const words = new Map([["four-on-the-floor", "groove"], ["vec?", "STORK"], [">f64", "STORK"]]);
  const names = (prefix, explicit = false) => suggestions(prefix, words, explicit).map(item => item.name);
  expect(names("floor")).toEqual(["four-on-the-floor"]);
  expect(names("Vec")).toEqual(["vec?"]);
  expect(names(">f")).toEqual([">f64"]);
  expect(names("#u")).toEqual(["#u8", "#u16", "#u32", "#u64"]);
  expect(names("#f")).toEqual(["#f16", "#f32", "#f64"]);
  expect(names("vec?")).toEqual([]);
  expect(names("vec?", true)).toEqual(["vec?"]);
  expect(names("")).toEqual([]);
  expect(names("", true)).toContain("#c");
});

test("jump resolves visible definitions by exact source offset, including drafts and slider names", () => {
  const lib = { value: '#c "💫 pick"\n{ pick ( next ) next #u8 3 } enter' };
  const slider = { value: "[ seed 0 999 1 ] #u32 89 slider" };
  const code = { value: 'pick seed { pick ( seed ) } enter pick leave pick\n"pick" #c pick' };
  const later = { value: "def pick #t" };
  const blocks = [lib, slider, code, later];
  const find = (at, block = code) => definitionAt(block, blocks, at);
  expect(find(1)).toEqual({ block: lib, at: lib.value.indexOf("pick ("), word: "pick" });
  expect(find(lib.value.indexOf("next"), lib).at).toBe(lib.value.lastIndexOf("next"));
  expect(find(9)).toEqual({ block: slider, at: 2, word: "seed" });
  expect(find(code.value.indexOf("pick leave")).at).toBe(code.value.indexOf("pick ("));
  expect(find(code.value.indexOf("pick\n")).block).toBe(lib);
  expect(find(code.value.indexOf('"pick"') + 1)).toBeUndefined();
  expect(find(code.value.lastIndexOf("pick"))).toBeUndefined();
  lib.value = "def pick #f";
  expect(find(0).at).toBe(4);
});

test("nested return points follow edits in their own block, including undo", () => {
  const before = "{ low ( dup ) mid ( low ) } enter mid";
  const block = { value: before };
  const outside = { block: { value: "mid" }, start: 1, end: 1 };
  const mid = before.lastIndexOf("mid"), low = before.lastIndexOf("low");
  const trail = [outside, { block, start: mid, end: mid + 3 }, { block, start: low + 1, end: low + 1 }];
  const edit = text => {
    const previous = block.value;
    block.value = text;
    moveLocations(trail, block, previous);
    return trail.map(({ start, end }) => [start, end]);
  };
  expect(edit(before.replace("dup", "dup swap"))).toEqual([[1, 1], [mid + 5, mid + 8], [low + 6, low + 6]]);
  expect(edit(before)).toEqual([[1, 1], [mid, mid + 3], [low + 1, low + 1]]);
  expect(edit(before.slice(0, low))).toEqual([[1, 1], [low, low], [low, low]]);
});

test("every word in the music editor has a source comment", () => {
  const sources = ["src/stork.stor", "src/plot/sliders.stor", ...readdirSync("src/beats")
    .filter(name => name.endsWith(".stor") && !["reference.stor", "score.stor", "workspace.stor"].includes(name))
    .map(name => "src/beats/" + name)];
  const missing = [];
  for (const path of sources) {
    for (const binding of declarations(readFileSync(path, "utf8"), true)) {
      if (!binding.doc) missing.push([path, binding.name]);
    }
  }
  expect(missing).toEqual([]);
});

test("hover and suggestions use the nearest comment in the current draft and respect leave", () => {
  const a = { value: '#c "Group title"\n{ #c "Use one sequence\n  per bar." alt ( dup ) another ( drop ) } enter' };
  const b = { value: 'alt { #c "My definition." alt ( alt ) } enter alt leave alt' };
  const blocks = [a, b];
  function check(at, expected) {
    const entries = new Map();
    const words = vocabulary(b, blocks, at, undefined, entries);
    expect(words.has("alt")).toBe(true);
    expect(entries.get("alt").doc).toBe(expected);
    expect(definitionAt(b, blocks, at).doc).toBe(expected);
  }
  check(1, "Use one sequence per bar.");
  check(b.value.indexOf("( alt") + 3, "My definition.");
  check(b.value.indexOf("alt leave"), "My definition.");
  check(b.value.lastIndexOf("alt"), "Use one sequence per bar.");
  a.value = '#c "Edited in place." def alt ( one )';
  check(0, "Edited in place.");
  a.value = '#c [ alt ( wrong ) ] def alt ( two )';
  check(0, undefined);
});

test("private helpers have docs without crowding the default suggestions", () => {
  const block = { value: '{ #c "Trace the position." ~trace~ ( dup ) } enter ~trace~' };
  const at = block.value.lastIndexOf("trace");
  const words = vocabulary(block, [block], at);
  expect(definitionAt(block, [block], at)?.doc).toBe("Trace the position.");
  expect(suggestions("", words, true).some(e => e.name === "~trace~")).toBe(false);
  expect(suggestions("~tra", words, true).map(e => e.name)).toEqual(["~trace~"]);
});

test("declaration docs attach only to the next binding, including sliders and typed values", () => {
  const source = '#c "Block title"\n{ a #u8 1 #c "Second" b ( #c "Nested" dup ) c #f } enter\n' +
    '#c "Beats per minute." [ tempo 40 240 1 bpm ] #u32 80 slider\n' +
    'def #c "Higher" up ( one + ) #c "Lower" def down ( one - )';
  expect(declarations(source).map(b => [b.name, b.doc])).toEqual([
    ["a", undefined], ["b", "Second"], ["c", undefined],
    ["tempo", "Beats per minute."], ["up", "Higher"], ["down", "Lower"],
  ]);
});
