// Pass one preview URL to measure or several to compare in alternating order.
// Install Playwright outside the project to keep the runtime dependencies unchanged.
// runner=$(mktemp -d)
// pnpm --dir "$runner" add playwright-core
// NODE_PATH="$runner/node_modules" CHROMIUM="$(command -v chromium)" pnpm exec node benchmarks/life.cjs
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const urls = process.argv.slice(2).map(base => new URL("/life", base).href);
if (!urls.length) urls.push("http://127.0.0.1:5173/life");
// Expected populations from generation 2 through 52 for the seed-42 board.
const population = [
  406, 420, 418, 420, 464, 457, 496, 407, 427, 409, 455, 472, 536, 512, 571, 576, 644,
  573, 645, 606, 697, 640, 751, 696, 746, 639, 673, 642, 634, 656, 641, 670, 649, 620,
  624, 635, 657, 693, 642, 652, 644, 679, 654, 727, 638, 652, 702, 694, 762, 674, 733,
];

async function measure(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 855 } });
  await page.addInitScript(() => {
    window.lifeFrames = [];
    document.addEventListener("stor-frame", ({ detail: frame }) => {
      const time = performance.now();
      const labels = Object.fromEntries(frame.labels);
      const generation = Number(labels.generation);
      // Older versions start throttled. Change speed before the warmup ends.
      if (generation === 0 && frame.delay > 0) {
        const speed = document.querySelector('[data-stor-event="speed"]');
        speed.value = speed.max;
        speed.dispatchEvent(new Event("input"));
      }
      if (generation < 2 || generation > 52) return;
      window.lifeFrames.push({ time, generation, delay: frame.delay, labels });
      if (generation === 52) {
        window.colors = frame.cells ? [3, 2, 1].map(
          state => frame.cells.filter(cell => (cell & 3) === state).length
        ) : ["#ffffff", "#ffff00", "#5599ff"].map(
          (color) => frame.rects.filter((rect) => rect[4] === color).length
        );
      }
    });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.colors);
  const { frames, colors } = await page.evaluate(() => ({
    frames: window.lifeFrames,
    colors: window.colors,
  }));
  await page.close();

  assert.deepEqual(colors, [424, 309, 269], "survivors, deaths and births at generation 52");
  assert.deepEqual(frames.map((f) => Number(f.labels.population)), population);
  frames.forEach(({ generation, delay, labels }, i) => {
    assert.equal(generation, i + 2);
    assert.equal(delay, 0);
    assert.equal(labels.width, "128");
    assert.equal(labels.height, "128");
    assert.equal(labels.scale, "4 px");
  });
  const elapsedMs = frames.at(-1).time - frames[0].time;
  return ((frames.length - 1) * 1000) / elapsedMs;
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: ["--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    console.log(`Chromium ${browser.version()} · 128 × 128 · 4 px · ∞`);
    const builds = urls.map(url => ({ url, rates: [] }));
    const runs = builds.length === 1 ? 5 : 10;
    for (let i = 0; i < runs; i++) {
      for (const { url, rates } of i % 2 ? [...builds].reverse() : builds) {
        rates.push(await measure(browser, url));
      }
    }
    let baseline;
    for (const { url, rates } of builds) {
      console.log(url, rates.map(rate => rate.toFixed(2)).join(" "));
      rates.sort((a, b) => a - b);
      const median = (rates[Math.floor((runs - 1) / 2)] + rates[Math.floor(runs / 2)]) / 2;
      console.log("median", median.toFixed(2), "generations/s");
      if (baseline) console.log((median / baseline).toFixed(2) + "× first build");
      baseline ??= median;
    }
  } finally {
    await browser.close();
  }
}

main();
