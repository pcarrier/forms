import { expect, test } from "vitest";
import { DEFAULT_SPEED } from "../src/ants/clock";
import { decode, encode } from "../src/ants/share";
import { MAX_SOURCE } from "../src/ants/policy";
import {
  CELL, DEFAULT_COUNT, WIDTH, HEIGHT, MAX_FOOD, MAX_PILES, defaultLayout, defaults, limits,
} from "../src/ants/model";

const forage = "forward";

function roundTrip(colony) {
  const url = new URL("https://formic.id/ants");
  url.hash = encode(colony);
  return decode(url.hash, forage);
}

test("built-in colonies use the preset name and omit unchanged settings and maps", () => {
  const presets = [["forage", forage], ["lace", "left forward"]];
  const colony = decode("#preset=lace", forage, presets);
  expect(colony.source).toBe("left forward");
  expect(encode(colony, presets)).toBe("preset=lace");
  colony.speed = Infinity;
  colony.settings.memory = 0;
  colony.trails = false;
  const link = encode(colony, presets);
  expect(link).toBe("preset=lace&speed=Infinity&trails=0&memory=0");
  expect(decode(link, forage, presets)).toEqual(colony);
  colony.layout.walls.fill(1, 0, 3);
  expect(decode(encode(colony, presets), forage, presets)).toEqual(colony);
  colony.source += "\n#c \"custom & + % 😀\"";
  expect(encode(colony, presets)).toMatch(/^code=/);
  expect(decode(encode(colony, presets), forage, presets)).toEqual(colony);
});

test("colony links preserve the program, controls, piles, nest and wall runs", () => {
  const colony = decode("", forage);
  expect(colony).toEqual({
    source: forage, settings: defaults, layout: defaultLayout(), count: DEFAULT_COUNT, speed: DEFAULT_SPEED,
  });
  expect(roundTrip(colony)).toEqual(colony);
  colony.source = '#c "🐜: ;,/%+#?&"\nforward';
  colony.settings = {
    evaporation: 0, curiosity: 100, memory: 42, smell: 14, reach: 48, strength: 0, turn: 90, drop: 10, stride: 150,
  };
  colony.count = 1;
  colony.speed = 240;
  colony.layout.nest = { x: 320, y: 128 };
  colony.layout.food = [{ x: WIDTH - 1, y: HEIGHT - 30, amount: MAX_FOOD }];
  colony.layout.walls.fill(1, 0, 29);
  colony.layout.walls.fill(1, -3);
  expect(roundTrip(colony)).toEqual(colony);
  colony.layout.food.length = 0;
  colony.source = "";
  expect(roundTrip(colony)).toEqual(colony);
});

test("the largest board with dense walls and unbounded speed fits in a link", () => {
  const colony = decode("", forage);
  colony.speed = Infinity;
  colony.count = limits.count[1];
  const width = limits.width[1], height = limits.height[1];
  const walls = Uint8Array.from({ length: width * height / CELL ** 2 }, (_, i) => i % 2);
  colony.layout = { width, height, nest: { x: 32, y: 32 }, food: [], walls };
  expect(roundTrip(colony)).toEqual(colony);
});

test("version 1 links restore the original grid and use defaults for new settings", () => {
  const old = "#1:0,100,42:320,128:767,482,960:0,29;24573,3:left%20forward";
  const walls = new Uint8Array(24576).fill(1, 0, 29).fill(1, -3);
  const colony = decode(old, forage);
  expect(colony).toEqual({
    source: "left forward", count: DEFAULT_COUNT, speed: DEFAULT_SPEED,
    settings: { ...defaults, evaporation: 0, curiosity: 100, memory: 42 },
    layout: { width: 768, height: 512, nest: { x: 320, y: 128 }, food: [{ x: 767, y: 482, amount: 960 }], walls },
  });
  expect(roundTrip(colony)).toEqual(colony);
});

test("reject invalid dimensions, population, rate, controls and resized board coordinates", () => {
  const valid = "#2:256,192,1:1:0,100,42,128,4,0,1,960,25:255,191:::forward";
  expect(roundTrip(decode(valid, forage)).layout.walls.length).toBe(3072);
  for (const bad of [
    "1".repeat(512 * 1024 + 1), valid.replace("256", "257"), valid.replace("192", "2048"),
    valid.replace(",1:", ",0:"), valid.replace(",1:", ",2001:"), valid.replace(":1:", ":21:"),
    valid.replace("128", "129"), valid.replace(",25:", ",24:"), valid.replace("255", "256"),
    valid.replace(":::", "::3072,1:"),
  ]) expect(() => decode(bad, forage)).toThrow();
});

test("reject malformed links, out-of-bounds inputs and overlapping wall runs", () => {
  const bad = [
    "#preset=unknown", "#preset=forage&code=left", "#preset=forage&memory=101",
    "#preset=forage&map=768,512:0,0::0,1", "#code=left&map=invalid",
    "#unknown", "#1:0,100,101:0,0:::forward", "#1:0,-1,50:0,0:::forward",
    `#1:0,0,0:${WIDTH},0:::`, `#1:0,0,0:0,0:0,${HEIGHT},1::`,
    `#1:0,0,0:0,0:0,0,${MAX_FOOD + 1}::`,
    `#1:0,0,0:0,0:${Array(MAX_PILES + 1).fill("1,1,1").join(";")}::`,
    "#1:0,0,0:0,0::0,1:", "#1:0,0,0:0,0::5,4;8,1:", "#1:0,0,0:0,0::2,99999:",
    "#1:0,0,0:0,0:::%", "#1:0,0,0:0,0:::" + "🐜".repeat(MAX_SOURCE / 4 + 1),
  ];
  for (const hash of bad) expect(() => decode(hash, forage)).toThrow();
});
