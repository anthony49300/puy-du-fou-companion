const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

const SEASONS = [
  { year: 2025, start_date: "2025-04-05", end_date: "2025-11-11", planned_closures: [] },
  { year: 2026, start_date: "2026-04-04", end_date: "2027-01-03", planned_closures: [{ from: "2026-11-02", to: "2026-12-17" }] },
  { year: 2027, start_date: "2027-03-27", end_date: "2028-01-02", planned_closures: [] },
];

test("a season owns its days by date range, across New Year", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.seasonForDate(SEASONS, "2027-01-03").year, 2026);
  assert.strictEqual(PDF.seasonForDate(SEASONS, "2027-01-04"), null);
  assert.strictEqual(PDF.seasonForDate(SEASONS, "2027-03-27").year, 2027);
});

test("offSeasonInfo around the season limits", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.offSeasonInfo(SEASONS, "2027-01-03"), null);
  const off = PDF.offSeasonInfo(SEASONS, "2027-01-04");
  assert.strictEqual(off.previous.year, 2026);
  assert.strictEqual(off.nextOpening, "2027-03-27");
  assert.strictEqual(PDF.offSeasonInfo(SEASONS, "2027-03-26").nextOpening, "2027-03-27");
  assert.strictEqual(PDF.offSeasonInfo(SEASONS, "2027-03-27"), null);
  // Before the first season, and after the last one.
  assert.strictEqual(PDF.offSeasonInfo(SEASONS, "2025-01-01").previous, null);
  assert.strictEqual(PDF.offSeasonInfo(SEASONS, "2028-02-01").nextOpening, null);
});

test("offSeasonInfo without seasons.json trusts the payload of that very day only", () => {
  const PDF = loadModule("app.js");
  const payload = { date: "2027-01-04", status: "out_of_season", next_opening: "2027-03-27", season: { year: 2026 } };
  assert.strictEqual(PDF.offSeasonInfo([], "2027-01-04", payload).nextOpening, "2027-03-27");
  assert.strictEqual(PDF.offSeasonInfo([], "2027-03-27", payload), null);
  assert.strictEqual(PDF.offSeasonInfo([], "2027-01-04"), null);
});

test("reopeningText counts calendar days, with a singular on the eve", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.reopeningText("2027-03-27", "2027-01-04"), "Réouverture dans 82 jours");
  assert.strictEqual(PDF.reopeningText("2027-03-27", "2027-03-25"), "Réouverture dans 2 jours");
  assert.strictEqual(PDF.reopeningText("2027-03-27", "2027-03-26"), "Réouverture demain");
  assert.strictEqual(PDF.reopeningText(null, "2027-01-04"), "Date de réouverture pas encore annoncée");
  // Across the spring clock change.
  assert.strictEqual(PDF.daysBetween("2027-03-27", "2027-03-29"), 2);
});

test("parisDateToday follows Paris, not the visitor's time zone", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.parisDateToday(new Date("2027-01-03T23:30:00Z")), "2027-01-04");
  assert.strictEqual(PDF.parisDateToday(new Date("2027-07-01T21:59:00Z")), "2027-07-01");
});

function withFiles(PDF, files) {
  global.fetch = (url) => {
    const name = url.replace(PDF.DATA_BASE, "");
    return Promise.resolve(name in files
      ? { ok: true, json: () => Promise.resolve(files[name]) }
      : { ok: false, status: 404 });
  };
}

test("fetchDay never returns the programme of another day", async () => {
  let PDF = loadModule("app.js");
  const today = PDF.isoDateToday();
  const year = +today.slice(0, 4);
  const seasons = { seasons: [{ year: year, start_date: year + "-01-01", end_date: year + "-12-31" }] };
  const old = { date: "2020-01-01", representation_count: 3 };

  withFiles(PDF, { "today.json": old, "seasons.json": seasons });
  await assert.rejects(PDF.fetchDay(today), (err) => err.notFound && err.latest === old);

  // today.json still from yesterday, but the day itself was already collected
  PDF = loadModule("app.js");
  withFiles(PDF, { "today.json": old, "seasons.json": seasons, ["history/" + year + "/" + today + ".json"]: { date: today } });
  assert.strictEqual((await PDF.fetchDay(today)).date, today);
});

test("fetchDay looks for early January under the season it ends", async () => {
  const PDF = loadModule("app.js");
  withFiles(PDF, { "seasons.json": { seasons: SEASONS }, "history/2026/2027-01-02.json": { date: "2027-01-02" } });
  assert.strictEqual((await PDF.fetchDay("2027-01-02")).date, "2027-01-02");
});

test("Ma journée: closed dates and the reopening to prepare", () => {
  const journee = loadModule("journee.js");
  const nextYear = new Date().getFullYear() + 1;
  journee._state.seasons = [
    { year: 2026, start_date: "2026-04-04", end_date: "2026-12-30", planned_closures: [{ from: "2026-11-02", to: "2026-12-17" }] },
    { year: nextYear, start_date: nextYear + "-12-30", end_date: nextYear + "-12-31", planned_closures: [] },
  ];
  assert.ok(journee.isClosedDate("2026-12-31"));
  assert.strictEqual(journee.reopeningFor("2026-12-31"), nextYear + "-12-30");
  assert.ok(journee.isClosedDate("2026-11-20"));
  assert.ok(!journee.isClosedDate("2026-08-20"));
  // A private event collected inside the planned closure is not "closed".
  journee._state.datesMap = { "2026-11-07": { status: "private_event" } };
  assert.ok(!journee.isClosedDate("2026-11-07"));
});

test("Statistiques: a season with no day collected is not offered", () => {
  const stats = loadModule("statistiques.js");
  const rows = [{ year: 2026, days_collected: 275 }, { year: 2027, days_collected: 0 }];
  assert.deepStrictEqual(stats.seasonsWithData(rows).map((s) => s.year), [2026]);
});
