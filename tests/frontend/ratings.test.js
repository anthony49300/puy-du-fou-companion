const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

test("set keeps the visit comment apart and removes an empty rating", () => {
  const r = loadModule("ratings.js");
  const carnet = { visites: [{ date: "2026-08-01", com: "Pluie", seen: { a: 1 } }] };
  r.set(carnet, "a", { note: 5 }, "2026-12-29");
  r.set(carnet, "a", { com: "Côté gauche" }, "2026-12-30");
  assert.deepStrictEqual(carnet.avis, { a: { note: 5, com: "Côté gauche", maj: "2026-12-30" } });
  assert.strictEqual(carnet.visites[0].com, "Pluie");
  r.set(carnet, "a", { note: null }, "2026-12-30");
  assert.deepStrictEqual(carnet.avis.a, { com: "Côté gauche", maj: "2026-12-30" });
  r.set(carnet, "a", { com: "  " }, "2026-12-30");
  assert.deepStrictEqual(carnet.avis, {});
  assert.strictEqual(r.get(carnet, "constructor"), null);
});

test("clean ignores invalid ratings and shortens long comments", () => {
  const r = loadModule("ratings.js");
  assert.deepStrictEqual(r.clean({
    a: { note: 6 }, b: { note: "5" }, c: { note: 3.5, com: "ok" }, d: null, e: { note: 0 }, f: { note: 4, maj: "hier" }, g: { com: 12 },
    h: { com: "x".repeat(600) },
  }), { c: { com: "ok" }, f: { note: 4 }, h: { com: "x".repeat(500) } });
  [null, undefined, "x", [], 3].forEach((bad) => assert.deepStrictEqual(r.clean(bad), {}));
});

test("the control is a labelled radio group and escapes every text", () => {
  const r = loadModule("ratings.js");
  const html = r.controlHtml("manuel:<b>", "<b>Ciné</b>", { note: 4, com: "</textarea><script>x</script>" }, true);
  assert.strictEqual((html.match(/type="radio"/g) || []).length, 5);
  assert.match(html, /value="4" checked aria-label="4 sur 5"/);
  assert.ok(!html.includes("<script>") && !html.includes("<b>"));
  assert.match(html, /<legend class="sr-only">Ma note pour &lt;b&gt;/);
});

test("import: v1, v2, no version and v3 all open; invalid ratings are dropped", () => {
  const carnet = loadModule("carnet.js");
  const visites = [{ date: "2026-08-01", moment: "Jour", com: "<img src=x onerror=alert(1)>", seen: { a: 2 } }];
  [{ visites }, { version: 1, visites, plans: {} }, { version: 2, visites, gate: 45, favoris: ["a"] }].forEach((file) => {
    const state = carnet.importedState(file);
    assert.deepStrictEqual(state.visites, visites);
    assert.deepStrictEqual(state.avis, {});
    assert.strictEqual(state.gate, file.gate || 30);
    assert.ok(state.pass && state.plans && !("version" in state));
  });
  const v3 = carnet.importedState({ version: 3, visites, avis: { a: { note: 5 }, b: { note: 9 } } });
  assert.deepStrictEqual(v3.avis, { a: { note: 5 } });
});

test("ratings weigh on the automatic plan; none leaves it untouched", () => {
  const dp = loadModule("day-plan.js");
  const before = dp.poidsPreferences(["a"], ["a", "b"]);
  assert.deepStrictEqual(dp.poidsPreferences(["a"], ["a", "b"], {}), before);
  assert.deepStrictEqual(dp.poidsPreferences(["a"], ["a", "b"], { a: 3, z: 3 }), before);
  assert.deepStrictEqual(dp.poidsPreferences([], [], { a: 5, b: 4, c: 3, d: 2, e: 1 }), { a: 1.3, b: 1.15, d: 0.7, e: 0.4 });
  assert.strictEqual(dp.poidsPreferences(["a"], ["a"], { a: 5 }).a, 0.4 * 1.6 * 1.3);
});

test("a rating decides between two showings at the same time", () => {
  const dp = loadModule("day-plan.js");
  const slot = (slug) => ({ slug, name: slug, start: "10:00", end: "10:30", is_continuous: false });
  const plan = (notes) => dp.buildAutoPlan([slot("a"), slot("b")], 30, [], { poids: dp.poidsPreferences([], [], notes) })[0].slug;
  assert.strictEqual(plan({ a: 1 }), "b");
  assert.strictEqual(plan({ b: 2, a: 5 }), "a");
});

test("sorting by my rating puts unrated shows last, by name", () => {
  const spectacles = loadModule("spectacles.js");
  const list = [{ slug: "c", name: "C" }, { slug: "b", name: "B" }, { slug: "a", name: "A" }, { slug: "d", name: "D" }];
  assert.deepStrictEqual(spectacles.sortByMyRating(list, { d: 3, c: 5 }).map((s) => s.slug), ["c", "d", "a", "b"]);
});
