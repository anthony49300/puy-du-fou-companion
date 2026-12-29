const { test, expect } = require("./site");

for (const width of [390, 1440]) {
  test(`compose a day, find it in the Programme, undo (${width}px)`, async ({ page, visit, problems, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await visit("open", "journee.html");
    // Before opening time: no showing is folded away as past.
    await page.clock.setFixedTime(new Date("2026-12-29T08:30:00+01:00"));
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#jour-official-status")).toContainText("chargé");
    // Keep the "Annuler" message (6 s) on screen while the other tab is checked.
    await page.evaluate(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => (ms === 6000 ? 0 : original(fn, ms, ...args));
    });

    await page.click("#btnComposeAuto");
    const proposed = await page.locator(".assistant-preview-list li").count();
    expect(proposed).toBeGreaterThan(3);
    await page.click('dialog [data-act="apply"]');
    await expect(page.locator(".day-card:visible")).toHaveCount(proposed);

    // The desktop grid also marks the continuous attractions, always added.
    const total = await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-carnet-v1")).plans["2026-12-29"].items.length);
    const programme = await context.newPage();
    await programme.setViewportSize({ width, height: 900 });
    await programme.goto(page.url().replace("journee.html", "programme.html"), { waitUntil: "networkidle" });
    const planned = programme.locator(width < 1100 ? "#programme-content .add-to-day-btn.is-added" : ".hgrid-block--myday");
    await expect(planned).toHaveCount(width < 1100 ? proposed : total);

    await page.locator(".toast-msg button").click();
    await expect(page.locator(".day-card")).toHaveCount(0);
    await programme.reload({ waitUntil: "networkidle" });
    await expect(planned).toHaveCount(0);
    expect(problems).toEqual([]);
  });
}
