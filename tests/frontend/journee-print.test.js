const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

function items() {
  return [
    { name: "La Renaissance du Château", is_continuous: true },
    { name: "Les Vikings", start: "12:15", end: "12:41" },
    { name: "Le Mime et l'Étoile", start: "09:30", end: "09:58" },
    { name: "Le Bal des Oiseaux Fantômes", start: "10:15", end: "10:48" },
    { name: "L'Épée du Roi Arthur", start: "14:00", end: "14:22" },
  ];
}

function model(JP, extra) {
  return JP.buildModel(Object.assign({
    dateStr: "2026-08-15", items: items(), gates: 30, moment: "Jour", printedOn: new Date(2026, 11, 19),
  }, extra || {}));
}

test("buildModel sorts fixed shows and computes doors, gaps and stats", () => {
  const JP = loadModule("journee-print.js");
  const m = model(JP);
  assert.deepStrictEqual(m.fixed.map((f) => f.start), ["09:30", "10:15", "12:15", "14:00"]);
  assert.strictEqual(m.fixed[0].doors, "09:00");
  assert.deepStrictEqual(m.fixed[0].next, { minutes: 17, free: -13, doors: "09:45", overlap: false, tight: true });
  // Temps libre : de la fin (10:48) aux portes du suivant (11:45).
  assert.deepStrictEqual(m.fixed[1].next, { minutes: 87, free: 57, doors: "11:45", overlap: false, tight: false });
  assert.strictEqual(m.fixed[3].next, null);
  assert.strictEqual(m.stats.count, 5);
  assert.strictEqual(m.stats.tight, 1);
  assert.strictEqual(m.stats.totalMin, 28 + 33 + 26 + 22);
  assert.strictEqual(m.stats.first, "09:00");
  assert.strictEqual(m.stats.last, "14:22");
  assert.deepStrictEqual(m.continuous, ["La Renaissance du Château"]);
  assert.deepStrictEqual(m.longestGap, { start: "10:48", end: "11:45", minutes: 57 });
  assert.match(JP.renderText(m, { trajets: true }), /57 min libres/);
  assert.strictEqual(m.freeFrom, "14:22");
});

test("buildModel flags overlaps separately from tight transitions", () => {
  const JP = loadModule("journee-print.js");
  const m = JP.buildModel({ dateStr: "2026-08-15", gates: 30, items: [
    { name: "A", start: "10:00", end: "10:40" },
    { name: "B", start: "10:30", end: "11:00" },
  ] });
  assert.strictEqual(m.stats.overlaps, 1);
  assert.strictEqual(m.stats.tight, 0);
  assert.strictEqual(m.fixed[0].next.overlap, true);
});

test("renderHtml with no option prints neither transitions, checkboxes, evening nor notes", () => {
  const JP = loadModule("journee-print.js");
  const m = model(JP, { evening: [{ start: "18:30", name: "Les Vikings", durationMinutes: 26, alreadyPlannedAt: "12:15" }] });
  ["route", "frise", "poche"].forEach((format) => {
    const html = JP.renderHtml(m, format, {});
    assert.match(html, new RegExp("pj--" + format));
    assert.match(html, /Le Mime et l&#39;Étoile|Le Mime et l'Étoile/);
    assert.doesNotMatch(html, /pj-check/, format);
    assert.doesNotMatch(html, /serré/, format);
    assert.doesNotMatch(html, /Notes/, format);
    assert.doesNotMatch(html, /18h30/, format);
    assert.doesNotMatch(html, /pj--eco/, format);
  });
});

test("renderHtml honours each option", () => {
  const JP = loadModule("journee-print.js");
  const m = model(JP, { evening: [{ start: "18:30", name: "Les Automates", durationMinutes: 7, alreadyPlannedAt: null }] });
  const html = JP.renderHtml(m, "route", { trajets: true, cases: true, soiree: true, notes: true, eco: true });
  assert.match(html, /17 min — serré/);
  assert.match(html, /pj-check/);
  assert.match(html, /18h30/);
  assert.match(html, /Les Automates/);
  assert.match(html, /Notes/);
  assert.match(html, /pj--eco/);
});

test("pocket format prints two copies unless the back side has content", () => {
  const JP = loadModule("journee-print.js");
  const m = model(JP);
  const twice = JP.renderHtml(m, "poche", {});
  assert.strictEqual(twice.split("pj-pocket-card").length - 1, 2);
  assert.match(twice, /découpez ici/);
  const withNotes = JP.renderHtml(m, "poche", { notes: true });
  assert.strictEqual(withNotes.split("pj-pocket-card").length - 1, 1);
  assert.match(withNotes, /pliez ici/);
});

test("renderHtml escapes show names", () => {
  const JP = loadModule("journee-print.js");
  const m = JP.buildModel({ dateStr: "2026-08-15", gates: 30, items: [{ name: "<b>x</b>", start: "10:00", end: "10:30" }] });
  assert.doesNotMatch(JP.renderHtml(m, "frise", {}), /<b>x<\/b>/);
});

test("renderText lists shows with doors and end, options add transitions, checkboxes and evening", () => {
  const JP = loadModule("journee-print.js");
  const m = model(JP, { evening: [{ start: "18:30", name: "Les Automates", durationMinutes: 7, alreadyPlannedAt: null }] });
  const plain = JP.renderText(m, {});
  assert.match(plain, /^Ma journée au Puy du Fou — Samedi 15 août 2026/);
  assert.match(plain, /09h30 {2}Le Mime et l'Étoile \(portes 09h00, fin 09h58\)/);
  assert.match(plain, /Accès continu : La Renaissance du Château/);
  assert.doesNotMatch(plain, /☐|serré|Les Automates/);
  const full = JP.renderText(m, { trajets: true, cases: true, soiree: true });
  assert.match(full, /☐ 09h30/);
  assert.match(full, /→ 17 min — serré/);
  assert.match(full, /18h30 {2}Les Automates \(nouveau\)/);
});

test("qr option adds a QR code to each format and the link to the text", () => {
  const JP = loadModule("journee-print.js");
  const qrPath = require.resolve("../../site/js/qrcode.js");
  delete require.cache[qrPath];
  require(qrPath);
  const url = "https://example.org/journee.html?date=2026-08-15&f=J&p=les-vikings.1215.1241";
  const m = model(JP, { shareUrl: url });
  ["route", "frise", "poche"].forEach((format) => {
    assert.match(JP.renderHtml(m, format, { qr: true }), /pj-qr[\s\S]*<svg/, format);
    assert.doesNotMatch(JP.renderHtml(m, format, {}), /pj-qr/, format);
  });
  assert.match(JP.renderText(m, { qr: true }), /Ouvrir cette journée : https:\/\/example.org/);
});

test("pageCss switches to landscape for the timeline", () => {
  const JP = loadModule("journee-print.js");
  assert.match(JP.pageCss("frise"), /landscape/);
  assert.match(JP.pageCss("route"), /portrait/);
});
