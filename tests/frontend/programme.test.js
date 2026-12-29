const test = require("node:test");
const assert = require("node:assert");
const { loadModule } = require("./helpers");

function rep(start, end, opts) {
  return Object.assign({ start: start, end: end, is_continuous: false }, opts || {});
}

function slot(name, start, end, opts) {
  return { spectacle: { name: name, slug: name, category: "spectacle" }, rep: rep(start, end, opts) };
}

test("durationMinutes computes the gap between start and end", () => {
  const programme = loadModule("programme.js");
  assert.strictEqual(programme.durationMinutes("10:00", "10:30"), 30);
});

test("durationMinutes handles a representation crossing midnight", () => {
  const programme = loadModule("programme.js");
  assert.strictEqual(programme.durationMinutes("23:45", "00:15"), 30);
});

test("durationMinutes returns null when start or end is missing", () => {
  const programme = loadModule("programme.js");
  assert.strictEqual(programme.durationMinutes(null, "10:30"), null);
  assert.strictEqual(programme.durationMinutes("10:00", null), null);
});

test("sortKeyMinutes sorts a missing time to the very end", () => {
  const programme = loadModule("programme.js");
  assert.ok(programme.sortKeyMinutes(null) > programme.sortKeyMinutes("23:59"));
});

test("categorizeSlots splits past vs upcoming around the given clock", () => {
  const programme = loadModule("programme.js");
  const slots = [slot("A", "10:00", "10:30"), slot("B", "14:00", "14:30"), slot("C", "16:00", "16:30")];
  const result = programme.categorizeSlots(slots, 14 * 60 + 15); // 14h15
  assert.deepStrictEqual(result.past.map((s) => s.spectacle.name), ["A", "B"]);
  assert.deepStrictEqual(result.upcoming.map((s) => s.spectacle.name), ["C"]);
});

test("categorizeSlots treats a slot starting exactly now as upcoming, not past", () => {
  const programme = loadModule("programme.js");
  const slots = [slot("A", "14:00", "14:30")];
  const result = programme.categorizeSlots(slots, 14 * 60);
  assert.strictEqual(result.past.length, 0);
  assert.strictEqual(result.upcoming.length, 1);
});

test("categorizeSlots puts everything in 'upcoming' when nowMinutes is null (not really today)", () => {
  const programme = loadModule("programme.js");
  const slots = [slot("A", "10:00", "10:30"), slot("B", "14:00", "14:30")];
  const result = programme.categorizeSlots(slots, null);
  assert.strictEqual(result.past.length, 0);
  assert.strictEqual(result.upcoming.length, 2);
});

test("buildSlots sorts continuous shows first, then by start time", () => {
  const programme = loadModule("programme.js");
  const today = {
    spectacles: [
      { name: "B", slug: "b", category: "spectacle", representations: [rep("11:00", "11:30")] },
      { name: "A", slug: "a", category: "spectacle_immersif", representations: [rep("09:00", "18:00", { is_continuous: true })] },
      { name: "C", slug: "c", category: "spectacle", representations: [rep("10:00", "10:30")] },
    ],
  };
  const slots = programme.buildSlots(today);
  assert.deepStrictEqual(slots.map((s) => s.spectacle.name), ["A", "C", "B"]);
});

test("groupConsecutiveByStart shows the time only on the first row of a group", () => {
  const programme = loadModule("programme.js");
  const flags = programme.groupConsecutiveByStart(["14:30", "14:30", "14:30", "15:00", "15:00"]);
  assert.deepStrictEqual(flags, [true, false, false, true, false]);
});

test("groupConsecutiveByStart treats an empty list as an empty result", () => {
  const programme = loadModule("programme.js");
  assert.deepStrictEqual(programme.groupConsecutiveByStart([]), []);
});

test("mergeContinuousByShow merges several ranges of the same show into one row", () => {
  const programme = loadModule("programme.js");
  const slots = [
    slot("La Renaissance du Château", "09:30", "11:00", { is_continuous: true }),
    slot("Le Mystère de la Pérouse", "10:00", "19:00", { is_continuous: true }),
    slot("La Renaissance du Château", "14:00", "16:00", { is_continuous: true }),
  ];
  const groups = programme.mergeContinuousByShow(slots);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].spectacle.name, "La Renaissance du Château");
  assert.deepStrictEqual(groups[0].ranges, [
    { start: "09:30", end: "11:00" },
    { start: "14:00", end: "16:00" },
  ]);
  assert.strictEqual(groups[1].ranges.length, 1);
});

/* gridBlockState: plan membership and overlap are two separate facts. */
function planItem(name, start, end, opts) {
  return Object.assign({ slug: name, name: name, start: start, end: end, is_continuous: false }, opts || {});
}

test("gridBlockState: planned showing without overlap is myday", () => {
  const p = loadModule("programme.js");
  assert.strictEqual(p.gridBlockState(slot("a", "10:00", "10:30"), [planItem("a", "10:00", "10:30")], true, 500), "myday");
});

test("gridBlockState: two planned showings overlapping each other are both conflicts", () => {
  const p = loadModule("programme.js");
  const plan = [planItem("a", "10:00", "10:30"), planItem("b", "10:15", "10:45")];
  assert.strictEqual(p.gridBlockState(slot("a", "10:00", "10:30"), plan, true, 500), "conflict");
  assert.strictEqual(p.gridBlockState(slot("b", "10:15", "10:45"), plan, true, 500), "conflict");
});

test("gridBlockState: unplanned showing overlapping the plan is incompatible, or past once finished", () => {
  const p = loadModule("programme.js");
  const plan = [planItem("a", "10:00", "10:30")];
  assert.strictEqual(p.gridBlockState(slot("b", "10:15", "10:45"), plan, true, 500), "incompatible");
  assert.strictEqual(p.gridBlockState(slot("b", "10:15", "10:45"), plan, true, 645), "past");
  assert.strictEqual(p.gridBlockState(slot("b", "10:15", "10:45"), plan, false, null), "incompatible");
});

test("gridBlockState: anything else is neutral, including back-to-back showings", () => {
  const p = loadModule("programme.js");
  assert.strictEqual(p.gridBlockState(slot("b", "10:30", "11:00"), [planItem("a", "10:00", "10:30")], true, 500), "neutral");
});

test("gridBlockState: continuous access never creates a conflict", () => {
  const p = loadModule("programme.js");
  const plan = [planItem("a", "10:00", "10:30"), planItem("c", "09:00", "18:00", { is_continuous: true })];
  assert.strictEqual(p.gridBlockState(slot("a", "10:00", "10:30"), plan, true, 500), "myday");
  assert.strictEqual(p.gridBlockState(slot("c", "09:00", "18:00", { is_continuous: true }), plan, true, 500), "myday");
  assert.strictEqual(p.gridBlockState(slot("d", "09:00", "18:00", { is_continuous: true }), plan, true, 500), "neutral");
});

test("gridBlockClass keeps finished planned showings recognisable as planned", () => {
  const p = loadModule("programme.js");
  assert.strictEqual(p.gridBlockClass("myday", "cat", true), "hgrid-block hgrid-block--myday is-past");
  assert.strictEqual(p.gridBlockClass("incompatible", "cat", false), "hgrid-block cat hgrid-block--incompatible");
});
