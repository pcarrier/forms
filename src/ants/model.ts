export const WIDTH = 768, HEIGHT = 512, CELL = 4;
export const MAX_FOOD = 960, MAX_PILES = 128, DEFAULT_COUNT = 220;
export const limits = {
  width: [256, 1536], height: [192, 1024], count: [1, 2000],
  evaporation: [0, 100], curiosity: [0, 100], memory: [0, 100],
  smell: [14, 128], reach: [4, 48], strength: [0, 100], turn: [1, 90],
  drop: [10, MAX_FOOD], stride: [25, 150],
} as const;
export const defaults = {
  evaporation: 35, curiosity: 24, memory: 65,
  smell: 46, reach: 14, strength: 20, turn: 15, drop: 480, stride: 100,
};

export type Point = { x: number; y: number };
export type Food = Point & { amount: number };
export type Layout = { width: number; height: number; nest: Point; food: Food[]; walls: Uint8Array };
export type Settings = typeof defaults;
export type Tool = "food" | "wall" | "erase" | "nest";
export type Ant = Point & { angle: number; carrying: boolean; speed: number; curiosity: number };
export const brushRadius = { food: 13, wall: 8, erase: 18, nest: 17 };

export function defaultLayout(): Layout {
  return {
    width: WIDTH, height: HEIGHT,
    nest: { x: 384, y: 256 },
    food: [
      { x: 92, y: 154, amount: 640 },
      { x: 285, y: 66, amount: 360 },
      { x: 617, y: 105, amount: 580 },
      { x: 695, y: 331, amount: 440 },
      { x: 481, y: 442, amount: 510 },
      { x: 172, y: 390, amount: 660 },
    ],
    walls: new Uint8Array(WIDTH / CELL * (HEIGHT / CELL)),
  };
}
