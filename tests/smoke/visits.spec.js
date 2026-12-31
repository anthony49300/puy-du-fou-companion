const { test, expect, accessibilityProblems, seedCarnet } = require("./site");

const VISITS = [
  { date: "2025-07-14", moment: "Jour", com: "", seen: { "les-vikings": 1 } },
  { date: "2026-05-02", moment: "Après-midi", com: "Avec les cousins", seen: { "les-vikings": 2, "le-dernier-panache": 1, "manuel:Cinéscénie": 1 } },
  { date: "2026-10-24", moment: "Jour", com: "", seen: { "les-vikings": 1, "le-dernier-panache": 1, "le-grand-carillon": 1, "le-secret-de-la-lance": 1, "les-noces-de-feu": 1, "le-premier-royaume": 1 } },
];
const visitsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("pdf-carnet-v1")).visites);
const seenOn = async (page, date) => (await visitsOf(page)).find((v) => v.date === date).seen;
const open = async (page, visit, width, theme) => {
  await seedCarnet(page, { visites: VISITS, plans: {}, gate: 30 });
  await page.setViewportSize({ width, height: 800 });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await visit("open", "carnet.html");
};

for (const theme of ["light", "dark"]) {
  test(`phone: cards, seasons, steppers, delete and undo (${theme})`, async ({ page, visit, problems }) => {
    await open(page, visit, 360, theme);
    await expect(page.locator(".visit-grid-wrap")).toBeHidden();
    const cards = page.locator(".visit-card");
    await expect(cards.locator("h4")).toHaveText(["sam. 24 oct. 2026", "sam. 2 mai 2026"]);
    await expect(cards.first().locator(".visit-shows li")).toHaveCount(5);
    await cards.first().locator("[data-morev]").click();
    await expect(cards.first().locator(".visit-shows li")).toHaveCount(6);
    await page.screenshot({ path: `${__dirname}/screenshots/visits-phone-${theme}.jpg`, type: "jpeg", fullPage: true });
    expect(await accessibilityProblems(page)).toEqual([]);

    await cards.nth(1).locator("[data-editv]").click();
    const sheet = page.locator("#visitDetailWrap");
    const more = sheet.getByRole("button", { name: "Ajouter une séance : Le Dernier Panache" });
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(more).toBeDisabled();
    await expect(sheet.getByRole("button", { name: "Retirer une séance : Le Dernier Panache" })).toBeFocused();
    expect(await seenOn(page, "2026-05-02")).toEqual({ "les-vikings": 2, "le-dernier-panache": 2, "manuel:Cinéscénie": 1 });
    await page.screenshot({ path: `${__dirname}/screenshots/visits-sheet-${theme}.jpg`, type: "jpeg" });
    expect(await accessibilityProblems(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await sheet.locator("#visitDate").fill("2026-10-24");
    await sheet.locator("#visitDate").blur();
    await expect(sheet.locator(".toast-msg")).toContainText("déjà utilisée");
    await page.keyboard.press("Escape");
    await expect(cards.nth(1).locator("[data-editv]")).toBeFocused();

    await cards.nth(1).locator("[data-editv]").click();
    await sheet.locator("#btnDeleteVisitDetail").click();
    await expect(cards).toHaveCount(1);
    await page.locator(".toast-undo-btn").click();
    await expect(cards).toHaveCount(2);

    await page.getByRole("button", { name: "Toutes" }).click();
    await expect(page.locator(".visit-season")).toHaveText([/Saison 2026\s+2 visites · 11 séances/, /Saison 2025\s+1 visite · 1 séance/]);
    expect(problems).toEqual([]);
  });

  test(`desktop: table, hidden shows, cells and totals (${theme})`, async ({ page, visit, problems }) => {
    await open(page, visit, 1280, theme);
    await expect(page.locator(".visit-cards")).toBeHidden();
    const rows = page.locator("#tblVisites tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("sam. 24 oct. 2026");
    const heads = page.locator("#tblVisites thead th");
    await expect(heads).toHaveCount(7 + 2);
    await expect(page.locator("#tblVisites tfoot td").last()).toHaveText("10");

    const cell = page.locator('[data-cell="1|le-dernier-panache"]');
    await cell.focus();
    await page.keyboard.press("Enter");
    await expect(cell).toHaveText("×2");
    await expect(cell).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await seenOn(page, "2026-05-02")).toEqual({ "les-vikings": 2, "manuel:Cinéscénie": 1 });
    await page.locator('[data-cell="1|manuel:Cinéscénie"]').click();
    await page.locator('[data-cell="1|manuel:Cinéscénie"]').click();
    await expect(page.locator("#tblVisites tfoot td").last()).toHaveText("8");

    await page.getByLabel("Afficher les spectacles jamais vus").check();
    expect(await heads.count()).toBeGreaterThan(15);
    const cut = await page.locator("#tblVisites thead span").evaluateAll((els) => els.filter((el) => el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent));
    expect(cut).toEqual([]);
    await page.getByRole("button", { name: "Toutes" }).click();
    await expect(page.locator(".visit-season-row")).toHaveCount(2);
    await page.screenshot({ path: `${__dirname}/screenshots/visits-table-${theme}.jpg`, type: "jpeg", fullPage: true });
    expect(await accessibilityProblems(page)).toEqual([]);

    await rows.nth(1).locator("[data-editv]").click();
    await expect(page.locator("#visitDate")).toHaveValue("2026-10-24");
    await page.locator("#btnCloseVisitDetail").click();
    await expect(page.locator('#tblVisites [data-editv="2"]')).toBeFocused();
    expect(problems).toEqual([]);
  });
}

test("first visit: empty state, then every show can be ticked", async ({ page, visit, problems }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await visit("open", "carnet.html");
  await expect(page.locator("#visitList")).toContainText("Aucune visite");
  await page.locator("#btnAddVisit").click();
  await expect(page.locator("#visitDate")).toHaveValue("2026-12-29");
  await page.locator("#btnCloseVisitDetail").click();
  expect(await page.locator("#tblVisites thead th").count()).toBeGreaterThan(15);
  expect(problems).toEqual([]);
});

for (const theme of ["light", "dark"]) {
  test(`one season filter for the three tabs, one pass per season (${theme})`, async ({ page, visit, problems }) => {
    await open(page, visit, 360, theme);
    await page.getByRole("tab", { name: "Bilan" }).click();
    const kpi = (id, label) => page.locator(`#${id} .stat-tile`, { hasText: label }).locator(".stat-value");
    await expect(kpi("bilanKpis", "Visites")).toHaveText("2");
    await expect(page.locator("#bilanSaisons a")).toHaveCount(2);
    await page.locator("#bilanTools").getByRole("button", { name: "2025" }).click();
    await expect(page.locator("#bilanTools").getByRole("button", { name: "2025" })).toBeFocused();
    await expect(kpi("bilanKpis", "Visites")).toHaveText("1");
    await expect(page.locator("#bilanJamaisVus")).not.toContainText("Le Mystère de Noël");
    await expect(page.locator("#bilanJamaisVus")).toContainText("Le Dernier Panache");

    await page.getByRole("tab", { name: "Pass" }).click();
    await expect(page.locator("#passTools [aria-pressed=true]")).toHaveText("2025");
    await expect(page.locator("#passHint")).toContainText("Tarifs non saisis pour 2025");
    await page.locator("#prixPass").fill("120");
    await expect(page.locator("#passHint")).toBeHidden();
    await expect(page.locator("#passRenta")).toContainText("120,00");
    await page.locator("#passTools").getByRole("button", { name: "2026" }).click();
    await expect(page.locator("#prixPass")).toHaveValue("199");
    await page.locator("#passTools").getByRole("button", { name: "Toutes" }).click();
    await expect(page.locator("#passPrices")).toBeHidden();
    await expect(page.locator("#passRenta h3")).toHaveText(["Saison 2026", "Saison 2025"]);
    await expect(kpi("passKpis", "Sans le pass")).toHaveText(/^141,00/);
    await expect(kpi("passKpis", "Reste à amortir")).toHaveText(/^178,00/);
    expect(await accessibilityProblems(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `${__dirname}/screenshots/pass-all-${theme}.jpg`, type: "jpeg", fullPage: true });
    await page.getByRole("tab", { name: "Bilan" }).click();
    await expect(kpi("bilanKpis", "Visites")).toHaveText("3");
    await page.screenshot({ path: `${__dirname}/screenshots/bilan-all-${theme}.jpg`, type: "jpeg", fullPage: true });
    expect((await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-carnet-v1")).pass.saisons))["2025"].prixPass).toBe(120);
    expect(problems).toEqual([]);
  });
}
