const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

const planLink = require(path.join(__dirname, "..", "..", "site", "js", "plan-link.js"));
const qr = require(path.join(__dirname, "..", "..", "site", "js", "qrcode.js"));

const catalogue = {
  "les-vikings": { name: "Les Vikings", category: "spectacle" },
  "la-renaissance-du-chateau": { name: "La Renaissance du Château", category: "immersif" },
};

test("planLink round-trips official, continuous and manual items", () => {
  const plan = { moment: "Après-midi", items: [
    { slug: "les-vikings", name: "Les Vikings", start: "12:15", end: "12:41", is_continuous: false },
    { slug: "la-renaissance-du-chateau", name: "La Renaissance du Château", is_continuous: true },
    { slug: null, name: "Cinéscénie. Le show! 100% ~nuit", start: "22:00", end: "23:40", is_continuous: false },
    { slug: null, name: "Sans heure", is_continuous: false },
  ] };
  const query = planLink.encode("2026-08-15", plan);
  const out = planLink.decode("?" + query, catalogue);
  assert.strictEqual(out.dateStr, "2026-08-15");
  assert.strictEqual(out.moment, "Après-midi");
  assert.deepStrictEqual(out.items, [
    { slug: "les-vikings", name: "Les Vikings", category: "spectacle", start: "12:15", end: "12:41", is_continuous: false },
    { slug: "la-renaissance-du-chateau", name: "La Renaissance du Château", category: "immersif", start: null, end: null, is_continuous: true },
    { slug: null, name: "Cinéscénie. Le show! 100% ~nuit", category: "autre", start: "22:00", end: "23:40", is_continuous: false },
  ]);
});

test("planLink.decode ignores addresses without a plan and malformed tokens", () => {
  assert.strictEqual(planLink.decode("?date=2026-08-15", catalogue), null);
  assert.strictEqual(planLink.decode("?p=les-vikings.1215", catalogue), null);
  const out = planLink.decode("?date=2026-08-15&p=BAD%20SLUG.1200!les-vikings.99xx!inconnu.1000.1030", catalogue);
  assert.deepStrictEqual(out.items.map((i) => i.name), ["inconnu"]);
});

test("qr.encode picks a version that fits and produces a square matrix", () => {
  const small = qr.encode("A");
  assert.strictEqual(small.version, 1);
  assert.strictEqual(small.size, 21);
  const big = qr.encode("x".repeat(300));
  assert.strictEqual(big.size, big.version * 4 + 17);
  assert.ok(big.modules.every((row) => row.length === big.size));
  // Motif de repérage en haut à gauche : bord sombre, anneau clair, centre sombre.
  assert.strictEqual(big.modules[0][0], true);
  assert.strictEqual(big.modules[1][1], false);
  assert.strictEqual(big.modules[3][3], true);
});

test("qr.toSvg returns a standalone svg", () => {
  const svg = qr.toSvg("https://example.org", { label: "Lien" });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /aria-label="Lien"/);
});
