import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, normalize, replay, queue, asPatch, compact, completeTask, isIsoDate, changesRules, convertUnitOps, streak, periodsOf, periodTarget, goalProgress, isDatedGoal, countSessions, hasData } from "../src/lib.js";

const habit = { id: "h", name: "Read", type: "check", target: 1, unit: "", start: "2026-01-01" };
const dataWith = (habits, extra = {}) => ({ ...emptyData(), habits: [].concat(habits), ...extra });

test("a date has to exist, not only look like one", () => {
  assert.equal(isIsoDate("2026-02-28"), true);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("2026-02-31"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("2026-00-00"), false);
});

test("entries that are not counts, days that are not dates and habits that are gone leave the log", () => {
  const out = normalize(dataWith(habit, {
    log: { "2026-01-05": { h: "2" }, "2026-01-06": { h: 1, gone: 1 }, "2026-01-07": { h: -5 }, zzz: { h: 1 }, "2026-02-31": { h: 1 } },
    skips: { "2026-01-08": { gone: 1 } },
    notes: { "2026-01-08": { h: "tired", gone: "x" } },
  }));
  assert.deepEqual(out.log, { "2026-01-06": { h: 1 } });
  assert.deepEqual(out.skips, {});
  assert.deepEqual(out.notes, { "2026-01-08": { h: "tired" } });
  assert.equal(hasData(normalize({ ...emptyData(), log: { "2026-01-06": { gone: 1 } } })), false);
});

test("a habit's numbers and time are dropped when they are not usable", () => {
  const [out] = normalize(dataWith({ ...habit, target: -1, minimum: "x", every: 1.5, time: "9:00", days: [1, 9] })).habits;
  assert.deepEqual([out.target, out.minimum, out.every, out.time, out.days], [undefined, undefined, undefined, undefined, undefined]);
  assert.equal(normalize(dataWith({ ...habit, time: "09:00", days: [0, 2] })).habits[0].time, "09:00");
});

test("a task with a broken anchor is repaired, and finishing it does not throw", () => {
  const [task] = normalize({ ...emptyData(), tasks: [{ id: "t", title: "x", repeat: "weekly", due: "2026-01-01", anchor: "garbage", fromAnchor: 5, done: 7 }] }).tasks;
  assert.deepEqual([task.anchor, task.fromAnchor, isIsoDate(task.done)], [undefined, undefined, true]);
  assert.doesNotThrow(() => completeTask({ ...task, done: "" }, "2026-01-03", () => "n"));
});

test("a repeat this version does not know finishes the task without opening another", () => {
  const ops = completeTask({ id: "t", title: "x", repeat: "yearly", due: "2026-01-01" }, "2026-01-03", () => "n");
  assert.equal(ops.length, 1);
});

test("edits to different fields of one habit or task on two devices both stay", () => {
  const base = dataWith(habit, { tasks: [{ id: "t", title: "Buy milk", done: "" }] });
  const a = [asPatch(base, { t: "habit", habit: { ...habit, name: "Read more" } }), asPatch(base, { t: "task", task: { ...base.tasks[0], done: "2026-01-05" } })];
  const b = [asPatch(base, { t: "habit", habit: { ...habit, target: 5 } }), asPatch(base, { t: "task", task: { ...base.tasks[0], title: "Buy oat milk" } })];
  const out = replay(replay(base, a), b);
  assert.deepEqual([out.habits[0].name, out.habits[0].target], ["Read more", 5]);
  assert.deepEqual([out.tasks[0].title, out.tasks[0].done], ["Buy oat milk", "2026-01-05"]);
});

test("an edit to a habit deleted on another device does not bring it back", () => {
  const base = dataWith(habit, { log: { "2026-01-05": { h: 1 } } });
  const stale = asPatch(base, { t: "habit", habit: { ...habit, name: "Read more" } });
  const out = replay(base, [{ t: "delHabit", id: "h" }, stale]);
  assert.deepEqual(out.habits, []);
});

test("a patch clears a field, and folds into the edit before it", () => {
  const base = dataWith({ ...habit, archivedAt: "2026-01-02" });
  const clear = asPatch(base, { t: "habit", habit: { ...habit } });
  assert.deepEqual(clear.patch, { archivedAt: null });
  assert.equal("archivedAt" in replay(base, [clear]).habits[0], false);
  const made = { t: "habit", habit: { id: "n", name: "", type: "check" } };
  const typed = queue(queue([made], { t: "habit", id: "n", patch: { name: "R" } }), { t: "habit", id: "n", patch: { name: "Run" } });
  assert.deepEqual(typed, [{ t: "habit", habit: { id: "n", name: "Run", type: "check" } }]);
  const two = queue([{ t: "habit", id: "h", patch: { name: "A" } }], { t: "habit", id: "h", patch: { target: 2 } });
  assert.deepEqual(two, [{ t: "habit", id: "h", patch: { name: "A", target: 2 } }]);
});

test("an edit for a day that is not a date is ignored", () => {
  const out = replay(dataWith(habit), [{ t: "log", date: "__proto__", id: "polluted", v: 1 }, { t: "day", date: "nope", patch: { mood: 3 } }]);
  assert.equal({}.polluted, undefined);
  assert.deepEqual([out.log, out.days], [{}, {}]);
});

test("the same weekdays in another order are not a change of rules", () => {
  assert.equal(changesRules({ ...habit, days: [0, 2] }, { days: [2, 0] }), false);
  assert.equal(changesRules({ ...habit, days: [0, 2] }, { days: [0, 3] }), true);
});

test("a converted unit judges the days it had as before", () => {
  const tv = { id: "tv", name: "TV", type: "avoid", limit: 70, per: "week", unit: "min", start: "2026-01-05" };
  const data = dataWith(tv);
  for (let d = 5; d <= 11; d++) data.log[`2026-01-${String(d).padStart(2, "0")}`] = { tv: 10 };
  const before = streak(data, tv, "2026-01-11");
  const out = replay(data, convertUnitOps(data, tv, "h", 1 / 60));
  assert.deepEqual(streak(out, out.habits[0], "2026-01-11"), before);
  assert.equal(countSessions({ minimum: 0.25, combine: "add" }, [5 / 60, 5 / 60, 5 / 60]), 1);
});

test("an amount too small for six decimals survives a conversion", () => {
  const dose = { id: "d", name: "Dose", type: "amount", target: 0.4, unit: "mg", start: "2026-01-01" };
  const data = dataWith(dose, { log: { "2026-01-02": { d: 0.4 } } });
  const out = replay(data, convertUnitOps(data, dose, "kg", 1e-6));
  assert.equal(out.log["2026-01-02"].d, 4e-7);
  assert.equal(out.habits[0].target, 4e-7);
});

test("a first week the habit began partway through asks for its share of the target", () => {
  const weekly = { id: "w", name: "Gym", type: "weekly", target: 5, start: "2026-11-21" };
  const data = dataWith(weekly, { log: { "2026-11-21": { w: 1 }, "2026-11-22": { w: 1 } } });
  assert.equal(periodTarget(data, weekly, "2026-11-21"), 2);
  const [week] = periodsOf(data, weekly, "2026-11-16", "2026-11-22");
  assert.deepEqual([week.met, week.target], [true, 2]);
  assert.equal(periodTarget(data, weekly, "2026-11-25"), 5);
});

test("rules that begin after the range add no period to it", () => {
  const changed = { id: "c", name: "Gym", type: "weekly", target: 1, start: "2026-01-01", past: [{ until: "2026-01-13", type: "check", target: 1 }] };
  const periods = periodsOf(dataWith(changed), changed, "2026-01-12", "2026-01-13");
  assert.deepEqual(periods.map((p) => p.unit), ["day", "day"]);
});

test("a goal with no usable target is not a dated goal, and its progress has no NaN", () => {
  const goal = { id: "g", habitId: "h", start: "2026-01-01", deadline: "2026-01-31" };
  assert.equal(isDatedGoal(goal), false);
  assert.equal(isDatedGoal({ ...goal, target: 10 }), true);
  const p = goalProgress(dataWith(habit), { ...goal, target: 0 }, habit, "2026-01-10");
  assert.equal(Object.values(p).some((v) => Number.isNaN(v)), false);
  assert.notEqual(p.status, "done");
});

test("a repeating task finished on two devices on different days keeps one open", () => {
  const series = { title: "Water", repeat: "daily", series: "t" };
  const out = normalize({ ...emptyData(), tasks: [
    { ...series, id: "t", due: "2026-01-05", done: "2026-01-06" },
    { ...series, id: "t-2026-01-06", due: "2026-01-06", done: "" },
    { ...series, id: "t-2026-01-07", due: "2026-01-07", done: "" },
  ] });
  assert.deepEqual(out.tasks.map((x) => x.id), ["t", "t-2026-01-07"]);
});

test("finishing a task again leaves a next one that was already finished", () => {
  const task = { id: "t", title: "Water", repeat: "daily", due: "2026-01-05", done: "" };
  const done = { ...task, id: "t-2026-01-06", due: "2026-01-06", series: "t", done: "2026-01-06" };
  const ops = completeTask(task, "2026-01-05", () => "n", [task, done]);
  assert.deepEqual(ops.map((op) => op.task.id), ["t"]);
});

test("a long list of edits loses the day entries a later one overwrites", () => {
  const ops = [
    { t: "log", date: "2026-01-05", id: "h", v: 1 },
    { t: "habit", id: "h", patch: { name: "A" } },
    { t: "log", date: "2026-01-05", id: "h", v: 2 },
    { t: "log", date: "2026-01-06", id: "h", v: 1 },
  ];
  assert.deepEqual(compact(ops), ops.slice(1));
});

test("edits to different fields of one goal on two devices both stay", () => {
  const goal = { id: "g", habitId: "h", target: 10, start: "2026-01-01", deadline: "2026-01-31" };
  const base = dataWith(habit, { goals: [goal] });
  const a = asPatch(base, { t: "goal", goal: { ...goal, target: 20 } });
  const b = asPatch(base, { t: "goal", goal: { ...goal, deadline: "2026-02-28" } });
  const out = replay(base, [a, b]);
  assert.deepEqual([out.goals[0].target, out.goals[0].deadline], [20, "2026-02-28"]);
  assert.deepEqual(replay(base, [{ t: "delGoal", id: "g" }, a]).goals, []);
});
