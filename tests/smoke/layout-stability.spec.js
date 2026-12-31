// Real scrollbars: hidden ones would mask both the stray bar and the shift.
const { test, expect } = require("./site");

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const WIDTHS = [320, 360, 390, 430, 480, 560, 800, 1140, 1360, 1440, 1600];

test("Programme: the day selector stays in place when a day has no programme", async ({ page, visit }) => {
  await page.route(/2026-12-31\.json/, (r) => r.fulfill({ status: 404, body: "" }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit("open", "programme.html");
  const seen = {};
  for (const i of [0, 1, 2]) {
    await page.locator("#day-select .segment").nth(i).click();
    if (i === 0) await expect(page.locator("#programme-freshness")).toContainText("Vérifié");
    if (i === 2) await expect(page.locator("#programme-content")).toContainText("pas encore publié");
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const box = await page.locator("#day-select").boundingBox();
      (seen[width] = seen[width] || []).push([box.x, box.y, box.width].map(Math.round).join("/"));
    }
  }
  for (const width of WIDTHS) expect.soft(new Set(seen[width]).size, width + " px: " + seen[width].join(" ")).toBe(1);
});

test("Carnet: the tab bar never scrolls vertically", async ({ page, visit }) => {
  await visit("open", "carnet.html");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const extra = await page.locator(".tab-bar").evaluate((el) => [el.scrollHeight - el.clientHeight, el.offsetWidth - el.clientWidth]);
    expect.soft(extra, width + " px").toEqual([0, 0]);
  }
});
