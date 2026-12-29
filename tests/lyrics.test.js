import { readFileSync } from "node:fs";
import { test, expect } from "vitest";
import { runtime } from "../wat/harness.mjs";
import { unpack } from "../src/sap";

const vm = await runtime();
vm.bootstrap();
for (const name of ["library", "sound", "lyrics"]) {
  vm.recv(readFileSync("src/beats/" + name + ".stor", "utf8"));
}
vm.advance();
function result(program) {
  vm.recv("clear-data " + program);
  vm.advance(500000);
  const [status, error, stack] = JSON.parse(vm.vm.result(0));
  expect(status[1], error[1]).toBe("HALT");
  return unpack(stack);
}

test.each([
  ["Wake me up, call my name", "w-ay-k m-ee uh-p k-oh-l m-ai n-ay-m"],
  ["send a spark, sing it back", "s-eh-n-d ax s-p-ah-r-k s-ih-ng ih-t b-ae-k"],
  ["I am here, loud and clear", "ai ae-m h-ee-r l-au-d ax-n-d k-l-ee-r"],
  ["through the dark, heart to heart", "th-r-oo dh-ax d-ah-r-k h-ah-r-t t-oo h-ah-r-t"],
  ["stars dreams lights songs hearts", "s-t-ah-r-z d-r-ee-m-z l-ai-t-s s-oh-ng-z h-ah-r-t-s"],
  ["wakes shines fades kisses wishes", "w-ay-k-s sh-ai-n-z f-ay-d-z k-ih-s ih-z w-ih-sh ih-z"],
  ["played jumped turned waited landed", "p-l-ay-d jh-uh-m-p-t t-er-n-d w-ay-t ih-d l-ae-n-d ih-d"],
  ["singing growing falling calling", "s-ih-ng ih-ng g-r-ow ih-ng f-oh-l ih-ng k-oh-l ih-ng"],
  ["know write lamb knock walk", "n-ow r-ai-t l-ae-m n-ah-k w-oh-k"],
  ["we'll sing, you’re here", "w-ee-l s-ih-ng y-oh-r h-ee-r"],
  ["freedom, motion, endless", "f-r-ee d-ax-m m-ow sh-ax-n eh-n-d l-ax-s"],
  ["walking ghost sign calm", "w-oh-k ih-ng g-ow-s-t s-ai-n k-ah-m"],
  ["missed danced filled", "m-ih-s-t d-ae-n-s-t f-ih-l-d"],
  ["everybody's ready", "eh-v r-ee b-ah-d ee-z r-eh d-ee"],
  ["beautiful harmony", "b-y-oo t-ih f-ax-l h-ah-r m-ax-n ee"],
])("pronounces %s", (text, phones) => {
  const [pieces, sounds] = result(JSON.stringify(text) + " lyric-words dup [ pronounce ] map");
  expect(pieces.join("")).toBe(text.toLowerCase().replace(/’/g, "'").replace(/[^a-z']/g, ""));
  expect(sounds.map(s => s.join("-")).join(" ")).toBe(phones);
});

test("diphthongs ease toward a relaxed vowel and explicit glides keep their endpoints", () => {
  const [phones, start, end, relaxed, low, high, targets] =
    result('"light" syllable-shape ih ah ee saw ah ee #u32 240 formant \'vocal get');
  expect(phones).toEqual(["l", "V", "t"]);
  expect(start).toEqual(low);
  expect(end).toEqual(relaxed);
  expect(targets.slice(1, 3)).toEqual([low, high]);
});
