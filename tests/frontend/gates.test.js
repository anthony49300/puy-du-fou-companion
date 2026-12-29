const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");
const DAY = require("./fixtures/day-2026-12-29.json");
const BEFORE = require("./fixtures/auto-plan-2026-12-29.json");

function show(slug, start, end) {
  return { uid: slug + start, slug: slug, name: slug, category: "spectacle", start: start, end: end, is_continuous: false };
}
const SHORT = { short: 10 };

test("gateFor: visitor value, then show value, then general value", () => {
  const dp = loadModule("day-plan.js");
  const settings = dp.gateSettings({ gate: 30, gateBySlug: { short: 0, big: 45 } }, { short: 10, other: 15 });
  assert.strictEqual(dp.gateFor({ slug: "short" }, settings), 0);
  assert.strictEqual(dp.gateFor({ slug: "big" }, settings), 45);
  assert.strictEqual(dp.gateFor({ slug: "other" }, settings), 15);
  assert.strictEqual(dp.gateFor({ slug: "unknown" }, settings), 30);
  assert.strictEqual(dp.gateFor({ name: "Ajout manuel" }, settings), 30);
  assert.strictEqual(dp.gateFor({ slug: "short" }, 25), 25);
});

test("gateSettings accepts old and damaged saved data", () => {
  const dp = loadModule("day-plan.js");
  assert.strictEqual(dp.gateFor({ slug: "a" }, dp.gateSettings(null)), 30);
  assert.strictEqual(dp.gateFor({ slug: "a" }, dp.gateSettings({ gate: 45 }, undefined)), 45);
  assert.strictEqual(dp.gateFor({ slug: "a" }, dp.gateSettings({ gate: 0 })), 0);
  assert.strictEqual(dp.gateFor({ slug: "a" }, dp.gateSettings({ gate: 20, gateBySlug: { a: "x" } }, { a: -5 })), 20);
});

test("the margin between two shows uses the gate of the following one, in both orders", () => {
  const dp = loadModule("day-plan.js");
  const settings = dp.gateSettings({ gate: 30 }, SHORT);
  const toShort = [show("big", "10:00", "10:30"), show("short", "10:45", "11:00")];
  const toBig = [show("short", "10:00", "10:15"), show("big", "10:30", "11:00")];
  assert.deepStrictEqual(dp.detecterConflits(toShort, settings), []);
  assert.strictEqual(dp.detecterConflits(toBig, settings).length, 1);
  assert.strictEqual(dp.seancesCompatibles(toShort[1], toShort[0], settings), true);
  assert.strictEqual(dp.seancesCompatibles(toBig[0], toBig[1], settings), false);
});

test("findFittingShowings: candidate's gate before, next show's gate after", () => {
  const dp = loadModule("day-plan.js");
  const settings = dp.gateSettings({ gate: 30 }, SHORT);
  const plan = [show("a", "10:00", "10:30"), show("b", "11:30", "12:00")];
  const day = [show("short", "10:40", "11:00"), show("short", "10:45", "11:05"), show("big", "10:45", "10:55")];
  assert.deepStrictEqual(dp.findFittingShowings(plan, day, { gates: settings })[1].candidates.map((c) => c.start), ["10:40"]);
  const beforeShort = [show("a", "10:00", "10:30"), show("short", "11:30", "11:45")];
  const fits = dp.findFittingShowings(beforeShort, [show("big", "11:00", "11:20"), show("big", "11:05", "11:25")], { gates: settings });
  assert.deepStrictEqual(fits[1].candidates.map((c) => c.start), ["11:00"]);
});

test("buildIcs: each alarm rings at that show's gate time", () => {
  const dp = loadModule("day-plan.js");
  const ics = dp.buildIcs("2026-12-29", [show("short", "10:00", "10:15"), show("big", "11:00", "11:30")],
    dp.gateSettings({ gate: 30 }, SHORT), new Date(0), () => "u");
  assert.deepStrictEqual(ics.match(/TRIGGER:.*/g).map((s) => s.trim()), ["TRIGGER:-PT10M", "TRIGGER:-PT30M"]);
  assert.match(ics, /portes : 0?9h50/);
});

test("gateSummary names the exceptions only when there are some", () => {
  const dp = loadModule("day-plan.js");
  const items = [show("short", "10:00", "10:15"), show("big", "11:00", "11:30")];
  assert.strictEqual(dp.gateSummary(items, dp.gateSettings({ gate: 30 }, {})), "30 min avant");
  assert.strictEqual(dp.gateSummary(items, dp.gateSettings({ gate: 30 }, SHORT)), "30 min avant, sauf spectacles courts");
  assert.strictEqual(dp.gateSummary(items, dp.gateSettings({ gate: 30, gateBySlug: { big: 45 } }, SHORT)), "30 min avant, sauf réglages par spectacle");
});

test("identical values: the 2026-12-29 proposals are exactly those from before", () => {
  const dp = loadModule("day-plan.js");
  const slots = dp.realDayToSlots(DAY);
  const slugs = {};
  Object.keys(BEFORE).forEach((key) => {
    const [gate, variant] = key.split("/");
    slots.forEach((s) => { slugs[s.slug] = +gate; });
    const options = dp.VARIANTES.find((v) => v.key === variant).options;
    [+gate, dp.gateSettings({ gate: +gate }, slugs)].forEach((gates) => {
      const plan = dp.buildAutoPlan(slots, gates, [], options).filter((s) => !s.is_continuous);
      assert.deepStrictEqual(plan.map((s) => s.start + " " + s.slug), BEFORE[key]);
    });
  });
});

function value(dp, plan) { return plan.reduce((sum, s) => sum + dp.dureeTotaleMinutes([s]) + 15, 0); }

test("mixed gate times: the free proposal is still the best possible one", () => {
  const dp = loadModule("day-plan.js");
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let round = 0; round < 200; round++) {
    const slots = [], shows = {};
    for (let i = 0; i < 9; i++) {
      const slug = "s" + rnd(6), start = 600 + rnd(40) * 5;
      shows[slug] = rnd(5) * 10;
      slots.push(show(slug, dp.minutesToHHMM(start), dp.minutesToHHMM(start + 10 + rnd(8) * 5)));
    }
    const settings = dp.gateSettings({ gate: 30 }, shows);
    let best = 0;
    for (let mask = 0; mask < 1 << slots.length; mask++) {
      const picked = slots.filter((_, i) => mask & (1 << i));
      if (new Set(picked.map((s) => s.slug)).size !== picked.length) continue;
      if (picked.every((a, i) => picked.slice(i + 1).every((b) => dp.seancesCompatibles(a, b, settings)))) best = Math.max(best, value(dp, picked));
    }
    const plan = dp.buildAutoPlan(slots, settings, []);
    assert.deepStrictEqual(dp.detecterConflits(dp.itemsFixesTries(plan), settings), []);
    assert.strictEqual(value(dp, plan), best);
  }
});

test("a showing ending after midnight closes the day", () => {
  const dp = loadModule("day-plan.js");
  const plan = dp.buildAutoPlan([show("a", "22:00", "22:30"), show("late", "23:30", "00:10")], 30, []);
  assert.deepStrictEqual(plan.map((s) => s.slug), ["a", "late"]);
});

test("printed doors and free time follow each show", () => {
  const JP = loadModule("journee-print.js");
  const settings = global.window.PDF.dayPlan.gateSettings({ gate: 30 }, SHORT);
  const m = JP.buildModel({ dateStr: "2026-12-29", gates: settings, items: [show("big", "10:00", "10:30"), show("short", "10:50", "11:00")] });
  assert.deepStrictEqual(m.fixed.map((it) => it.doors), ["09:30", "10:40"]);
  assert.strictEqual(m.fixed[0].next.free, 10);
  assert.match(JP.renderText(m), /portes 30 min avant, sauf spectacles courts/);
});

test("the settings list shows the effective value and flags the visitor's own", () => {
  const journee = loadModule("journee.js");
  const settings = global.window.PDF.dayPlan.gateSettings({ gate: 30, gateBySlug: { big: 45 } }, SHORT);
  const html = journee.gateListHtml([{ slug: "big", name: "<Big>" }, { slug: "short", name: "Short" }], settings);
  assert.match(html, /&lt;Big&gt; <span class="text-muted" data-gate-own>.*value="45"/);
  assert.match(html, /Short <span class="text-muted" data-gate-own hidden>.*value="10"/);
});
