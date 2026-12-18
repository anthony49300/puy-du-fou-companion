const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

test("defaultPair: latest month that also exists the year before", () => {
  const cmp = loadModule("comparaison.js");
  const keys = ["2026-12", "2026-11", "2026-08", "2025-11", "2025-08"];
  assert.deepStrictEqual(cmp.defaultPair("month", keys, () => 20), { a: "2025-11", b: "2026-11" });
  // novembre trop peu rempli : on remonte jusqu'à août
  const days = { "2026-11": 1, "2025-11": 6 };
  assert.deepStrictEqual(cmp.defaultPair("month", keys, (k) => days[k] || 31), { a: "2025-08", b: "2026-08" });
});

test("defaultPair: falls back to the two most recent periods", () => {
  const cmp = loadModule("comparaison.js");
  assert.deepStrictEqual(cmp.defaultPair("season", ["2026", "2025"], () => 100), { a: "2025", b: "2026" });
  assert.deepStrictEqual(cmp.defaultPair("month", ["2026-12", "2026-11"], () => 30), { a: "2026-11", b: "2026-12" });
});

test("periodLabel: month and season labels", () => {
  const cmp = loadModule("comparaison.js");
  assert.strictEqual(cmp.periodLabel("2026-08"), "Août 2026");
  assert.strictEqual(cmp.periodLabel("2026"), "Saison 2026");
});
