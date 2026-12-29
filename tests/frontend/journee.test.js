const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

test("gapRowWithAddHereHtml renders nothing when no showing fits", () => {
  const journee = loadModule("journee.js");
  assert.strictEqual(journee.gapRowWithAddHereHtml({ gapMinutes: 38, candidates: [] }), "");
  assert.strictEqual(journee.gapRowWithAddHereHtml({ end: "09:15", candidates: [] }), "");
});

test("gapRowWithAddHereHtml keeps the suggestions when a showing fits", () => {
  const journee = loadModule("journee.js");
  const html = journee.gapRowWithAddHereHtml({
    gapMinutes: 90,
    candidates: [{ slug: "a", name: "Les Vikings", category: "spectacle", start: "14:00", end: "14:30", durationMinutes: 30 }],
  });
  assert.match(html, /90 min libres — ça tient/);
  assert.match(html, /Les Vikings/);
});

test("fixedCardHtml groups name, badges and gate note before the menu", () => {
  const journee = loadModule("journee.js");
  const html = journee.fixedCardHtml({ uid: "u1", slug: "a", name: "Les Noces de Feu", category: "spectacle_nocturne", start: "18:45", end: "19:15", estimated: true }, []);
  const order = ["day-card-name", "Nocturne", "Estimé", "Portes 18h15", "data-menu-toggle"].map((s) => html.indexOf(s));
  assert.ok(order.every((pos, i) => pos > (i ? order[i - 1] : -1)), order.join());
});
