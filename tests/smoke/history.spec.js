const { test, expect, accessibilityProblems } = require("./site");

for (const [theme, width] of [["light", 1280], ["dark", 360]]) {
  test(`one calendar, day by show or hour, comparison (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: 844 });
    const check = async (name) => {
      expect(await accessibilityProblems(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `${__dirname}/screenshots/history-${name}-${theme}.jpg`, type: "jpeg", fullPage: true });
    };
    const day = page.locator("#day-detail");
    await visit("open", "historique.html");
    await expect(day.locator("h2")).toHaveText("jeudi 31 décembre 2026");
    await expect(day.locator(".hist-count")).toHaveText("11 spectacles, 33 séances et 4 immersifs ouverts");
    await expect(day.locator(".hist-line")).toHaveCount(15);
    await expect(page.getByLabel("Jour d'ouverture suivant")).toBeDisabled();
    await check("day");
    await page.getByRole("button", { name: "Par heure" }).click();
    await expect(page.getByRole("button", { name: "Par heure" })).toBeFocused();
    await expect(day.locator(".hist-hour").first()).toBeVisible();
    await page.getByLabel("Jour d'ouverture précédent").click();
    await expect(day.locator("h2")).toHaveText("mercredi 30 décembre 2026");
    await expect(page.getByLabel("Jour d'ouverture précédent")).toBeFocused();
    await page.getByRole("button", { name: "Par spectacle" }).click();

    await page.getByRole("button", { name: "Comparer" }).click();
    await expect(page.getByRole("status").filter({ hasText: "deuxième date" })).toBeVisible();
    await page.locator('[data-date="2026-12-31"]').click();
    await expect(page.locator('[data-date="2026-12-31"]')).toBeFocused();
    await expect(day.locator("h2")).toHaveText("30 déc. et 31 déc. 2026");
    await expect(day.locator(".time-chip.is-before").first()).toBeVisible();
    await expect(day.locator(".time-chip.is-after").first()).toBeVisible();
    await expect(page.locator(".cal-day.is-selected")).toHaveCount(2);
    await check("compare");
    await page.getByRole("button", { name: "Fermer la comparaison" }).click();
    await expect(day.locator("h2")).toHaveText("mercredi 30 décembre 2026");
    await expect(page.locator(".cal-day.is-selected")).toHaveCount(1);

    await page.getByLabel("Mois", { exact: true }).focus();
    await page.getByLabel("Mois", { exact: true }).selectOption("2025-08");
    await expect(page.getByLabel("Mois", { exact: true })).toBeFocused();
    await expect(page.locator("#calendar-extras h3")).toHaveText("Août 2025");
    await page.getByLabel("Colorer le calendrier selon").focus();
    await page.getByLabel("Colorer le calendrier selon").selectOption({ label: "Les Vikings" });
    await expect(page.locator("#calendar-extras")).toContainText("Jours de jeu");
    await expect(page.getByLabel("Colorer le calendrier selon")).toBeFocused();
    expect(problems).toEqual([]);
  });
}

test("closed day: status shown, no programme", async ({ page, visit }) => {
  await visit("open", "historique.html");
  await page.locator(".cal-day.is-closed").first().click();
  await expect(page.locator("#day-detail .status-banner")).toContainText(/ferm/i);
  await expect(page.locator("#day-detail .hist-line")).toHaveCount(0);
  await page.getByLabel("Jour d'ouverture suivant").click();
  await expect(page.locator("#day-detail h2")).toContainText("2026");
});
