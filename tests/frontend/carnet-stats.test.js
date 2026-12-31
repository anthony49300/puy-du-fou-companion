const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

const PASS = { prixPass: 144, prixBillet: 47, prixCine: 30, fraisVisite: 10, saisons: { 2025: { prixPass: 120 } } };
const visit = (date, seen) => ({ date, moment: "Jour", com: "", seen });

test("passFor: prices of the season, general ones otherwise", () => {
  const m = loadModule("carnet-stats.js");
  assert.strictEqual(m.passFor(PASS, 2025).prixPass, 120);
  assert.strictEqual(m.passFor(PASS, 2025).prixBillet, 47);
  assert.strictEqual(m.passFor(PASS, 2026).prixPass, 144);
  assert.strictEqual(m.passFor(undefined, 2026).prixPass, undefined);
});

test("budget: one pass per season, added up for the global view", () => {
  const m = loadModule("carnet-stats.js");
  const budgetOf = (visits, year) => m.budget(m.compute(visits, m.columns([{ slug: "a", name: "A" }], visits)), m.passFor(PASS, year));
  const b2025 = budgetOf([visit("2025-05-01", { a: 1 }), visit("2025-06-01", { a: 2, "manuel:Cinéscénie": 1 })], 2025);
  assert.deepStrictEqual(b2025, { visits: 2, seances: 4, pass: 120, total: 170, withoutPass: 94, threshold: 3 });
  const b2026 = budgetOf([visit("2026-05-01", { a: 1 })], 2026);
  assert.deepStrictEqual(m.addBudgets([b2025, b2026]), { visits: 3, seances: 5, pass: 264, total: 324, withoutPass: 141 });
});
