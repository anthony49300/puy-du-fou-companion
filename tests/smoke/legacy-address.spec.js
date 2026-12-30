const { test, expect } = require("./site");

test("the home page opens at the root", async ({ page, visit, problems }) => {
  await visit("open", "");
  await expect(page.locator("h1").first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("old /site/ addresses still open, with their parameters", async ({ page, visit, origin, problems }) => {
  await visit("open", "site/");
  await expect(page).toHaveURL(`${origin}/open/`);
  await visit("open", "site/spectacles.html#les-vikings");
  await expect(page).toHaveURL(`${origin}/open/spectacles.html#les-vikings`);
  await visit("open", "site/comparaison.html?a=2025&b=2026");
  await expect(page).toHaveURL(/\/open\/comparaison\.html\?a=2025&b=2026/);
  expect(problems).toEqual([]);
});
