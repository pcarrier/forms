import { RUNNING, UNDEF, YIELD } from "./runtime.js";

// 4096 cells per side at 24 px, plus both grid axes and a background.
const cells = 4096;
const side = cells * 24;
const maxRects = cells * cells + 2 * cells + 1;
const statuses = ["RUNNING", "FAULT", "HALT", "YIELDED"];

function coordinate(args, i, min, max = side) {
  const value = args.integer(i);
  if (value < min || value > max) throw RangeError("canvas value out of range");
  return Number(value);
}

function color(args, i) {
  const text = args.string(i);
  if (!/^#[\da-fA-F]{6}$/.test(text)) throw TypeError("expected #rrggbb");
  return text;
}

// Only the embedded canvas worker needs this vocabulary. Keep partial
// frames and queued input in the worker across steps and collections.
export function withCanvas(vm) {
  let enabled = false;
  let width = 0, height = 0, delay = 0;
  const rects = [], labels = [], events = [];
  const words = {
    "canvas-size": [2, args => {
      const w = coordinate(args, 0, 1);
      const h = coordinate(args, 1, 1);
      width = w;
      height = h;
      rects.length = 0;
    }],
    "canvas-clear": [1, args => {
      if (!width) throw Error("call canvas-size first");
      const fill = color(args, 0);
      rects.length = 0;
      rects.push([0, 0, width, height, fill]);
    }],
    "canvas-rect": [5, args => {
      if (!width) throw Error("call canvas-size first");
      if (rects.length >= maxRects) throw RangeError("too many rectangles");
      rects.push([
        coordinate(args, 0, -side), coordinate(args, 1, -side),
        coordinate(args, 2, 0), coordinate(args, 3, 0), color(args, 4),
      ]);
    }],
    "canvas-label": [2, args => {
      if (labels.length >= 256) throw RangeError("too many labels");
      labels.push([args.string(0), args.string(1)]);
    }],
    "canvas-event": [0, () => events.shift() ?? UNDEF],
    frame: [1, args => {
      delay = coordinate(args, 0, -1, 0x7fffffff);
      return YIELD;
    }],
  };

  function stepFrame(count) {
    if (!enabled) throw Error("canvas disabled");
    if (count <= 0) return null;
    vm.advance(0, count);
    const status = vm.status();
    if (status === RUNNING) return null;
    const packet = JSON.stringify([statuses[status], vm.error(), { width, height, delay, rects, labels }]);
    rects.length = labels.length = delay = 0;
    return packet;
  }

  return {
    ...vm,
    init() {
      vm.init();
      enabled = false;
      width = height = delay = 0;
      rects.length = labels.length = events.length = 0;
    },
    enableCanvas(extra) {
      if (!enabled) enabled = vm.bindPage({ ...words, ...extra });
    },
    canvasInput(json) {
      if (!enabled) throw Error("canvas disabled");
      events.push({ json });
    },
    stepFrame,
    nextFrame: () => stepFrame(500_000),
  };
}
