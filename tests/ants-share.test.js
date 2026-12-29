import { expect, test } from "vitest";
import { decode, encode } from "../src/ants/share";
import { MAX_SOURCE } from "../src/ants/policy";
import { WIDTH, HEIGHT, MAX_FOOD, MAX_PILES, defaultLayout, defaults } from "../src/ants/world";

const forage = "forward";

function roundTrip(colony) {
  const url = new URL("https://formic.id/ants");
  url.hash = encode(colony);
  return decode(url.hash, forage);
}

test("colony links preserve the program, controls, piles, nest and wall runs", () => {
  const colony = decode("", forage);
  expect(colony).toEqual({ source: forage, settings: defaults, layout: defaultLayout() });
  expect(roundTrip(colony)).toEqual(colony);
  colony.source = '#c "🐜: ;,/%+#?&"\nforward';
  colony.settings = { evaporation: 0, curiosity: 100, memory: 42 };
  colony.layout.nest = { x: 320, y: 128 };
  colony.layout.food = [{ x: WIDTH - 1, y: HEIGHT - 30, amount: MAX_FOOD }];
  colony.layout.walls.fill(1, 0, 29);
  colony.layout.walls.fill(1, -3);
  expect(roundTrip(colony)).toEqual(colony);
  colony.layout.food.length = 0;
  colony.source = "";
  expect(roundTrip(colony)).toEqual(colony);
});

test("reject malformed links, out-of-bounds inputs and overlapping wall runs", () => {
  const bad = [
    "#unknown", "#1:0,100,101:0,0:::forward", "#1:0,-1,50:0,0:::forward",
    `#1:0,0,0:${WIDTH},0:::`, `#1:0,0,0:0,0:0,${HEIGHT},1::`,
    `#1:0,0,0:0,0:0,0,${MAX_FOOD + 1}::`,
    `#1:0,0,0:0,0:${Array(MAX_PILES + 1).fill("1,1,1").join(";")}::`,
    "#1:0,0,0:0,0::0,1:", "#1:0,0,0:0,0::5,4;8,1:", "#1:0,0,0:0,0::2,99999:",
    "#1:0,0,0:0,0:::%", "#1:0,0,0:0,0:::" + "🐜".repeat(MAX_SOURCE / 4 + 1),
  ];
  for (const hash of bad) expect(() => decode(hash, forage)).toThrow();
});
