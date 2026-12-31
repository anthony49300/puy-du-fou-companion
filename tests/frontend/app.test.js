const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

test("formatDateFR formats an ISO date as DD/MM/YYYY", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.formatDateFR("2026-08-26"), "26/08/2026");
});

test("formatDateFR returns a placeholder for an invalid date", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.formatDateFR(""), "—");
});

test("formatTimeFR converts HH:MM to HHhMM", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.formatTimeFR("09:05"), "09h05");
  assert.strictEqual(PDF.formatTimeFR(null), "—");
});

test("timeToMinutes converts HH:MM to minutes since midnight", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.timeToMinutes("01:30"), 90);
  assert.strictEqual(PDF.timeToMinutes(null), null);
});

test("matchesSearch is accent- and case-insensitive", () => {
  const PDF = loadModule("app.js");
  assert.ok(PDF.matchesSearch("L'Épée du Roi Arthur", "epee"));
  assert.ok(PDF.matchesSearch("L'Épée du Roi Arthur", "ÉPÉE"));
  assert.ok(!PDF.matchesSearch("Les Vikings", "epee"));
});

test("categoryLabel falls back to Autre for an unknown category", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.categoryLabel("spectacle_nocturne"), "Spectacle nocturne");
  assert.strictEqual(PDF.categoryLabel("n-importe-quoi"), "Autre");
});

test("isLateHour flags nocturnal hours (>=21h or <5h)", () => {
  const PDF = loadModule("app.js");
  assert.ok(PDF.isLateHour("21:45"));
  assert.ok(PDF.isLateHour("00:30"));
  assert.ok(!PDF.isLateHour("14:00"));
});

test("escapeHtml neutralizes HTML-significant characters", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.escapeHtml("<b>&\"'"), "&lt;b&gt;&amp;&quot;&#39;");
});

test("historyJsonPath builds a year-partitioned path", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.historyJsonPath("2026-08-26", 2026), "history/2026/2026-08-26.json");
  assert.strictEqual(PDF.historyJsonPath("2026-08-26"), "history/2026/2026-08-26.json");
});

/* ----------------------------------------------------------------------
 * computeUpcoming — horloge fixée à 14h15 (2026-08-26) pour des résultats
 * déterministes : voir le detail des horaires choisis dans les commentaires
 * ci-dessous, chacun illustrant un cas différent (en cours, dans l'heure,
 * dernière séance, dernière séance ET dans l'heure, accès continu exclu).
 * -------------------------------------------------------------------- */
function sampleToday() {
  return {
    spectacles: [
      {
        name: "Les Vikings", slug: "les-vikings", category: "spectacle",
        representations: [
          { start: "10:00", end: "10:30", is_continuous: false }, // passée
          { start: "14:00", end: "14:30", is_continuous: false }, // en cours
          { start: "14:50", end: "15:20", is_continuous: false }, // dans l'heure ET dernière séance
        ],
      },
      {
        name: "Le Mime et l'Étoile", slug: "le-mime", category: "spectacle",
        representations: [
          { start: "14:20", end: "14:45", is_continuous: false }, // dans l'heure, pas la dernière
          { start: "20:00", end: "20:25", is_continuous: false }, // dernière séance, hors de l'heure
        ],
      },
      {
        name: "Le Signe du Triomphe", slug: "signe", category: "spectacle",
        representations: [
          { start: "15:00", end: "15:22", is_continuous: false }, // dans l'heure, seule séance -> aussi la dernière
        ],
      },
      {
        name: "Les Noces de Feu", slug: "les-noces-de-feu", category: "spectacle_nocturne",
        representations: [
          { start: "21:45", end: "22:10", is_continuous: false }, // prochain nocturne, loin
        ],
      },
      {
        name: "La Renaissance du Château", slug: "renaissance", category: "spectacle_immersif",
        representations: [
          { start: "09:30", end: "18:00", is_continuous: true }, // accès continu : exclu partout
        ],
      },
    ],
  };
}

function at(hh, mm) {
  return new Date(2026, 7, 26, hh, mm, 0); // 26 août 2026 (mois 0-indexé : 7 = août)
}

test("computeUpcoming picks the very next non-continuous showing as 'next'", () => {
  const PDF = loadModule("app.js");
  const upcoming = PDF.computeUpcoming(sampleToday(), at(14, 15));
  assert.strictEqual(upcoming.next.name, "Le Mime et l'Étoile");
  assert.strictEqual(upcoming.next.start, "14:20");
});

test("computeUpcoming lists currently in-progress showings, excluding continuous access", () => {
  const PDF = loadModule("app.js");
  const upcoming = PDF.computeUpcoming(sampleToday(), at(14, 15));
  assert.strictEqual(upcoming.inProgress.length, 1);
  assert.strictEqual(upcoming.inProgress[0].slug, "les-vikings");
  assert.strictEqual(upcoming.inProgress[0].start, "14:00");
});

test("computeUpcoming finds the next nocturnal showing regardless of how far it is", () => {
  const PDF = loadModule("app.js");
  const upcoming = PDF.computeUpcoming(sampleToday(), at(14, 15));
  assert.strictEqual(upcoming.nocturne.slug, "les-noces-de-feu");
  assert.strictEqual(upcoming.nocturne.start, "21:45");
});

test("computeUpcoming withinHour keeps only showings starting within 60 minutes, in order", () => {
  const PDF = loadModule("app.js");
  const upcoming = PDF.computeUpcoming(sampleToday(), at(14, 15));
  assert.deepStrictEqual(
    upcoming.withinHour.map((i) => i.slug + "@" + i.start),
    ["le-mime@14:20", "les-vikings@14:50", "signe@15:00"]
  );
});

test("computeUpcoming flags a slug as 'last of the day' only when its very next showing is also its last", () => {
  const PDF = loadModule("app.js");
  const upcoming = PDF.computeUpcoming(sampleToday(), at(14, 15));
  // les-vikings (14h50) et signe (15h00) sont chacun leur dernière séance ;
  // les-noces-de-feu (21h45) aussi (sa seule séance). le-mime, en revanche,
  // a sa PROCHAINE séance à 14h20 mais une autre suit à 20h00 : sa
  // prochaine séance n'est pas sa dernière, donc absent de la liste — même
  // si, prise isolément, sa séance de 20h00 serait bien "la dernière".
  assert.deepStrictEqual(
    upcoming.lastShowingSlugs.slice().sort(),
    ["les-noces-de-feu", "les-vikings", "signe"]
  );
  assert.ok(!upcoming.lastShowingSlugs.includes("le-mime"));
});

/* ----------------------------------------------------------------------
 * Carnet (plan du jour) : stockage partagé — mock localStorage en mémoire,
 * posé APRÈS loadModule() (qui réinitialise global.localStorage à un stub
 * no-op à chaque appel, voir helpers.js), pour obtenir un round-trip réel.
 * -------------------------------------------------------------------- */
function withMemoryLocalStorage() {
  var store = {};
  global.localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
  };
}

test("addToPlan creates the day's plan and adds the representation", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  const added = PDF.addToPlan("2026-08-26", { slug: "les-vikings", name: "Les Vikings", category: "spectacle", start: "14:00", end: "14:30", is_continuous: false });
  assert.strictEqual(added, true);
  const state = PDF.loadCarnetState();
  assert.strictEqual(state.plans["2026-08-26"].items.length, 1);
  assert.strictEqual(state.plans["2026-08-26"].items[0].slug, "les-vikings");
  assert.ok(state.plans["2026-08-26"].items[0].uid);
});

test("addToPlan does not add the same representation twice", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  const item = { slug: "les-vikings", name: "Les Vikings", category: "spectacle", start: "14:00", end: "14:30", is_continuous: false };
  assert.strictEqual(PDF.addToPlan("2026-08-26", item), true);
  assert.strictEqual(PDF.addToPlan("2026-08-26", item), false);
  assert.strictEqual(PDF.loadCarnetState().plans["2026-08-26"].items.length, 1);
});

test("isInPlan reflects whether a specific showing was already added", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  assert.strictEqual(PDF.isInPlan("2026-08-26", "les-vikings", "14:00"), false);
  PDF.addToPlan("2026-08-26", { slug: "les-vikings", name: "Les Vikings", category: "spectacle", start: "14:00", end: "14:30", is_continuous: false });
  assert.strictEqual(PDF.isInPlan("2026-08-26", "les-vikings", "14:00"), true);
  assert.strictEqual(PDF.isInPlan("2026-08-26", "les-vikings", "16:00"), false);
});

test("removeFromPlan removes a specific showing and reports success", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  PDF.addToPlan("2026-08-26", { slug: "les-vikings", name: "Les Vikings", category: "spectacle", start: "14:00", end: "14:30", is_continuous: false });
  assert.strictEqual(PDF.removeFromPlan("2026-08-26", "les-vikings", "14:00"), true);
  assert.strictEqual(PDF.isInPlan("2026-08-26", "les-vikings", "14:00"), false);
});

test("removeFromPlan returns false when there is nothing to remove", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  assert.strictEqual(PDF.removeFromPlan("2026-08-26", "les-vikings", "14:00"), false);
});

test("planItemExists detects a duplicate by slug + timing", () => {
  const PDF = loadModule("app.js");
  const plan = { items: [{ slug: "les-vikings", name: "Les Vikings", start: "10:00", end: "10:30", is_continuous: false }] };
  assert.ok(PDF.planItemExists(plan, { slug: "les-vikings", start: "10:00", end: "10:30", is_continuous: false }));
  assert.ok(!PDF.planItemExists(plan, { slug: "les-vikings", start: "16:00", end: "16:30", is_continuous: false }));
});

test("planItemExists falls back to name for manual (slug-less) entries", () => {
  const PDF = loadModule("app.js");
  const plan = { items: [{ slug: null, name: "Cinéscénie", start: "22:00", end: "23:40", is_continuous: false }] };
  assert.ok(PDF.planItemExists(plan, { slug: null, name: "Cinéscénie", start: "22:00", end: "23:40", is_continuous: false }));
});

test("icsEscape escapes backslash, semicolon, comma and newline per RFC 5545", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.icsEscape("A, B; C\\D\nE"), "A\\, B\\; C\\\\D\\nE");
});

test("icsEscape treats null/undefined as an empty string", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.icsEscape(null), "");
  assert.strictEqual(PDF.icsEscape(undefined), "");
});

/* ----------------------------------------------------------------------
 * unusualTodayItems : compared with the same day type within ±21 days
 * -------------------------------------------------------------------- */
// `count` weekdays (Mon-Fri) ending the day before `beforeDate`, all with `starts`.
function weekdays(beforeDate, count, starts) {
  const days = {};
  const d = new Date(beforeDate + "T12:00:00Z");
  while (Object.keys(days).length < count) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() % 6 !== 0) days[d.toISOString().slice(0, 10)] = starts;
  }
  return days;
}

function unusualFor(days, todayStarts) {
  loadModule("schedule-stats.js");
  const PDF = global.window.PDF;
  const today = {
    date: "2026-12-29", // Tuesday
    spectacles: [{ slug: "show", name: "Show", representations: todayStarts.map((s) => ({ start: s, is_continuous: false })) }],
  };
  return PDF.unusualTodayItems(today, { spectacles: { show: { name: "Show", days } } }, null).map((i) => i.kind + "@" + i.time);
}

test("unusualTodayItems ignores a pattern that only existed in another part of the season", () => {
  const days = Object.assign(weekdays("2026-08-31", 60, "09:45"), weekdays("2026-12-29", 7, "11:00"));
  assert.deepStrictEqual(unusualFor(days, ["11:00"]), []);
});

test("unusualTodayItems reports a genuine anomaly against nearby days", () => {
  assert.deepStrictEqual(unusualFor(weekdays("2026-12-29", 7, "11:00"), ["18:45"]), ["missing@11:00", "unexpected@18:45"]);
});

test("unusualTodayItems needs at least 5 comparable days", () => {
  assert.deepStrictEqual(unusualFor(weekdays("2026-12-29", 4, "11:00"), ["18:45"]), []);
  assert.strictEqual(unusualFor(weekdays("2026-12-29", 5, "11:00"), ["18:45"]).length, 2);
});

test("unusualBannerHtml lists at most 3 items under a single title", () => {
  const PDF = loadModule("app.js");
  const items = ["18:45", "19:00", "20:00", "21:00"].map((time) => ({ name: "Les Noces de Feu", kind: "unexpected", time }));
  const html = PDF.unusualBannerHtml(items, "2026-12-29");
  assert.strictEqual(html.match(/<li>/g).length, 3);
  assert.match(html, /<li>Les Noces de Feu : séance ajoutée à 18h45<\/li>/);
  assert.strictEqual(html.match(/Inhabituel aujourd'hui/g).length, 1);
  assert.match(html, /data-dismiss-unusual/);
});

/* ----------------------------------------------------------------------
 * Timestamps (always shown in Paris time) and freshness sentence
 * -------------------------------------------------------------------- */
test("formatDateTimeFR shows Paris time in winter and summer, with or without offset", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.formatDateTimeFR("2026-12-29T20:14:56+00:00"), "29/12/2026 à 21h14");
  assert.strictEqual(PDF.formatDateTimeFR("2026-12-29T20:14:56"), "29/12/2026 à 21h14");
  assert.strictEqual(PDF.formatDateTimeFR("2026-07-14T20:14:56"), "14/07/2026 à 22h14");
  assert.strictEqual(PDF.formatDateTimeFR("2026-07-14T22:14:56+02:00"), "14/07/2026 à 22h14");
  assert.strictEqual(PDF.formatDateTimeFR("2026-12-31T23:30:00Z"), "01/01/2027 à 00h30");
});

test("timestamps: a date alone does not shift, an invalid value is not displayed", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.formatDateTimeFR("2026-12-29"), "29/12/2026");
  assert.strictEqual(PDF.shortDateTimeFR("2026-07-14"), "14/07");
  assert.strictEqual(PDF.formatDateTimeFR("n'importe quoi"), "—");
  assert.strictEqual(PDF.formatDateTimeFR(null), "—");
});

test("freshnessText combines last check and last change, without repeating the same day", () => {
  const PDF = loadModule("app.js");
  const meta = { last_checked_at: "2026-12-29T20:14:56+00:00" };
  assert.strictEqual(PDF.freshnessText(meta, "2026-12-27T19:16:27"), "Vérifié le 29/12 à 21h14 · programme inchangé depuis le 27/12");
  assert.strictEqual(PDF.freshnessText(meta, "2026-12-29T02:24:08"), "Vérifié le 29/12 à 21h14");
  assert.strictEqual(PDF.freshnessText(meta, null), "Vérifié le 29/12 à 21h14");
});

test("freshnessText never claims a check without meta.json", () => {
  const PDF = loadModule("app.js");
  assert.strictEqual(PDF.freshnessText(null, "2026-12-27T19:16:27"), "Programme récupéré le 27/12/2026 à 20h16");
  assert.strictEqual(PDF.freshnessText(null, null), "");
});

/* ----------------------------------------------------------------------
 * Shared UI markup
 * -------------------------------------------------------------------- */
test("statusBannerHtml stays silent when all is well and keeps the other states", () => {
  const PDF = loadModule("app.js");
  const today = PDF.isoDateToday();
  assert.strictEqual(PDF.statusBannerHtml("ok", today, true, true), "");
  assert.strictEqual(PDF.statusBannerHtml("partial", today, true, true), "");
  assert.match(PDF.statusBannerHtml("ok", "2020-01-01", true, true), /pas celles d'aujourd'hui/);
  ["error", "stale", "closed_day", "out_of_season", "private_event"].forEach((status) => {
    assert.match(PDF.statusBannerHtml(status, today, true, true), /<svg class="icon"/, status);
  });
});

test("addToDayButtonHtml reflects the plan and escapes names", () => {
  const PDF = loadModule("app.js");
  withMemoryLocalStorage();
  const showing = { slug: "a", name: 'L\'"A"', category: "spectacle", start: "14:00", end: "14:30" };
  assert.match(PDF.addToDayButtonHtml("2026-12-29", showing), /aria-pressed="false"/);
  assert.match(PDF.addToDayButtonHtml("2026-12-29", showing), /data-name="L&#39;&quot;A&quot;"/);
  PDF.addToPlan("2026-12-29", showing);
  assert.match(PDF.addToDayButtonHtml("2026-12-29", showing), /is-added.*aria-pressed="true"/);
});

test("the site markup contains no emoji (icons.js instead)", () => {
  const fs = require("fs");
  const path = require("path");
  const site = path.join(__dirname, "..", "..", "site");
  const files = fs.readdirSync(site).filter((f) => f.endsWith(".html")).map((f) => path.join(site, f))
    .concat(fs.readdirSync(path.join(site, "js")).map((f) => path.join(site, "js", f)));
  // ☐ is allowed: checkbox of the plain-text export.
  const emoji = /[\u{1F000}-\u{1FFFF}\u2139\u231A-\u23FF\u2600-\u260F\u2611-\u27BF\u2B00-\u2BFF]/u;
  files.forEach((file) => {
    fs.readFileSync(file, "utf-8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      assert.ok(!emoji.test(line.replace(/☐/g, "")), path.basename(file) + ":" + (i + 1));
    });
  });
});

test("comparedYear: previous season, else the next one", () => {
  const { comparedYear } = loadModule("app.js");
  assert.strictEqual(comparedYear([2027, 2026, 2025], 2027), 2026);
  assert.strictEqual(comparedYear([2026, 2025], 2025), 2026);
  assert.strictEqual(comparedYear([2026], 2026), null);
});
