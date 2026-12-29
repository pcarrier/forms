import { CELL, type Point } from "./model";
import type { Snapshot } from "./world";

type Context = CanvasRenderingContext2D;
const tau = 2 * Math.PI;

function layer(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d")!;
}

function circle(ctx: Context, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
}

function halo(ctx: Context, x: number, y: number, radius: number, color: string) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, color);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

// Cache the soil in tiles. Growing the map only generates newly visible tiles,
// and the contours use world coordinates so they meet across tile edges.
const tile = 512;
function terrain(left: number, top: number) {
  const ctx = layer(tile, tile);
  const image = ctx.createImageData(tile, tile);
  const { sin, cos } = Math;
  let seed = 41 + left + top * tile;
  for (let y = top, i = 0; y < top + tile; y++) {
    for (let x = left; x < left + tile; x++) {
      const z = sin(x / 68 + cos(y / 53)) + cos(y / 39 + sin(x / 40)) +
        .36 * sin((x + y) / 28) + .17 * cos(x / 16 - y / 22);
      seed = Math.imul(seed, 16807) >>> 0;
      const grain = seed / 4294967296;
      const tone = 2 * z + (grain > .994 ? 33 : grain * 5) + (Math.abs(sin(6 * z)) < .12 ? 6 : 0);
      image.data[i++] = 10 + tone;
      image.data[i++] = 13 + tone;
      image.data[i++] = 17 + tone;
      image.data[i++] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

// Rasterize both phases of the alternating tripod gait once.
function sprite(stride: number, loaded: boolean) {
  const ctx = layer(64, 48);
  ctx.scale(4, 4);
  ctx.translate(8, 6);
  ctx.lineWidth = .65;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#cfccc2";
  ctx.beginPath();
  for (const side of [-1, 1]) {
    for (const leg of [-1, 0, 1]) {
      const reach = 2 * leg + side * stride * (leg ? .6 : -.6);
      ctx.moveTo(leg, 0);
      ctx.lineTo(reach, side * 1.8);
      ctx.lineTo(reach + leg, side * 2.8);
    }
    ctx.moveTo(2.6, 0);
    ctx.lineTo(4, side * 1.4);
    ctx.lineTo(5, side * 1.4);
  }
  ctx.stroke();
  ctx.fillStyle = loaded ? "#fff0bc" : "#fffdf1";
  for (const [x, w, h] of [[-2.7, 1.9, 1.35], [0, .95, .9], [2, 1.2, 1.1]]) {
    ctx.beginPath();
    ctx.ellipse(x, 0, w, h, 0, 0, tau);
    ctx.fill();
  }
  if (loaded) {
    ctx.translate(5, 0);
    ctx.rotate(.75);
    ctx.fillStyle = "#ffcf27";
    ctx.fillRect(-1.9, -1.9, 3.8, 3.8);
  }
  return ctx.canvas;
}

function nest(ctx: Context, { x, y }: Point) {
  halo(ctx, x, y, 60, "#ff674288");
  circle(ctx, x, y, 22);
  ctx.fillStyle = "#301e1c";
  ctx.fill();
  ctx.strokeStyle = "#ff946e";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([2, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  circle(ctx, x, y, 16);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#ff7955";
  ctx.stroke();
  circle(ctx, x, y, 9);
  ctx.fillStyle = "#100e0d";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffc19c";
  ctx.stroke();
}

const grains = ["#ffda45", "#ffed75", "#dda329", "#ffcb28", "#ffedac"];
function food(ctx: Context, { x, y }: Point, amount: number) {
  halo(ctx, x, y, 45, "#ffb7116e");
  const count = 4 + Math.ceil(amount / 13);
  for (let i = count - 1; i >= 0; i--) {
    const angle = 2.4 * i + x, r = 2.6 * Math.sqrt(i);
    const size = i % 4 === 0 ? 2 : 3.6;
    ctx.fillStyle = grains[i % grains.length];
    ctx.fillRect(x + Math.cos(angle) * r - size / 2, y + Math.sin(angle) * r - size / 2, size, size);
  }
}

export function renderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const ground: HTMLCanvasElement[][] = [];
  const sprites = [sprite(1, false), sprite(-1, false), sprite(1, true), sprite(-1, true)];
  let grid: Context, glow: Context, image: ImageData;
  return function draw(world: Snapshot, showTrails: boolean, selected: number, cursor?: Point & { radius: number }) {
    const { width, height, walls } = world.layout;
    const cols = width / CELL, rows = height / CELL;
    if (!grid || grid.canvas.width !== cols || grid.canvas.height !== rows) {
      // Use whole pixels per cell and keep the backing canvas below 1.6 MP.
      const pixels = Math.min(4 * CELL, Math.floor(Math.sqrt(1_600_000 / (cols * rows))));
      canvas.width = cols * pixels;
      canvas.height = rows * pixels;
      ctx.scale(pixels / CELL, pixels / CELL);
      grid = layer(cols, rows);
      image = grid.createImageData(cols, rows);
      const blurScale = pixels >= 2 * CELL ? 2 : 1;
      glow = layer(cols * blurScale, rows * blurScale);
      glow.filter = `blur(${2 * blurScale}px)`;
    }
    for (let y = 0; y < height; y += tile) {
      const row = ground[y / tile] ??= [];
      for (let x = 0; x < width; x += tile) {
        ctx.drawImage(row[x / tile] ??= terrain(x, y), x, y);
      }
    }
    if (showTrails) {
      // Draw the same field the ants sense, with a tighter luminous core.
      for (let i = 0; i < world.trail.length; i++) {
        const strength = Math.sqrt(world.trail[i]);
        image.data[4 * i] = 15;
        image.data[4 * i + 1] = 158 + 74 * strength;
        image.data[4 * i + 2] = 153 + 32 * strength;
        image.data[4 * i + 3] = 194 * strength;
      }
      grid.putImageData(image, 0, 0);
      glow.clearRect(0, 0, glow.canvas.width, glow.canvas.height);
      glow.drawImage(grid.canvas, 0, 0, glow.canvas.width, glow.canvas.height);
      ctx.drawImage(glow.canvas, 0, 0, width, height);
      ctx.drawImage(grid.canvas, 0, 0, width, height);
    }
    for (let i = 0; i < walls.length; i++) {
      if (!walls[i]) continue;
      const x = i % cols, y = Math.floor(i / cols);
      ctx.fillStyle = !walls[i - cols] ? "#b9babc" : (x + y) % 4 ? "#5d626c" : "#767b83";
      ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
    }
    for (const pile of world.layout.food) food(ctx, pile, pile.amount);
    nest(ctx, world.layout.nest);
    for (const [i, ant] of world.ants.entries()) {
      ctx.save();
      ctx.translate(ant.x, ant.y);
      ctx.rotate(ant.angle);
      const phase = (Math.floor(world.tick / 2) + i) % 2;
      ctx.drawImage(sprites[phase + (ant.carrying ? 2 : 0)], -8, -6, 16, 12);
      ctx.restore();
    }
    if (world.ants[selected]) {
      const { x, y } = world.ants[selected];
      circle(ctx, x, y, 13);
      ctx.strokeStyle = "#ffed50";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (cursor) {
      circle(ctx, cursor.x, cursor.y, cursor.radius);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#fff9";
      ctx.stroke();
    }
  };
}
