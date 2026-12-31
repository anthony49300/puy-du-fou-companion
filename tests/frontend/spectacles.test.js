const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

const NOEL = { active: true, category: "spectacle", active_periods: [{ from: "2026-12-18", to: "2027-01-03" }], stats: { avg_per_day: 4.53 } };

test("isInPeriod: permanent shows always run, ephemeral ones only within their dates", () => {
  const sp = loadModule("spectacles.js");
  assert.ok(sp.isInPeriod({ active: true, active_periods: [] }, "2026-12-29"));
  assert.ok(sp.isInPeriod(NOEL, "2026-12-18"));
  assert.ok(sp.isInPeriod(NOEL, "2027-01-03"));
  assert.ok(!sp.isInPeriod(NOEL, "2027-01-04"));
  assert.ok(!sp.isInPeriod({ active: false, active_periods: [] }, "2026-12-29"));
});

test("todayLine: count, next showing, end of day, continuous access and no showing", () => {
  const sp = loadModule("spectacles.js");
  const reps = [{ start: "16:30", end: "17:04" }, { start: "10:00", end: "10:34" }];
  assert.strictEqual(sp.todayLine(reps, 16 * 60 + 20), "2 séances aujourd'hui · prochaine à 16h30");
  assert.strictEqual(sp.todayLine(reps, 17 * 60), "2 séances aujourd'hui · plus de séance à venir");
  assert.strictEqual(sp.todayLine([{ start: "10:30", end: "20:00", is_continuous: true }], 0), "Accès continu aujourd'hui · 10h30–20h00");
  assert.strictEqual(sp.todayLine(undefined, 0), "Pas de séance aujourd'hui");
});

test("averageLine uses one French decimal", () => {
  const sp = loadModule("spectacles.js");
  assert.strictEqual(sp.averageLine(NOEL), "4,5 séances / jour en moyenne");
  assert.strictEqual(sp.averageLine({ category: "spectacle", stats: { avg_per_day: 1.04 } }), "1 séance / jour en moyenne");
});

test("offSeasonDates: last day played and next opening, for the card label", () => {
  const sp = loadModule("spectacles.js");
  const periods = [{ from: "2026-10-03", to: "2026-10-31" }, { from: "2027-10-01", to: "2027-11-06" }];
  const after = sp.offSeasonDates(periods, ["2026-10-31", "2026-10-03"], "2026-12-29");
  assert.deepStrictEqual(after, { last: "2026-10-31", next: "2027-10-01" });
  assert.strictEqual(sp.offSeasonLabel(after), "Retour le 1er octobre");
  assert.strictEqual(sp.offSeasonLabel(sp.offSeasonDates(periods, null, "2026-09-01")), "À partir du 3 octobre");
  assert.strictEqual(sp.offSeasonLabel(sp.offSeasonDates([], ["2026-10-31"], "2026-12-29")), "Hors saison");
});

test("nextDays: played, not played, programme not known yet, across the new year", () => {
  const sp = loadModule("spectacles.js");
  const index = { spectacles: { a: { days: { "2026-12-31": "16:00,11:30" } }, b: { days: { "2026-12-31": "10:00", "2027-01-01": "10:00" } } } };
  assert.deepStrictEqual(sp.nextDays(index, "a", "2026-12-31").map((d) => d.times), [["11:30", "16:00"], [], null]);
  assert.deepStrictEqual(sp.nextDays(null, "a", "2026-12-31").map((d) => d.times), [null, null, null]);
});

test("stripLevels: three shades up to the show's busiest day", () => {
  const { stripLevels } = loadModule("spectacles.js");
  assert.deepStrictEqual(stripLevels(1), [{ from: 1, to: 1 }]);
  assert.deepStrictEqual(stripLevels(3), [{ from: 1, to: 1 }, { from: 2, to: 2 }, { from: 3, to: 3 }]);
  assert.deepStrictEqual(stripLevels(5), [{ from: 1, to: 1 }, { from: 2, to: 3 }, { from: 4, to: 5 }]);
});
