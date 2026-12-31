const { test, expect, accessibilityProblems, seedCarnet } = require("./site");

const HTML = '<img src=x onerror="window.hacked=1">';
const carnetOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("pdf-carnet-v1")));

for (const theme of ["light", "dark"]) {
  test(`rate a show, find it on the card and in the visit, clear and undo (${theme})`, async ({ page, visit, problems }) => {
    await seedCarnet(page, { visites: [{ date: "2026-12-20", moment: "Jour", com: HTML, seen: { "les-vikings": 1 } }], plans: {}, gate: 30 });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await visit("open", "spectacles.html#les-vikings");
    const mine = page.locator(".my-rating");
    await expect(mine.locator("[data-rating-clear]")).toBeHidden();
    await mine.locator(".rating-star").nth(3).click();
    await page.keyboard.press("ArrowRight");
    await expect(mine.getByRole("radio", { name: "5 sur 5" })).toBeChecked();
    await mine.locator("textarea").fill(HTML);
    await expect(page.locator('[data-slug="les-vikings"] .rating-summary')).toContainText("5/5");
    expect((await carnetOf(page)).avis["les-vikings"]).toEqual({ note: 5, com: HTML, maj: "2026-12-29" });
    const box = await mine.locator(".rating-star").first().boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(await accessibilityProblems(page)).toEqual([]);

    await mine.locator("[data-rating-clear]").click();
    expect((await carnetOf(page)).avis).toEqual({});
    await page.locator(".toast-msg button").click();
    await expect(mine.locator("textarea")).toHaveValue(HTML);

    await visit("open", "carnet.html");
    await page.locator(".visit-card [data-editv]").click();
    const seen = page.locator('#visitChecklist [data-rating-key="les-vikings"]');
    await expect(seen.locator(".rating-value")).toHaveText("5 sur 5");
    await expect(seen.locator("textarea")).toHaveValue(HTML);
    await expect(page.locator(".visit-card-com", { hasText: "<img" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && !window.hacked)).toBe(true);
    expect(await accessibilityProblems(page)).toEqual([]);
    await page.screenshot({ path: `${__dirname}/screenshots/ratings-carnet-${theme}.jpg`, type: "jpeg", fullPage: true });
    expect(problems).toEqual([]);
  });
}
