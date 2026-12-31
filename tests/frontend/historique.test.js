const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

test("dayCellInfo: no record -> disabled, no data classes", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo(undefined, false, "2026-04-01");
  assert.strictEqual(info.disabled, true);
  assert.strictEqual(info.cls, "cal-day");
  assert.strictEqual(info.title, "Aucune donnée");
});

test("dayCellInfo: a normal collected day gets has-data, not disabled", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo({ status: "ok" }, false, "2026-08-26");
  assert.strictEqual(info.disabled, false);
  assert.strictEqual(info.cls, "cal-day has-data");
});

test("dayCellInfo: closed_day gets the is-closed class but stays clickable", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo({ status: "closed_day" }, false, "2026-08-28");
  assert.strictEqual(info.disabled, false);
  assert.strictEqual(info.cls, "cal-day has-data is-closed");
  assert.match(info.title, /Parc fermé/);
});

test("dayCellInfo: out_of_season is treated the same as closed_day", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo({ status: "out_of_season" }, false, "2027-02-01");
  assert.match(info.cls, /is-closed/);
});

test("dayCellInfo: private_event gets its own is-private class, stays clickable", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo({ status: "private_event" }, false, "2026-11-07");
  assert.strictEqual(info.disabled, false);
  assert.strictEqual(info.cls, "cal-day has-data is-private");
  assert.doesNotMatch(info.cls, /is-closed/);
  assert.match(info.title, /Privatisation/);
});

test("dayCellInfo: selected day gets is-selected", () => {
  const hist = loadModule("historique.js");
  const info = hist.dayCellInfo({ status: "ok" }, true, "2026-08-26");
  assert.match(info.cls, /is-selected/);
});

const sp = (slug, category, reps) => ({ slug, name: slug, category, representations: reps });
const at = (start, status) => ({ start, end: "23:00", is_continuous: false, status: status || "scheduled" });
const DAY = { spectacles: [
  sp("perouse", "spectacle_immersif", [{ start: "09:00", end: "20:00", is_continuous: true, status: "scheduled" }]),
  sp("noces", "spectacle_nocturne", [at("22:00", "complet")]),
  sp("vikings", "spectacle", [at("16:00"), at("11:30")]),
  sp("panache", "spectacle", [at("11:30")]),
] };

test("dayShows: one entry per show, first showing first, immersive shows last", () => {
  const hist = loadModule("historique.js");
  assert.deepStrictEqual(hist.dayShows(DAY).map((s) => [s.slug, s.kind, s.times]), [
    ["panache", "", ["11h30"]], ["vikings", "", ["11h30", "16h00"]], ["noces", "night", ["22h00 complet"]], ["perouse", "immersive", ["09h00–20h00"]],
  ]);
  assert.deepStrictEqual(hist.dayShows(null), []);
  assert.deepStrictEqual(hist.byHour(hist.dayShows(DAY)).map((h) => [h.time, h.names.length]), [["11h30", 2], ["16h00", 1], ["22h00 complet", 1]]);
});

test("compareDays: changed times, absent shows, identical ones", () => {
  const hist = loadModule("historique.js");
  const show = (slug, ...times) => ({ slug, name: slug, times });
  assert.deepStrictEqual(hist.compareDays([show("a", "10h00"), show("b", "11h00")], [show("a", "10h00"), show("b", "12h00"), show("c", "13h00")]), {
    changed: [{ name: "b", a: ["11h00"], b: ["12h00"] }, { name: "c", a: [], b: ["13h00"] }], same: ["a"],
  });
});

test("neighbour: nearest open day, even from a closed one", () => {
  const { neighbour } = loadModule("historique.js");
  const dates = ["2026-11-01", "2026-12-18", "2026-12-19"];
  assert.strictEqual(neighbour(dates, "2026-12-01", -1), "2026-11-01");
  assert.strictEqual(neighbour(dates, "2026-12-01", 1), "2026-12-18");
  assert.strictEqual(neighbour(dates, "2026-12-19", 1), null);
});
