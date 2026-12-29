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

test("outOfPeriodLine: last day played, or next opening", () => {
  const sp = loadModule("spectacles.js");
  assert.strictEqual(sp.outOfPeriodLine(NOEL, ["2026-10-31", "2026-10-03"], "2026-12-29"), "Vu pour la dernière fois le 31/10");
  assert.strictEqual(sp.outOfPeriodLine(NOEL, null, "2026-10-01"), "À partir du 18/12");
});
