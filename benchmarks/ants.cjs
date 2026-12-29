// Use the Chromium and Playwright Core setup from life.cjs.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const [, , base = "http://localhost:4173", count = "240", program = "forage"] = process.argv;

async function measure(browser, unbounded) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 855 }, reducedMotion: "reduce" });
  await page.goto(new URL("/ants", base).href);
  await page.locator("#status.live").waitFor();
  await page.selectOption("#preset", program);
  await page.locator("#status.live").waitFor();
  const population = page.getByRole("spinbutton", { name: "Number of ants" });
  await population.fill(count);
  await population.press("Enter");
  assert.equal(await page.inputValue("#count"), count);
  await page.locator("#speed").evaluate((slider, unbounded) => {
    slider.valueAsNumber = Number(slider.max) - (unbounded ? 0 : 1);
    slider.dispatchEvent(new Event("input"));
  }, unbounded);
  const rate = await page.textContent("#rate");
  assert.equal(rate, unbounded ? "∞" : "240/s");
  await page.click("#reset");
  await page.click("#pause");
  // Measure the actual tick counter across the same part of each run.
  // A display frame can represent multiple completed simulation ticks.
  await page.waitForFunction(() => {
    const tick = Number(document.querySelector("#tick").textContent);
    if (tick < 120) return false;
    const now = performance.now();
    window.startSample ??= { tick, now };
    const ticks = tick - window.startSample.tick;
    if (ticks < 2400) return false;
    window.sample = { ticks, seconds: (now - window.startSample.now) / 1000 };
    return true;
  }, undefined, { timeout: 120000 });
  const { ticks, seconds } = await page.evaluate(() => window.sample);
  await page.close();
  console.log(rate, ticks, "ticks in", seconds.toFixed(3), "s ·", (ticks / seconds).toFixed(2), "ticks/s");
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    console.log("Chromium", browser.version(), "·", program, "·", count, "ants");
    await measure(browser, false);
    await measure(browser, true);
  } finally {
    await browser.close();
  }
}

main();
