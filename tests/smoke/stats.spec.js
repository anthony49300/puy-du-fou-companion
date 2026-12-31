const { test, expect, accessibilityProblems } = require("./site");

for (const [theme, width] of [["light", 1280], ["dark", 360]]) {
  test(`three tabs, one season for the whole page (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 844 });
    await visit("open", "statistiques.html");
    const check = async (name) => {
      expect(await accessibilityProblems(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `${__dirname}/screenshots/stats-${name}-${theme}.jpg`, type: "jpeg", fullPage: true });
    };
    const total = page.locator("#statsTiles .stat-tile").first();
    await expect(total).toContainText(/9\s352/);
    await expect(total).toContainText(/2025 : 8\s923/);
    await check("chiffres");

    await page.getByRole("tab", { name: "Chiffres" }).press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Graphiques" })).toBeFocused();
    await expect(page).toHaveURL(/#graphiques$/);
    await expect(page.locator("#dailyChart rect")).toHaveCount(194);
    await expect(page.locator("#dailyReadout")).toHaveText("vendredi 15 mai : 75 séances, 16 spectacles (journée la plus chargée)");
    await expect(page.locator("#showBars .bar")).toHaveCount(19);
    await expect(page.locator("#immersiveBars .bar")).toHaveCount(4);
    await expect(page.locator("#immersiveBars .bar").first()).toContainText(/\d h \d\d \/ jour/);
    await expect(page.locator("#immersiveBars .bar").first()).toContainText(/h au total sur 194 jours/);
    await check("graphiques");
    await page.getByRole("button", { name: "30 jours" }).click();
    const box = await page.locator("#dailyChart").boundingBox();
    await page.locator("#dailyChart").click({ position: { x: box.width - 2, y: 100 } });
    await expect(page.locator("#dailyReadout")).toContainText("31 décembre");
    const hour = page.locator("#hourBars .bar", { hasText: "11 h" }).locator(".bar-count");
    const all = await hour.textContent();
    await page.getByRole("button", { name: "Week-end" }).click();
    await expect(hour).not.toHaveText(all);

    await page.getByRole("button", { name: "2025" }).click();
    await expect(page.getByRole("button", { name: "2025" })).toBeFocused();
    await expect(page.locator("#showBars .bar")).toHaveCount(17);
    await page.getByRole("tab", { name: "Créneaux" }).click();
    await expect(page.locator(".stats-slot")).toHaveCount(17);
    await expect(page.locator(".stats-slot h3").first()).not.toHaveText("L'Épée du Roi Arthur");
    await page.getByRole("button", { name: "Nom" }).click();
    await expect(page.locator(".stats-slot h3").nth(0)).toHaveText("L'Épée du Roi Arthur");
    await check("creneaux");
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#tab-creneaux")).toBeVisible();
    expect(problems).toEqual([]);
  });
}
