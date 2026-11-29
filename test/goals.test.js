import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, addDays, weekStart, normalize, goalProgress, groupsOf, isPeriodGoal, isDatedGoal } from "../src/lib.js";
import { records, newRecords, tagEffects, weekSummary, eventsIn } from "../src/insights.js";
import { habitFacts, periodGoal, forecast, monthlyRates, rangeFor } from "../src/metrics.js";

const TODAY = "2026-11-24"; // a Tuesday
const read = { id: "r", name: "Read", type: "check", start: "2026-08-01" };

function logged(habit, dates) {
  const data = emptyData();
  data.habits.push(habit);
  for (const d of dates) data.log[d] = { ...data.log[d], [habit.id]: 1 };
  return data;
}

const days = (from, to, keep = () => true) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (keep(d)) out.push(d);
  return out;
};

test("a rate goal judges the running month by where it is heading, and counts the whole months it was met", () => {
  // October every day; November only every other day.
  const data = logged(read, [...days("2026-08-01", "2026-10-31"), ...days("2026-11-01", TODAY, (d) => +d.slice(8) % 2)]);
  const facts = [habitFacts(data, read, TODAY)];
  const goal = { id: "g", kind: "rate", habitId: "r", unit: "month", target: 0.8 };
  const g = periodGoal(data, facts, goal, TODAY);
  assert.equal(g.status, "behind");
  assert.ok(g.rate > 0.45 && g.rate < 0.6);
  assert.deepEqual([g.met, g.of], [3, 3]);
  const beat = periodGoal(data, facts, { ...goal, kind: "beat" }, TODAY);
  assert.deepEqual([beat.bar, beat.status], [1, "behind"]);
  assert.ok(isPeriodGoal(goal) && !isDatedGoal(goal));
  assert.ok(!isPeriodGoal({ ...goal, target: 80 }));
});

test("a forecast carries the last two weeks' pace to the end of the period", () => {
  const data = logged(read, [...days("2026-11-01", "2026-11-10"), ...days("2026-11-17", TODAY)]);
  const f = forecast(data, [habitFacts(data, read, TODAY)], rangeFor("month", TODAY), TODAY);
  assert.ok(f.pace > 0.5 && f.pace < f.now + 0.2);
  assert.ok(f.rate > f.pace && f.rate < f.now, "the month ends between where it is and the recent pace");
  assert.equal(forecast(data, [habitFacts(data, read, TODAY)], rangeFor("month", TODAY, { back: 1 }), TODAY), null);
});

test("monthly rates give each month and this one against the last at the same day", () => {
  const data = logged(read, [...days("2026-10-01", "2026-10-24", (d) => +d.slice(8) % 2), ...days("2026-11-01", TODAY)]);
  const m = monthlyRates(data, [habitFacts(data, read, TODAY)], TODAY, 3);
  assert.deepEqual(m.months.map((x) => x.month), ["2026-09", "2026-10", "2026-11"]);
  assert.equal(m.now, 1);
  assert.equal(m.before, 0.5);
});

test("a count goal says when its target falls at the pace so far", () => {
  const data = logged(read, days("2026-11-15", TODAY));
  const p = goalProgress(data, { id: "g", habitId: "r", target: 20, start: "2026-11-15", deadline: "2026-12-31" }, read, TODAY);
  assert.equal(p.eta, addDays(TODAY, 10));
  assert.equal(goalProgress(emptyData(), { id: "g", habitId: "r", target: 5, start: TODAY, deadline: "2026-12-31" }, read, TODAY).eta, null);
});

test("a streak record is announced once, when the old best is passed, and not again each day after", () => {
  const before = days("2026-11-01", "2026-11-05");
  const run = days("2026-11-10", "2026-11-14");
  const data = logged(read, [...before, ...run]);
  const step = (date) => {
    const week = "2026-11-09";
    const was = records(data, read, date, week);
    data.log[date] = { r: 1 };
    return newRecords(was, records(data, read, date, week)).map((x) => x.kind);
  };
  assert.deepEqual(step("2026-11-15"), ["streak"]);
  assert.deepEqual(step("2026-11-16"), []);
});

test("round numbers of check-ins, the best week and the longest session are records", () => {
  const data = logged(read, days("2026-10-01", "2026-10-09"));
  const was = records(data, read, TODAY, weekStart("2026-10-10"));
  data.log["2026-10-10"] = { r: 1 };
  assert.ok(newRecords(was, records(data, read, TODAY, weekStart("2026-10-10"))).some((x) => x.kind === "milestone" && x.value === 10));
  const gym = { id: "w", name: "Gym", type: "weekly", target: 3, start: "2026-10-01", track: "time" };
  const g = emptyData();
  g.habits.push(gym);
  for (const [d, v] of [["2026-10-06", 30], ["2026-10-13", 30], ["2026-10-20", 30], ["2026-10-27", 30]]) {
    g.sessions[d] = { w: [v] };
    g.log[d] = { w: 1 };
  }
  const w = weekStart("2026-11-03");
  const prev = records(g, gym, TODAY, w);
  g.sessions["2026-11-03"] = { w: [45] };
  g.log["2026-11-03"] = { w: 1 };
  assert.deepEqual(newRecords(prev, records(g, gym, TODAY, w)).map((x) => [x.kind, x.value]), [["week", 45], ["session", 45]]);
});


test("a habit counts in its group and in every other it was added to; a day's event is kept as text", () => {
  assert.deepEqual(groupsOf({ group: "Health ", groups: ["Mind", "Health", "Mind", " "] }), ["Health", "Mind"]);
  assert.deepEqual(groupsOf({ groups: ["Mind"] }), ["Mind"]);
  const data = normalize({ habits: [{ id: "a", groups: [1] }], days: { [TODAY]: { event: 5, note: "x" }, "2026-11-23": { event: "New job" } } });
  assert.equal(data.habits[0].groups, undefined);
  assert.deepEqual(data.days, { [TODAY]: { note: "x" }, "2026-11-23": { event: "New job" } });
});

test("patterns can be read over a past range rather than the last 90 days", () => {
  const run = { id: "a", name: "Run", type: "check", start: "2026-01-01" };
  const data = logged(run, []);
  data.tags.push({ id: "sick", name: "Sick" });
  for (const d of days("2026-03-01", "2026-03-31")) {
    const sick = +d.slice(8) % 5 === 0;
    if (!sick) data.log[d] = { a: 1 };
    if (sick) data.days[d] = { tags: ["sick"] };
  }
  assert.deepEqual(tagEffects(data, [run], TODAY), []);
  const [effect] = tagEffects(data, [run], TODAY, { days: 31, to: "2026-03-31" });
  assert.deepEqual([effect.on, effect.off], [0, 1]);
});

test("a rate goal heading past its target is on track; matching a perfect period beats it; nothing before is no bar", () => {
  const data = logged(read, days("2026-08-01", TODAY));
  const facts = [habitFacts(data, read, TODAY)];
  assert.equal(periodGoal(data, facts, { id: "g", kind: "rate", habitId: "r", unit: "month", target: 0.8 }, TODAY).status, "ahead");
  const beat = periodGoal(data, facts, { id: "g", kind: "beat", habitId: "r", unit: "month" }, TODAY);
  assert.deepEqual([beat.status, beat.met, beat.of], ["ahead", 2, 2]);
  const fresh = { ...read, start: "2026-11-02" };
  const first = logged(fresh, days("2026-11-02", TODAY));
  assert.equal(periodGoal(first, [habitFacts(first, fresh, TODAY)], { id: "g", kind: "beat", habitId: "r", unit: "month" }, TODAY).status, "noBar");
});

test("a forecast needs days still to come, and a goal too far off at this pace has no date", () => {
  const data = logged(read, days("2026-11-01", "2026-11-30"));
  assert.equal(forecast(data, [habitFacts(data, read, "2026-11-30")], rangeFor("month", "2026-11-30"), "2026-11-30"), null);
  const slow = logged(read, ["2026-11-01"]);
  assert.equal(goalProgress(slow, { id: "g", habitId: "r", target: 1e6, start: "2026-11-01", deadline: "2027-12-31" }, read, TODAY).eta, null);
});

test("last week's summary sets it against the week before, with its best habit, top tag and events", () => {
  const gym = { id: "g", name: "Gym", type: "check", start: "2026-11-01" };
  const data = logged(read, days("2026-11-09", "2026-11-22"));
  data.habits.push(gym);
  for (const d of ["2026-11-16", "2026-11-17"]) data.log[d] = { ...data.log[d], g: 1 };
  data.tags.push({ id: "t", name: "Tired" });
  data.days["2026-11-18"] = { tags: ["t"], event: " New job " };
  data.days["2026-11-1x"] = { event: "bad key" };
  const s = weekSummary(data, [read, gym].map((h) => habitFacts(data, h, TODAY)), TODAY);
  assert.deepEqual([s.range.from, s.best.habit.id, s.worst.habit.id, s.topTag, s.events], ["2026-11-16", "r", "g", { id: "t", count: 1 }, ["New job"]]);
  assert.deepEqual(eventsIn(data, "2026-11-01", TODAY), [{ date: "2026-11-18", text: "New job" }]);
});
