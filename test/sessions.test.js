import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, applyOp, replay, normalize, merge, streak, rate, periodCount, periodTarget, periodsOf, timesOn, level, withRules, habitAt, goalProgress, hasData, countSessions, recountOps } from "../src/lib.js";
import { tagEffects, tagCounts } from "../src/insights.js";
import { habitFacts, measure, dailyScores, amountTotals, metricsCsv } from "../src/metrics.js";

const TODAY = "2026-11-24"; // a Tuesday
const WEEK = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];
const weekly = { id: "w", name: "Exercise", type: "weekly", target: 3, start: "2026-11-02", track: "time", minimum: 0, combine: "add" };

// As the app saves them: the sessions, and the log holding how many of them count.
function withSessions(habit, sessions) {
  const data = emptyData();
  data.habits.push(habit);
  for (const [date, list] of Object.entries(sessions)) {
    data.sessions[date] = { [habit.id]: list };
    const count = countSessions(habit, list);
    if (count) data.log[date] = { [habit.id]: count };
  }
  return data;
}

const weekOf = (data, habit, start) => periodsOf(data, habit, start, WEEK[6]).find((p) => p.start === start);

test("a tracked weekly habit counts any session above zero, and its time is kept", () => {
  const data = withSessions(weekly, { [WEEK[0]]: [30], [WEEK[2]]: [45], [WEEK[4]]: [90] });
  assert.equal(weekOf(data, weekly, WEEK[0]).met, true);
  assert.equal(periodCount(data, weekly, WEEK[3]), 3);
  const fact = habitFacts(data, weekly, TODAY);
  const row = measure(data, [fact], { from: WEEK[0], cut: WEEK[6] }).rows[0];
  assert.deepEqual([row.sessions, row.measured, row.perSession], [3, 165, 55]);
});

test("a minimum per session decides which sessions count, adding a day's up or counting each", () => {
  const strict = { ...weekly, minimum: 30 };
  const sessions = { [WEEK[0]]: [20, 20], [WEEK[2]]: [30, 60], [WEEK[4]]: [10] };
  const added = withSessions(strict, sessions);
  assert.deepEqual(WEEK.slice(0, 5).map((d) => timesOn(added, strict, d)), [1, 0, 1, 0, 0]);
  assert.equal(weekOf(added, strict, WEEK[0]).met, false);
  const separate = { ...strict, combine: "separate" };
  const apart = withSessions(separate, sessions);
  assert.deepEqual(WEEK.slice(0, 5).map((d) => timesOn(apart, separate, d)), [0, 0, 2, 0, 0]);
  assert.equal(level(apart, separate, WEEK[4], TODAY), 2);
  assert.equal(level(apart, separate, WEEK[2], TODAY), 4);
});

test("days logged before tracking began keep their count, and goals count sessions", () => {
  const plain = { ...weekly, track: "" };
  const data = withSessions(plain, {});
  data.log[WEEK[0]] = { w: 2 };
  const tracked = withRules(plain, { track: "time", minimum: 30 }, WEEK[1], "today");
  data.sessions[WEEK[2]] = { w: [40] };
  data.log[WEEK[2]] = { w: 1 };
  assert.equal(habitAt(tracked, WEEK[0]).track, "");
  assert.equal(weekOf(data, tracked, WEEK[0]).met, true);
  const goal = { id: "g", habitId: "w", target: 10, start: WEEK[0], deadline: "2026-12-31" };
  assert.equal(goalProgress(data, goal, tracked, TODAY).done, 3);
});

test("a break shrinks a weekly target by the days it takes, rounding up, and a whole-week break leaves it out", () => {
  const habit = { ...weekly, track: "" };
  const data = withSessions(habit, {});
  data.log[WEEK[0]] = { w: 1 };
  data.log[WEEK[1]] = { w: 1 };
  data.breaks.push({ id: "b", from: WEEK[3], to: WEEK[6] });
  assert.equal(periodTarget(data, habit, WEEK[0]), 2);
  const week = weekOf(data, habit, WEEK[0]);
  assert.deepEqual([week.met, week.off, week.target], [true, false, 2]);
  data.breaks[0] = { id: "b", from: WEEK[0], to: WEEK[6] };
  data.log = {};
  const off = weekOf(data, habit, WEEK[0]);
  assert.deepEqual([off.met, off.off], [false, true]);
  assert.equal(periodTarget(data, habit, WEEK[0]), 3);
  for (const d of WEEK.slice(0, 3)) data.log[d] = { w: 1 };
  const bonus = weekOf(data, habit, WEEK[0]);
  assert.deepEqual([bonus.met, bonus.off], [true, false]);
});

test("this week's count follows the rules the week is judged by", () => {
  const habit = { ...weekly, target: 2 };
  const data = withSessions(habit, { [WEEK[0]]: [20], [WEEK[1]]: [20] });
  const raised = withRules(habit, { minimum: 30 }, WEEK[2], "today");
  for (const op of recountOps(data, habit, raised)) applyOp(data, op);
  assert.equal(periodCount(data, raised, WEEK[2]), 0);
  assert.equal(weekOf(data, raised, WEEK[0]).met, false);
});

test("one day of break in a week no longer throws away a week that was otherwise missed or met", () => {
  const habit = { ...weekly, track: "", start: "2026-11-09" };
  const data = withSessions(habit, {});
  for (const d of [WEEK[0], WEEK[1], WEEK[2]]) data.log[d] = { w: 1 };
  data.breaks.push({ id: "b", from: WEEK[6], to: WEEK[6] });
  assert.equal(periodTarget(data, habit, WEEK[0]), 3);
  assert.equal(weekOf(data, habit, WEEK[0]).met, true);
  assert.equal(rate(data, habit, WEEK[6], 7), 1);
  assert.equal(streak(data, habit, WEEK[6]).current, 1);
});

test("session lists sync, merge, import and erase like other day entries, and malformed ones are dropped", () => {
  let data = applyOp(emptyData(), { t: "session", date: WEEK[0], id: "w", v: [30, 15] });
  assert.deepEqual(data.sessions, { [WEEK[0]]: { w: [30, 15] } });
  data = applyOp(data, { t: "session", date: WEEK[0], id: "w", v: [] });
  assert.deepEqual(data.sessions, {});
  const device = { ...emptyData(), sessions: { [WEEK[1]]: { w: [20] } } };
  assert.deepEqual(merge(emptyData(), device).sessions, device.sessions);
  assert.ok(hasData(device));
  assert.deepEqual(replay(device, [{ t: "erase" }]).sessions, {});
  const habits = ["w", "v", "u"].map((id) => ({ id, name: id, start: WEEK[0] }));
  const loaded = normalize({ habits, sessions: { [WEEK[0]]: { w: [30, "x", null], v: [10], u: ["y"], gone: [5] }, bad: [1] } });
  assert.deepEqual(loaded.sessions, { [WEEK[0]]: { w: [30], v: [10] } });
});

test("tags are a list of their own; deleting one takes it off every day, and bad day tags are dropped", () => {
  const data = applyOp(emptyData(), { t: "tag", tag: { id: "sick", name: "Sick" } });
  applyOp(data, { t: "day", date: WEEK[0], patch: { tags: ["sick"], mood: 2 } });
  applyOp(data, { t: "day", date: WEEK[1], patch: { tags: ["sick"] } });
  assert.deepEqual([...tagCounts(data, WEEK[0], WEEK[6])], [["sick", 2]]);
  applyOp(data, { t: "delTag", id: "sick" });
  assert.deepEqual(data.tags, []);
  assert.deepEqual(data.days, { [WEEK[0]]: { mood: 2 } });
  assert.deepEqual(normalize({ days: { [WEEK[0]]: { tags: [1], note: "x" } }, tags: [{ id: "t" }] }), {
    ...normalize({}),
    days: { [WEEK[0]]: { note: "x" } },
    tags: [{ id: "t", name: "" }],
  });
});

test("a tag's days are set against the rest: what got done, the habit that fell most, and mood", () => {
  const data = emptyData();
  const run = { id: "r", name: "Run", type: "check", start: "2026-10-26" };
  const read = { id: "k", name: "Read", type: "check", start: "2026-10-26" };
  data.habits.push(run, read);
  data.tags.push({ id: "sick", name: "Sick" });
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10);
    const sick = i % 6 === 0;
    data.log[d] = sick ? { k: 1 } : { r: 1, k: 1 };
    data.days[d] = sick ? { tags: ["sick"], mood: 2 } : { mood: 4 };
  }
  const gym = { id: "g", name: "Gym", type: "weekly", target: 3, start: "2026-10-26" };
  data.habits.push(gym);
  const [effect] = tagEffects(data, [run, read, gym], TODAY);
  assert.equal(effect.tag.id, "sick");
  assert.equal(effect.on, 0.5);
  assert.equal(effect.worst.habit.id, "r");
  assert.deepEqual([effect.moodOn, effect.moodOff], [2, 4]);
});

test("daily scores add up every habit due on each day", () => {
  const data = emptyData();
  const a = { id: "a", name: "A", type: "check", start: WEEK[0] };
  const b = { id: "b", name: "B", type: "check", start: WEEK[1] };
  data.habits.push(a, b);
  data.log[WEEK[1]] = { a: 1, b: 1 };
  data.log[WEEK[2]] = { b: 1 };
  const facts = [a, b].map((h) => habitFacts(data, h, TODAY));
  const { due, done } = dailyScores(facts, WEEK[0], WEEK[2]);
  assert.deepEqual([[...due], [...done]], [[1, 2, 2], [0, 2, 1]]);
  const week = { ...weekly, track: "", start: WEEK[0] };
  const only = withSessions(week, {});
  for (const d of WEEK.slice(0, 3)) only.log[d] = { w: 1 };
  const scores = dailyScores([habitFacts(only, week, TODAY)], WEEK[0], WEEK[6]);
  assert.deepEqual([[...scores.due], [...scores.done]], [[0, 0, 1, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 0]]);
});

test("tracked totals and sessions reach the year's totals and the metrics file", () => {
  const data = withSessions(weekly, { [WEEK[0]]: [30], [WEEK[2]]: [60] });
  const m = measure(data, [habitFacts(data, weekly, TODAY)], { from: WEEK[0], cut: WEEK[6] });
  assert.deepEqual(amountTotals(m).map((x) => x.total), [90]);
  const csv = metricsCsv([m], (h) => h.name).split("\r\n");
  const head = csv[0].split(",");
  const row = csv[2].split(",");
  assert.equal(row[head.indexOf("sessions")], "2");
  assert.equal(row[head.indexOf("per_session")], "45");
});

test("a habit's first week wholly on break is left out, and a monthly target shrinks with a break", () => {
  const fresh = { ...weekly, track: "", start: "2026-11-21" };
  const data = withSessions(fresh, {});
  data.breaks.push({ id: "b", from: "2026-11-21", to: "2026-11-22" });
  assert.equal(weekOf(data, fresh, WEEK[0]).off, true);
  const monthly = { id: "m", name: "Call", type: "monthly", target: 4, start: "2026-10-01" };
  const month = withSessions(monthly, {});
  month.breaks.push({ id: "b", from: "2026-11-16", to: "2026-11-30" });
  assert.equal(periodTarget(month, monthly, "2026-11-10"), 2);
});

test("times an older version added by hand on a day with sessions still count, through edits and rule changes", () => {
  const data = withSessions(weekly, { [WEEK[0]]: [40] });
  data.log[WEEK[0]] = { w: 2 };
  assert.equal(timesOn(data, weekly, WEEK[0]), 2);
  const strict = withRules(weekly, { minimum: 60 }, WEEK[0], "all");
  assert.deepEqual(recountOps(data, weekly, strict), [{ t: "log", date: WEEK[0], id: "w", v: 1 }]);
});

test("rules saved before tracking existed stay untracked when tracking is turned on later", () => {
  const old = { ...weekly, track: "time", minimum: 30, past: [{ until: WEEK[0], type: "weekly", target: 2 }] };
  assert.deepEqual([habitAt(old, WEEK[0]).track, habitAt(old, WEEK[0]).minimum, habitAt(old, WEEK[1]).track], ["", 0, "time"]);
});

test("the metrics file adds its newer columns at the end", () => {
  const data = withSessions(weekly, { [WEEK[0]]: [30] });
  const head = metricsCsv([measure(data, [habitFacts(data, weekly, TODAY)], { from: WEEK[0], cut: WEEK[6] })], (h) => h.name).split("\r\n")[0].split(",");
  assert.deepEqual(head.slice(-3), ["sessions", "per_session", "clean_unit"]);
  assert.equal(head.indexOf("perfect_days"), 15);
});

test("sessions logged on one device while another raises the minimum do not pass for times added by hand", () => {
  const habit = { ...weekly, track: "time", combine: "separate", minimum: 0 };
  const data = withSessions(habit, { [WEEK[0]]: [20, 40] });
  data.log[WEEK[0]] = { [habit.id]: 2 };
  assert.equal(timesOn(data, { ...habit, minimum: 30 }, WEEK[0]), 1);
});
