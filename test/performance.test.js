import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, normalize, applyOp, timesOn, isTracked, sessionsOn, sessionItems, measureOf, periodsOf, validRatio } from "../src/lib.js";
import { records, newRecords } from "../src/insights.js";
import { measureDefs, sessionsIn, measureStats, improvement, habitFacts, measure } from "../src/metrics.js";

const run = {
  id: "run", name: "Run", type: "weekly", target: 3, start: "2026-08-03", track: "time", minimum: 0, combine: "add",
  measures: [{ id: "km", name: "Distance", unit: "km", better: "higher" }],
  ratio: { of: "km", per: "main", better: "higher" },
};

function runs(list) {
  const data = emptyData();
  data.habits.push(run);
  for (const [date, min, km] of list) {
    data.sessions[date] = { run: [km == null ? min : { v: min, m: { km } }] };
    data.log[date] = { run: 1 };
  }
  return data;
}

test("sessions keep other measures beside their time, which count as before and survive a reload", () => {
  const data = runs([["2026-08-03", 5, 1], ["2026-08-05", 6, null]]);
  assert.deepEqual(sessionsOn(data, "run", "2026-08-03"), [5]);
  assert.equal(timesOn(data, run, "2026-08-03"), 1);
  assert.equal(measure(data, [habitFacts(data, run, "2026-08-09")], { from: "2026-08-03", cut: "2026-08-09" }).rows[0].measured, 11);
  const saved = { v: 5, m: { km: 1, bad: "x", neg: -1 }, at: "07:30" };
  const loaded = normalize({ habits: [run], sessions: { "2026-08-03": { run: [saved, { v: 0, m: { km: 1 } }, { v: 4 }, 3] } } });
  assert.deepEqual(loaded.sessions["2026-08-03"].run, [saved, { v: 4, m: {} }, 3]);
  const [kept] = sessionItems(loaded, "run", "2026-08-03");
  assert.deepEqual(["km", "bad", "neg", "constructor"].map((id) => measureOf(kept, id)), [1, undefined, undefined, undefined]);
});

test("performance follows each measure per session apart from how often, with a ratio of totals", () => {
  const data = runs([["2026-08-03", 5, 1], ["2026-08-05", 5, 1], ["2026-11-02", 20, 6], ["2026-11-04", 20, null]]);
  const early = measureStats(run, sessionsIn(data, run, "2026-08-01", "2026-08-31"));
  const late = measureStats(run, sessionsIn(data, run, "2026-11-01", "2026-11-30"));
  assert.deepEqual([early.main.average, early.km.average, early.ratio.average], [5, 1, 0.2]);
  assert.deepEqual([late.main.average, late.km.count, late.km.average, late.ratio.average], [20, 1, 6, 0.3]);
  assert.equal(late.ratio.best.date, "2026-11-02");
  assert.equal(improvement(measureDefs(run).find((d) => d.id === "ratio"), 0.3, 0.2).toFixed(2), "0.50");
  assert.equal(improvement({ better: "lower" }, 4, 5), 0.2);
  assert.deepEqual(measureDefs({ ...run, ratio: { of: "gone", per: "main" } }).map((d) => d.id), ["main", "km"]);
});

test("a session that beats a measure's best is a record, and a pace is better lower", () => {
  const data = runs([["2026-08-03", 10, 1], ["2026-08-05", 10, 1.2], ["2026-08-07", 10, 1.1]]);
  const before = records(data, run, "2026-08-10", "2026-08-10");
  data.sessions["2026-08-10"] = { run: [{ v: 10, m: { km: 2 } }] };
  data.log["2026-08-10"] = { run: 1 };
  assert.deepEqual(newRecords(before, records(data, run, "2026-08-10", "2026-08-10")).filter((x) => x.kind === "measure").map((x) => [x.id, x.value]), [["km", 2], ["ratio", 0.2]]);
  const pace = { ...run, ratio: { of: "main", per: "km", better: "lower" } };
  assert.equal(measureStats(pace, sessionsIn(data, pace, "2026-08-01", "2026-08-31")).ratio.best.value, 5);
});

test("daily habits can record sessions too, and are done by the first one that counts", () => {
  const read = { id: "r", name: "Read", type: "check", start: "2026-11-01", track: "time", minimum: 20, combine: "add" };
  assert.ok(isTracked(read) && !isTracked({ ...read, type: "amount" }));
  let data = emptyData();
  data.habits.push(read);
  data = applyOp(data, { t: "session", date: "2026-11-02", id: "r", v: [10, { v: 15, m: { pages: 12 } }] });
  assert.equal(timesOn(data, read, "2026-11-02"), 1);
  assert.equal(periodsOf(data, read, "2026-11-02", "2026-11-02")[0].met, true);
  assert.equal(timesOn(data, { ...read, combine: "separate" }, "2026-11-02"), 0);
});

test("measures, the worked-out figure and groups are repaired when loaded, and sessions count only while tracked", () => {
  const [h] = normalize({ habits: [{ id: "a", name: "A", start: "2026-08-01", measures: [{ id: "km", name: 1 }, { id: "main" }, { name: "x" }], ratio: { of: "km", per: "km" }, groups: ["G"] }] }).habits;
  assert.deepEqual(h.measures, [{ id: "km", name: "", unit: "", better: "higher" }]);
  assert.deepEqual([h.ratio, h.groups], [undefined, ["G"]]);
  assert.equal(validRatio({ ...run, measures: [] }), undefined);
  const data = runs([["2026-08-03", 5, 1]]);
  const off = { ...run, track: "" };
  assert.deepEqual(sessionsIn(data, off, "2026-08-01", "2026-08-31"), []);
});
