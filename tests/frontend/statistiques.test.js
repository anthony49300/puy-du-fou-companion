const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

function makeRows(n) {
  const rows = [];
  const start = new Date(2026, 3, 4); // 2026-04-04
  for (let i = 0; i < n; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    rows.push({ date: iso, count: i });
  }
  return rows;
}

test("filterByPeriod keeps everything when there are fewer rows than the window", () => {
  const stats = loadModule("statistiques.js");
  const rows = makeRows(10);
  assert.strictEqual(stats.filterByPeriod(rows, 30).length, 10);
});

test("filterByPeriod keeps only the last N days, anchored on the last row", () => {
  const stats = loadModule("statistiques.js");
  const rows = makeRows(144);
  const filtered = stats.filterByPeriod(rows, 30);
  assert.strictEqual(filtered.length, 30);
  assert.strictEqual(filtered[filtered.length - 1].date, rows[rows.length - 1].date);
});

test("filterByPeriod returns everything when periodDays is 0 (toute la saison)", () => {
  const stats = loadModule("statistiques.js");
  const rows = makeRows(144);
  assert.strictEqual(stats.filterByPeriod(rows, 0).length, 144);
});

test("filterByPeriod counts calendar days, closed days included", () => {
  const stats = loadModule("statistiques.js");
  const rows = [{ date: "2026-10-01" }, { date: "2026-12-01" }, { date: "2026-12-31" }];
  assert.deepStrictEqual(stats.filterByPeriod(rows, 30).map((r) => r.date), ["2026-12-31"]);
  assert.deepStrictEqual(stats.filterByPeriod([], 30), []);
});

test("comparedYear: previous season, else the next one", () => {
  const { comparedYear } = loadModule("statistiques.js");
  assert.strictEqual(comparedYear([2027, 2026, 2025], 2027), 2026);
  assert.strictEqual(comparedYear([2026, 2025], 2025), 2026);
  assert.strictEqual(comparedYear([2026], 2026), null);
});

const INDEX = {
  spectacles: {
    a: { name: "Vikings", category: "spectacle", days: { "2026-05-01": "11:00,14:30", "2026-05-04": "11:00", "2026-05-05": "16:00" } },
    b: { name: "Pérouse", category: "spectacle_immersif", days: { "2026-05-01": "09:30-12:00,14:00-16:00", "2026-05-04": "10:00-11:30" } },
  },
};

function withSchedule() {
  const stats = loadModule("statistiques.js");
  global.window.PDF.scheduleStats = require("../../site/js/schedule-stats.js");
  return stats;
}

test("openingTimes: average per open day and season total, immersive shows only", () => {
  assert.deepStrictEqual(withSchedule().openingTimes(INDEX), [{ name: "Pérouse", days: 2, average: 180, total: 360 }]);
  assert.deepStrictEqual(withSchedule().openingTimes(null), []);
});

test("hourlyCounts and regularSlots", () => {
  const stats = withSchedule();
  assert.deepStrictEqual(stats.hourlyCounts(INDEX, "all"), [{ hour: 11, count: 2 }, { hour: 14, count: 1 }, { hour: 16, count: 1 }]);
  assert.deepStrictEqual(stats.regularSlots(INDEX, "share").map((r) => [r.name, r.continuous, r.slots[0].time]), [["Vikings", false, "11:00"], ["Pérouse", true, "09:30-12:00"]]);
  assert.deepStrictEqual(stats.regularSlots(INDEX, "name").map((r) => r.name), ["Pérouse", "Vikings"]);
});
