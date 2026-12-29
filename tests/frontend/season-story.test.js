const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

const SEASONS = [
  { year: 2025, start_date: "2025-04-05", end_date: "2025-11-11" },
  { year: 2026, start_date: "2026-04-04", end_date: "2027-01-03" },
  { year: 2027, start_date: "2027-03-27", end_date: "2028-01-02" },
];
const SHOWS = {
  vik: { name: "Les Vikings", category: "spectacle", durations: { "11:00": 26, "15:00": 30 }, days: { "2026-05-01": "11:00,15:00", "2026-05-02": "11:00" } },
  pan: { name: "Le Dernier Panache", category: "spectacle", durations: { "10:00": 34 }, days: { "2026-05-01": "10:00" } },
  ren: { name: "La Renaissance du Château", category: "spectacle_immersif", durations: {}, days: { "2026-05-01": "10:00-18:00" } },
};
const CATALOGUE = Object.keys(SHOWS).map((slug) => ({ slug, name: SHOWS[slug].name, category: SHOWS[slug].category }));
const visit = (date, seen, com) => ({ date, moment: "Jour", com: com || "", seen });

function build(visites, more, data, year) {
  const m = loadModule("season-story.js");
  const story = m.buildSeasonStory(Object.assign({ visites }, more),
    Object.assign({ seasons: SEASONS, shows: SHOWS, catalogue: CATALOGUE, today: "2027-02-01" }, data), year || 2026);
  story.get = (id) => story.screens.find((s) => s.id === id);
  story.ids = story.screens.map((s) => s.id);
  story.m = m;
  return story;
}

test("no visit: no screen", () => {
  assert.deepStrictEqual(build([]).screens, []);
  assert.strictEqual(build([], {}, {}, 2026).visitCount, 0);
  assert.deepStrictEqual(build(undefined).screens, []);
});

test("one visit: short version, in the singular", () => {
  const s = build([visit("2026-05-01", { vik: 1 })]);
  assert.deepStrictEqual(s.ids, ["opening", "visits", "showings", "collection", "summary"]);
  assert.strictEqual(s.get("visits").title, "Une visite");
  assert.match(s.get("visits").text[0], /vendredi 1 mai 2026/);
  assert.deepStrictEqual(s.get("showings").figure, { value: 1, unit: "séance" });
  assert.strictEqual(s.share.top, null);
});

test("a January visit belongs to the previous season, by date range", () => {
  const m = loadModule("season-story.js");
  assert.strictEqual(m.seasonYearOf("2027-01-02", SEASONS), 2026);
  assert.strictEqual(m.seasonYearOf("2028-01-02", SEASONS), 2027);
  assert.strictEqual(m.seasonYearOf("2027-01-20", SEASONS), null);
  assert.strictEqual(m.seasonYearOf("2024-01-02", SEASONS), 2023);
  assert.deepStrictEqual(m.yearsWithVisits([visit("2027-01-02", {}), visit("2025-08-01", {})], SEASONS), [2026, 2025]);
  assert.strictEqual(build([visit("2026-12-20", { vik: 1 }), visit("2027-01-02", { vik: 1 })]).visitCount, 2);
});

test("many visits: totals, estimated time, record, month and weekday", () => {
  const s = build([
    visit("2026-05-01", { vik: 2, pan: 1 }), visit("2026-05-08", { vik: 1 }), visit("2026-06-12", { vik: 1, ren: 1 }), visit("2026-07-01", {}),
  ]);
  assert.strictEqual(s.get("showings").figure.value, 6);
  assert.match(s.get("showings").text[0], /environ 2 h/); // 4×26 + 34 = 138 min
  assert.match(s.get("showings").note, /Sans compter La Renaissance du Château/);
  assert.strictEqual(s.get("top").title, "Les Vikings");
  assert.strictEqual(s.get("record").figure.value, 3);
  assert.match(s.get("record").title, /1 mai 2026/);
  assert.strictEqual(s.get("rhythm").title, "Mai");
  assert.match(s.get("rhythm").text[1], /vendredi \(3 visites\)/);
  assert.strictEqual(s.get("collection").figure.value, 3);
  assert.strictEqual(s.get("collection").title, "Collection complète !");
});

test("ties are said, not hidden", () => {
  const s = build([visit("2026-05-01", { vik: 1, pan: 1 }), visit("2026-06-05", { vik: 1, pan: 1 })]);
  assert.strictEqual(s.get("top").title, "2 spectacles à égalité");
  assert.deepStrictEqual(s.get("top").list.map((e) => e.rank), [1, 1]);
  assert.strictEqual(s.get("record").title, "2 journées à égalité");
  assert.strictEqual(s.get("rhythm").title, "Mai et Juin");
  assert.strictEqual(s.get("rhythm").text.length, 1);

  const shows = {}, seen = {};
  for (let i = 0; i < 8; i++) { shows["s" + i] = { name: "S" + i, durations: {}, days: { "2026-05-01": "10:00" } }; seen["s" + i] = 1; }
  const many = build([visit("2026-05-01", seen), visit("2026-05-02", {})], {}, { shows, catalogue: [] });
  assert.strictEqual(many.get("top").list.length, 5);
  assert.match(many.get("top").note, /3 autres à égalité/);
});

test("best rated: absent without rating, limited to shows seen this season", () => {
  const visites = [visit("2026-05-01", { vik: 1 }), visit("2026-05-02", { pan: 1 })];
  assert.strictEqual(build(visites).get("loved"), undefined);
  assert.strictEqual(build(visites, { avis: { ren: { note: 5 }, vik: { note: 2 } } }).get("loved"), undefined);
  const s = build(visites, { avis: { vik: { note: 5, com: "<b>top</b>" }, pan: { note: 4 }, ren: { note: 5 } } });
  assert.strictEqual(s.get("loved").title, "Les Vikings");
  assert.strictEqual(s.get("loved").quote, "<b>top</b>");
  assert.strictEqual(build(visites, { avis: { vik: { note: 4 }, pan: { note: 4 } } }).get("loved").title, "Le Dernier Panache et Les Vikings");
});

test("manual shows and missing durations are counted but never timed", () => {
  const s = build([visit("2026-05-01", { "manuel:Cinéscénie": 1 })]);
  assert.deepStrictEqual(s.get("showings").text, []);
  assert.strictEqual(s.get("showings").note, "Durée inconnue pour Cinéscénie.");
  assert.strictEqual(s.get("collection").figure.value, 0);
  const noIndex = build([visit("2026-05-01", { vik: 1 })], {}, { shows: null });
  assert.strictEqual(noIndex.get("collection"), undefined);
  assert.strictEqual(noIndex.share.duration, null);
});

test("usual duration is weighted by the showings really played", () => {
  const m = loadModule("season-story.js");
  assert.strictEqual(m.usualDuration(SHOWS.vik), 26);
  assert.strictEqual(m.usualDuration(SHOWS.ren), null);
  assert.strictEqual(m.usualDuration(undefined), null);
});

test("previous season: compared only when it has visits", () => {
  const now = [visit("2026-05-01", { vik: 3 }), visit("2026-05-02", { vik: 1 })];
  assert.strictEqual(build(now).get("comparison"), undefined);
  const s = build(now.concat(visit("2025-08-01", { pan: 1 })));
  assert.strictEqual(s.visitCount, 2);
  assert.deepStrictEqual(s.get("comparison").text, ["1 visite de plus qu’en 2025.", "3 séances de plus qu’en 2025."]);
});

test("pass: no amount per visit before the price is confirmed for this season", () => {
  const visites = [visit("2026-05-01", { vik: 1 }), visit("2026-05-02", {})];
  assert.strictEqual(build(visites, { pass: { prixPass: 199 } }).get("pass").perVisit, null);
  assert.strictEqual(build(visites, { pass: { prixPass: 199, confirme: { 2025: 199 } } }).get("pass").confirmed, false);
  assert.strictEqual(build(visites, { pass: { prixPass: 210, confirme: { 2026: 199 } } }).get("pass").confirmed, false);
  assert.strictEqual(build(visites, { pass: { prixPass: 199, confirme: { 2026: 199 } } }).get("pass").perVisit, 99.5);
  assert.strictEqual(build(visites, { pass: { prixPass: 0 } }).get("pass"), undefined);
});

test("the shared image holds no comment, amount or date; the favourite can be hidden", () => {
  const s = build([visit("2026-05-01", { vik: 2 }, "secret-visite"), visit("2026-06-05", { pan: 1 })],
    { avis: { vik: { note: 5, com: "secret-avis" } }, pass: { prixPass: 199, confirme: { 2026: 199 } } });
  const text = JSON.stringify([s.share, s.m.shareFacts(s.share)]);
  assert.ok(!/secret|199|99,5|€|mai|juin|2026-/.test(text), text);
  assert.ok(s.m.shareFacts(s.share).some((f) => f[0] === "Coup de cœur"));
  assert.ok(!s.m.shareFacts(s.share, { hideLoved: true }).some((f) => f[0] === "Coup de cœur"));
});

test("season in progress", () => {
  const s = build([visit("2026-05-01", { vik: 1 })], {}, { today: "2026-12-29" });
  assert.strictEqual(s.title, "Ma saison 2026, pour l’instant");
  assert.strictEqual(build([visit("2026-05-01", {})], {}, { today: "2027-01-04" }).title, "Ma saison 2026");
});
