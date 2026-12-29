const fs = require("fs");
const { test, expect, accessibilityProblems, seedCarnet } = require("./site");

const LONG = "manuel:Le très très long spectacle " + "interminable".repeat(8);
const CARNET = {
  plans: {}, gate: 30, pass: { prixPass: 199, prixBillet: 47, prixCine: 32, fraisVisite: 0 },
  avis: { "les-vikings": { note: 5, com: "<b>Côté gauche</b>" } },
  visites: [
    { date: "2025-08-02", moment: "Jour", com: "", seen: { "les-vikings": 1 } },
    { date: "2026-05-01", moment: "Jour", com: "", seen: { "les-vikings": 2, "le-dernier-panache": 1, "les-amoureux-de-verdun": 1 } },
    { date: "2026-05-08", moment: "Jour", com: "", seen: { "les-vikings": 1, [LONG]: 1 } },
    { date: "2026-12-20", moment: "Soirée", com: "", seen: { "le-mystere-de-noel": 1, "les-noces-de-feu": 1 } },
    { date: "2027-01-02", moment: "Jour", com: "", seen: { "le-mime-et-letoile": 1 } },
  ],
};
const VIEWS = [
  { name: "phone", width: 360, height: 740 }, { name: "landscape", width: 740, height: 360 },
  { name: "text 200 %", width: 390, height: 844, zoom: true }, { name: "desktop", width: 1440, height: 900 },
];
const current = (page) => page.locator("#ma-saison").getAttribute("data-current");

for (const theme of ["light", "dark"]) {
  for (const view of VIEWS) {
    test(`every screen fits and is accessible: ${view.name}, ${theme}`, async ({ page, visit, problems }) => {
      await seedCarnet(page, CARNET);
      await page.setViewportSize(view);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      if (view.zoom) await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
      await visit("off-season", "ma-saison.html?annee=2026");
      const ids = await page.locator(".story-screen").evaluateAll((els) => els.map((el) => el.dataset.screen));
      expect(ids).toEqual(["opening", "visits", "showings", "top", "loved", "collection", "record", "rhythm", "comparison", "pass", "summary"]);
      for (const id of ids) {
        expect(await current(page)).toBe(id);
        const overflow = await page.evaluate(() => {
          const stage = document.querySelector(".story-stage");
          const nav = document.querySelector(".story-nav").getBoundingClientRect();
          const last = document.querySelector(".story-nav").lastElementChild.getBoundingClientRect();
          return {
            page: document.documentElement.scrollWidth > innerWidth, stage: stage.scrollWidth > stage.clientWidth,
            nav: nav.bottom > innerHeight + 1 || last.right > innerWidth, stageTooSmall: stage.clientHeight < 150,
          };
        });
        expect.soft(overflow, id).toEqual({ page: false, stage: false, nav: false, stageTooSmall: false });
        expect.soft(await accessibilityProblems(page), id).toEqual([]);
        await page.screenshot({ path: `${__dirname}/screenshots/season/${view.name}-${theme}-${id}.jpg`, type: "jpeg", quality: 70 });
        await page.keyboard.press("ArrowRight");
      }
      expect(problems).toEqual([]);
    });
  }
}

test("navigation, pass confirmation, simple page and exit", async ({ page, visit, problems }) => {
  await seedCarnet(page, CARNET);
  await page.setViewportSize({ width: 390, height: 844 });
  await visit("off-season", "index.html");
  await page.getByRole("link", { name: "Revivre ma saison 2026" }).click();
  await expect(page.locator(".story-title:visible")).toHaveText("Ma saison 2026");
  await page.waitForTimeout(1500);
  expect(await current(page)).toBe("opening"); // no automatic advance
  await page.locator('[data-act="next"]').click();
  await expect(page.locator("#story-title-visits")).toBeFocused();
  await page.mouse.click(300, 700);
  expect(await current(page)).toBe("showings");
  await expect(page.locator('[data-screen="showings"] .sr-only')).toHaveText("9");
  await page.mouse.click(30, 700);
  expect(await current(page)).toBe("visits");

  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  const pass = page.locator('[data-screen="pass"]');
  await expect(pass).not.toContainText("par visite");
  await pass.getByRole("button", { name: "Oui" }).click();
  await expect(pass).toContainText("49,75 € par visite");
  expect(await current(page)).toBe("pass");

  await page.getByRole("link", { name: "Voir tout sur une page" }).click();
  await expect(page.locator(".story-block")).toHaveCount(10);
  await expect(page.locator(".story-quote")).toHaveText("<b>Côté gauche</b>");
  expect(await accessibilityProblems(page)).toEqual([]);
  await page.getByRole("link", { name: "Voir écran par écran" }).click();
  await expect(page.locator(".story-top")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/carnet\.html#bilan$/);
  await expect(page.getByRole("link", { name: "Ma saison 2025" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("the shared image has the right size and can hide the favourite", async ({ page, visit, problems }) => {
  await seedCarnet(page, CARNET);
  await page.setViewportSize({ width: 390, height: 844 });
  await visit("off-season", "ma-saison.html?annee=2026#summary");
  await page.locator('[data-act="share"]').click();
  const send = page.locator('[data-act="send"]');
  for (const [format, height] of [["story", 1920], ["square", 1080]]) {
    await page.locator(`input[value="${format}"]`).check();
    await expect(send).toBeEnabled();
    await expect.poll(() => page.locator(".share-preview img").evaluate((img) => [img.naturalWidth, img.naturalHeight])).toEqual([1080, height]);
    const [download] = await Promise.all([page.waitForEvent("download"), send.click()]);
    expect(download.suggestedFilename()).toBe(`ma-saison-2026-${format}.png`);
    const file = `${__dirname}/screenshots/season/share-${format}.png`;
    await download.saveAs(file);
    expect(fs.statSync(file).size).toBeGreaterThan(30000);
  }
  expect(await accessibilityProblems(page)).toEqual([]);
  await page.locator("#shareHideLoved").check();
  await expect(send).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(await current(page)).toBe("summary");
  expect(problems).toEqual([]);
});

test("no visit: explains and links to the Carnet", async ({ page, visit, problems }) => {
  await visit("off-season", "ma-saison.html?annee=2026");
  await expect(page.getByText("Aucune visite enregistrée pour la saison 2026.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ouvrir mon carnet" })).toHaveAttribute("href", "carnet.html#visites");
  expect(await accessibilityProblems(page)).toEqual([]);
  await visit("off-season", "index.html");
  await expect(page.getByRole("link", { name: /Revivre ma saison/ })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("swipe changes the screen, a vertical move does not", async ({ page, visit }) => {
  await seedCarnet(page, CARNET);
  await visit("off-season", "ma-saison.html?annee=2026");
  const swipe = (dx, dy) => page.evaluate(([x, y]) => {
    const target = document.querySelector(".story-stage");
    const fire = (type, clientX, clientY) => {
      const touch = new Touch({ identifier: 1, target, clientX, clientY });
      target.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === "touchend" ? [] : [touch], changedTouches: [touch] }));
    };
    fire("touchstart", 200, 300);
    fire("touchend", 200 + x, 300 + y);
  }, [dx, dy]);
  await swipe(-120, 10);
  expect(await current(page)).toBe("visits");
  await swipe(60, 200);
  expect(await current(page)).toBe("visits");
  await swipe(120, 10);
  expect(await current(page)).toBe("opening");
});

test("Ma journée still exports its PNG", async ({ page, visit, problems }) => {
  await visit("open", "journee.html");
  await page.click("#btnComposeAuto");
  await page.click('dialog [data-act="apply"]');
  await page.getByRole("button", { name: /Exporter/ }).first().click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator('dialog [data-act="png"]').click()]);
  const file = `${__dirname}/screenshots/season/journee.png`;
  await download.saveAs(file);
  const png = fs.readFileSync(file);
  expect(png.readUInt32BE(16)).toBeGreaterThan(700);
  expect(png.length).toBeGreaterThan(30000);
  expect(problems).toEqual([]);
});
