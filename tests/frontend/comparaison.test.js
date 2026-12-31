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

test("shortLabel: fits the two lists on a phone", () => {
  const cmp = loadModule("comparaison.js");
  assert.strictEqual(cmp.shortLabel("2026-10"), "Oct. 2026");
  assert.strictEqual(cmp.shortLabel("2026"), "2026");
});

test("visibleRows: new shows rise, absent ones fall, under 0.5 % is stable", () => {
  const cmp = loadModule("comparaison.js");
  const row = (name, a, b, change) => ({ name, a: a && { sessions: a }, b: b && { sessions: b }, change });
  const rows = [row("Up", 10, 12, 0.2), row("Flat", 50, 50, 0.004), row("Down", 40, 20, -0.5), row("New", 0, 5, null), row("Gone", 30, 0, null)];
  const names = (filter, sort) => cmp.visibleRows(rows, filter, sort).map((r) => r.name);
  assert.deepStrictEqual(names("all", "played"), ["Flat", "Gone", "Down", "Up", "New"]);
  assert.deepStrictEqual(names("all", "change"), ["Gone", "New", "Down", "Up", "Flat"]);
  assert.deepStrictEqual(names("up", "name"), ["New", "Up"]);
  assert.deepStrictEqual(names("down", "name"), ["Down", "Gone"]);
});
