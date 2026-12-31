const { test, expect, accessibilityProblems } = require("./site");

for (const [theme, width] of [["light", 1280], ["dark", 360]]) {
  test(`show sheet: list, tabs, seasons, filters and way back (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    const phone = width < 960;
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await visit("open", "spectacles.html");
    const check = async (name) => {
      expect(await accessibilityProblems(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: `${__dirname}/screenshots/show-${name}-${theme}.jpg`, type: "jpeg", fullPage: true });
    };
    const card = (slug) => page.locator(`.spectacle-card[data-slug="${slug}"]`);
    const title = page.locator("#sheet-title");
    await expect(page.locator("#detail-panel")).toBeHidden();
    await expect(page.locator(".is-off .spectacle-card")).toHaveCount(3);
    await expect(card("le-bal-des-oiseaux-fantomes")).toContainText("Retour le 27 mars");
    await expect(card("la-frairie-de-la-toussaint").locator(".off-tag")).toHaveText("Hors saison");
    await check("list");

    // The sheet opens at its name; the browser's Back button returns to the same card.
    await card("les-vikings").click();
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
    await expect(page).toHaveURL(/#les-vikings$/);
    await expect(card("la-frairie-de-la-toussaint")).toBeVisible({ visible: !phone });
    await expect(page.locator(".sheet-day").nth(0).locator("s")).toHaveText(["10h30", "11h45"]);
    await expect(page.locator(".sheet-day").nth(0).locator("span.time-chip")).toHaveText(["14h45", "16h00"]);
    await expect(page.locator("#sheet-figures")).toContainText("2025 : ");
    await check("essentiel");
    await page.goBack();
    await expect(card("les-vikings")).toBeFocused();
    await expect(card("les-vikings")).toBeInViewport();
    await page.keyboard.press("Enter");

    await page.getByRole("tab", { name: "L'essentiel" }).press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Horaires" })).toBeFocused();
    const first = page.locator("#schedule-results .pair-bar").first();
    const whole = await first.textContent();
    await check("horaires");
    await page.getByRole("button", { name: "Week-end" }).click();
    await expect(page.getByRole("button", { name: "Week-end" })).toBeFocused();
    await expect(first).not.toHaveText(whole);
    await page.getByRole("button", { name: "Tous", exact: true }).click();
    await page.getByLabel("Période").selectOption("custom");
    await page.getByLabel("Du", { exact: true }).fill("2026-10-10");
    await page.getByLabel("au", { exact: true }).fill("2026-10-25");
    await expect(page.locator("#schedule-results")).toContainText("(12 jours");
    for (const period of ["holidays", "school", "month:10"]) await page.getByLabel("Période").selectOption(period);

    await page.getByRole("tab", { name: "Saison" }).click();
    await expect(page.locator(".strip-row")).toHaveCount(4);
    await check("saison");
    await page.locator("#detail-panel").getByRole("button", { name: "2025" }).click();
    await expect(page.locator("#detail-panel").getByRole("button", { name: "2025" })).toBeFocused();
    await expect(page.getByRole("tab", { name: "Saison" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#tab-saison .bars-legend").first()).toHaveText("20252026");

    await page.getByRole("button", { name: "Tous les spectacles" }).click();
    await expect(title).toHaveCount(0);
    await expect(page).toHaveURL(/spectacles\.html$/);
    expect(problems).toEqual([]);
  });

  test(`off-season and immersive shows, direct link, closed park (${theme}, ${width}px)`, async ({ page, visit, problems }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await visit("open", "spectacles.html#le-bal-des-oiseaux-fantomes");
    await expect(page.locator(".off-card")).toContainText("Retour prévu le 27 mars 2027");
    await expect(page.locator(".off-card")).toContainText("Dernière séance le 1er novembre 2026");
    await expect(page.locator("#sheet-figures")).toContainText("Séances");
    expect(await accessibilityProblems(page)).toEqual([]);
    await page.screenshot({ path: `${__dirname}/screenshots/show-off-${theme}.jpg`, type: "jpeg", fullPage: true });
    await page.getByRole("button", { name: "Tous les spectacles" }).click();
    await expect(page.locator(".spectacle-group.is-off")).toBeVisible();

    await visit("open", "spectacles.html?x=1#le-premier-royaume");
    await expect(page.locator("#sheet-figures")).toContainText("Total de la saison");
    await page.getByRole("tab", { name: "Horaires" }).click();
    expect(await accessibilityProblems(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `${__dirname}/screenshots/show-immersive-${theme}.jpg`, type: "jpeg", fullPage: true });

    await visit("off-season", "spectacles.html#les-vikings");
    await expect(page.locator(".sheet-cards .card").first()).toContainText("Réouverture le 27 mars 2027");
    expect(problems).toEqual([]);
  });
}
