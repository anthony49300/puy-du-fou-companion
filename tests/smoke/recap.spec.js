const { test, expect, accessibilityProblems } = require("./site");

for (const [theme, width] of [["light", 1280], ["dark", 360]]) {
  test(`season recap: compact figures, season switch (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 844 });
    await visit("open", "bilan.html");
    const tiles = page.locator("#bilan-content .stat-tile");
    await expect(tiles).toHaveCount(8);
    const [first, second] = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()];
    expect(second.y).toBe(first.y); // side by side, even on a phone
    await page.getByRole("button", { name: "2025" }).click();
    await expect(page.getByRole("button", { name: "2025" })).toBeFocused();
    await expect(page.locator("#bilan-content h2")).toContainText("2025");
    await expect(tiles.first()).toContainText(/8\s923/);
    await expect(tiles.nth(6)).toContainText("75 séances");
    expect(await accessibilityProblems(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `${__dirname}/screenshots/recap-2025-${theme}.jpg`, type: "jpeg", fullPage: true });
    expect(problems).toEqual([]);
  });
}
