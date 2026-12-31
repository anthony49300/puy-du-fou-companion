const { test, expect, accessibilityProblems } = require("./site");

for (const [theme, width] of [["light", 1280], ["dark", 360]]) {
  test(`comparison cards, filter, sort and shared link (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 844 });
    const check = async (name) => {
      expect(await accessibilityProblems(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".segment").evaluateAll((all) => all.filter((s) => s.scrollWidth > s.clientWidth || s.offsetHeight > 46).length)).toBe(0);
      await page.screenshot({ path: `${__dirname}/screenshots/compare-${name}-${theme}.jpg`, type: "jpeg", fullPage: true });
    };
    await visit("open", "comparaison.html");
    await expect(page).toHaveURL(/a=2025-10&b=2026-10$/);
    await expect(page.locator("#compare-summary h2")).toHaveText(/^7,6\s% de séances par jour en moins$/);
    const shows = page.locator("#compare-shows .compare-item");
    await expect(shows).toHaveCount(13);
    await expect(shows.first()).toContainText("L'Épée du Roi Arthur");
    await expect(page.locator("#compare-immersives .compare-item")).toHaveCount(4);
    await check("month");

    await page.getByRole("button", { name: /^Hausse/ }).click();
    await expect(page.getByRole("button", { name: /^Hausse/ })).toBeFocused();
    await expect(shows).toHaveCount(1);
    await expect(shows).toContainText("Les Noces de Feu");
    await page.getByRole("button", { name: /^Tous/ }).click();

    await page.getByRole("button", { name: "Saison entière" }).click();
    await page.getByLabel("Trier les spectacles").selectOption("change");
    await expect(shows).toHaveCount(15);
    await expect(shows.first().locator(".change")).toHaveText("Nouveau");
    await check("season");
    await page.getByRole("button", { name: "Inverser les deux périodes" }).click();
    await expect(page).toHaveURL(/a=2026&b=2025$/);
    await expect(shows.first().locator(".change")).toHaveText("Absent");
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#compare-a")).toHaveValue("2026");
    expect(problems).toEqual([]);
  });
}
