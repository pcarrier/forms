import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";
import { life, runtime } from "../wat/harness.mjs";

// Run the actual script emitted by the Form program. Record the logical
// bitmap and the canvas commands separately, without depending on a GPU.
async function renderer() {
  const vm = await runtime();
  vm.bootstrap();
  vm.canvas();
  vm.enableJS(1);
  vm.recv(life);
  vm.frame();

  const events = {};
  const listen = (type, fn) => { events[type] = fn; };
  const board = {
    parentElement: {}, addEventListener: listen,
    clientWidth: 320, clientHeight: 240, scrollLeft: 0, scrollTop: 0,
  };
  const surface = { parentElement: board, style: { setProperty: vi.fn() }, classList: { toggle: vi.fn() }, addEventListener: listen };
  const ctx = {
    drawImage: vi.fn(), createPattern: vi.fn(), fillRect: vi.fn(),
    save() {}, restore() {}, translate: vi.fn(),
  };
  const canvas = { parentElement: surface, style: {}, getContext: () => ctx };
  const pixels = {
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: vi.fn(), fillRect: vi.fn(),
  };
  const generation = { dataset: { storLabel: "generation" } };
  const callbacks = new Map();
  let id = 0;
  runInNewContext(vm.scripts[0], {
    document: {
      querySelector: selector => selector === "canvas" ? canvas : {},
      querySelectorAll: selector => selector === "[data-stor-label]" ? [generation] : [],
      createElement: () => ({ getContext: () => pixels }),
      addEventListener: listen,
    },
    ResizeObserver: class { constructor(fn) { events.resize = fn; } observe() {} },
    requestAnimationFrame(fn) { callbacks.set(++id, fn); return id; },
    cancelAnimationFrame(key) { callbacks.delete(key); },
  });
  function frame(n, data) {
    events["stor-frame"]({ detail: {
      width: 36, height: 36, scale: 4, delay: 0, labels: [["generation", String(n)]], ...data,
    } });
  }
  function paint() {
    expect(callbacks.size).toBe(1);
    for (const fn of callbacks.values()) fn();
    callbacks.clear();
  }
  return { frame, paint, board, surface, canvas, ctx, events, callbacks, generation, pixels };
}

test("unbounded playback presents only the latest cells and labels, then pause paints immediately", async () => {
  const { frame, paint, ctx, callbacks, generation, pixels } = await renderer();
  frame(0, { cells: Uint32Array.of(3) });
  frame(1, { cells: Uint32Array.of(5, 10, 15) });
  expect(ctx.drawImage).not.toHaveBeenCalled();
  paint();
  expect(generation.textContent).toBe("1");
  expect(ctx.imageSmoothingEnabled).toBe(false);
  expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  expect([...pixels.putImageData.mock.lastCall[0].data.slice(0, 16)]).toEqual([
    17, 17, 17, 255, 85, 153, 255, 255, 255, 255, 0, 255, 255, 255, 255, 255,
  ]);
  expect(pixels.fillRect.mock.calls).toEqual([[3, 0, 1, 4], [0, 3, 4, 1]]);
  frame(2, { cells: Uint32Array.of(1) });
  frame(3, { cells: new Uint32Array(), delay: -1, scale: 2, width: 18, height: 18 });
  expect(callbacks.size).toBe(0);
  expect(generation.textContent).toBe("3");
  expect(ctx.createPattern).toHaveBeenCalledTimes(1);
  expect([...pixels.putImageData.mock.lastCall[0].data.slice(4, 8)]).toEqual([17, 17, 17, 255]);
  frame(4, { rects: [[4, 8, 3, 3, "#ffff00"]] });
  expect(ctx.fillRect.mock.lastCall).toEqual([4, 8, 3, 3]);
  expect(ctx.fillStyle).toBe("#ffff00");
  expect(generation.textContent).toBe("4");
});

test("a paused 4096² board keeps only visible cells and aligns partial edges while scrolling", async () => {
  const { frame, ctx, board, canvas, events, pixels } = await renderer();
  const cell = (x, y, state) => (y * 4096 + x) * 4 + state;
  const cells = Uint32Array.of(
    cell(2, 3, 3), cell(16, 3, 2), cell(17, 3, 1), cell(1, 4, 1),
    cell(16, 13, 1), cell(4095, 4095, 2),
  );
  const bitmap = () => pixels.putImageData.mock.lastCall[0];
  frame(1, { width: 98304, height: 98304, scale: 24, cells, delay: -1 });
  expect([canvas.width, canvas.height]).toEqual([321, 241]);
  expect([bitmap().width, bitmap().height]).toEqual([15, 11]);
  board.scrollLeft = 51.5;
  board.scrollTop = 73.25;
  events.scroll();
  expect(ctx.drawImage.mock.lastCall.slice(1)).toEqual([-3, -1, 360, 264]);
  expect(ctx.translate.mock.lastCall).toEqual([-51, -73]);
  expect([...bitmap().data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
  expect([...bitmap().data.slice(14 * 4, 16 * 4)]).toEqual([255, 255, 0, 255, 17, 17, 17, 255]);
  expect([...bitmap().data.slice(-4)]).toEqual([85, 153, 255, 255]);
  board.scrollLeft = 55;
  events.scroll();
  expect(ctx.drawImage.mock.lastCall.slice(1)).toEqual([-7, -1, 360, 264]);
  expect(pixels.putImageData).toHaveBeenCalledTimes(2);
  board.clientWidth = 640;
  events.resize();
  expect(canvas.width).toBe(641);
  expect(bitmap().width).toBe(28);
  board.scrollLeft = board.scrollTop = 98304;
  events.scroll();
  expect([...bitmap().data.slice(-4)]).toEqual([255, 255, 0, 255]);
  expect(ctx.createPattern).toHaveBeenCalledTimes(1);
});

test("large canvases crop above four megapixels and return to natural sizing when fullscreen fits", async () => {
  const { frame, events, pixels, board, surface, canvas } = await renderer();
  const data = { width: 3200, height: 1600, scale: 2, delay: -1, cells: Uint32Array.of(1) };
  frame(0, data);
  expect(surface.classList.toggle).toHaveBeenLastCalledWith("windowed", true);
  expect(surface.style.setProperty).toHaveBeenCalledWith("--ratio", 2);
  expect(surface.style.width).toBe("3200px");
  expect(canvas.width).toBe(321);
  expect(pixels.putImageData.mock.lastCall[0].width).toBe(161);
  board.clientWidth = 3840;
  board.clientHeight = 2100;
  events.resize();
  expect(surface.classList.toggle).toHaveBeenLastCalledWith("windowed", false);
  expect(surface.style.width).toBe("");
  expect([canvas.width, canvas.height]).toEqual([3200, 1600]);
  expect(pixels.putImageData.mock.lastCall[0].width).toBe(1600);
  board.clientWidth = 640;
  events.resize();
  expect(surface.classList.toggle).toHaveBeenLastCalledWith("windowed", true);
  expect(canvas.width).toBe(641);
  frame(1, { ...data, width: 2000, height: 2000 });
  expect(surface.classList.toggle).toHaveBeenLastCalledWith("windowed", false);
  expect(canvas.width).toBe(2000);
});
