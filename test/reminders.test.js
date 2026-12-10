import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, reminderTimes, reminderPlan } from "../src/lib.js";

const TODAY = "2026-11-24"; // a Tuesday
const NOON = new Date(2026, 10, 24, 12);
const offset = NOON.getTimezoneOffset();
const utcMinute = (time) => (((+time.slice(0, 2) * 60 + +time.slice(3, 5) + offset) % 1440) + 1440) % 1440;

test("reminder times take in open tasks with a time and the evening check", () => {
  const tasks = [
    { id: "a", time: "09:00", due: TODAY, repeat: "daily" },
    { id: "b", time: "10:00", due: TODAY, done: TODAY },
    { id: "c", time: "11:00" },
  ];
  const minutes = reminderTimes([], NOON, { tasks, nudge: "21:00" }).map((x) => (Array.isArray(x) ? x[0] : x));
  assert.deepEqual(minutes.sort((a, b) => a - b), [utcMinute("09:00"), utcMinute("21:00")].sort((a, b) => a - b));
});

function sample() {
  const data = emptyData();
  data.habits.push(
    { id: "read", name: "Read", type: "check", start: "2026-01-01", time: "08:00" },
    { id: "run", name: "Run", type: "check", start: "2026-01-01", time: "08:00" },
    { id: "gym", name: "Gym", type: "check", start: "2026-01-01", days: [0], time: "07:00" },
    { id: "old", name: "Old", type: "check", start: "2026-01-01", time: "08:00", archived: true },
  );
  data.log[TODAY] = { read: 1 };
  data.skips["2026-11-25"] = { run: 1 };
  data.tasks.push({ id: "bill", title: "Pay bill", due: "2026-11-25", time: "12:00" }, { id: "late", title: "Late", due: "2026-11-20" });
  return data;
}

test("the plan leaves out what is done, skipped, off or archived", () => {
  const { until, items } = reminderPlan(sample(), TODAY, { days: 2 });
  assert.equal(until, "2026-11-25");
  const brief = items.map((x) => [x.date, x.time, x.kind, (x.habits ?? x.tasks).map((y) => y.id)]);
  assert.deepEqual(brief, [
    [TODAY, "08:00", "habit", ["run"]],
    ["2026-11-25", "08:00", "habit", ["read"]],
    ["2026-11-25", "12:00", "task", ["bill"]],
  ]);
});

test("the evening check lists what is still open, with the streaks at risk today only", () => {
  const { items } = reminderPlan(sample(), TODAY, { days: 2, nudge: "21:00", streakOf: (h) => (h.id === "run" ? 5 : 0) });
  const [today, tomorrow] = items.filter((x) => x.kind === "nudge");
  assert.deepEqual(today.habits.map((h) => h.id), ["run"]);
  assert.deepEqual(today.atRisk.map((x) => [x.habit.id, x.streak]), [["run", 5]]);
  assert.deepEqual(today.tasks.map((x) => x.id), ["late"]);
  assert.deepEqual(tomorrow.habits.map((h) => h.id), ["read"]);
  assert.deepEqual(tomorrow.tasks.map((x) => x.id), ["bill"]);
  assert.deepEqual(tomorrow.atRisk, []);
});

test("a weekly habit is reminded until its target is met, and nudged on the week's last day", () => {
  const data = emptyData();
  data.habits.push({ id: "w", name: "Swim", type: "weekly", target: 2, start: "2026-01-01", time: "18:00" });
  data.log["2026-11-23"] = { w: 1 };
  const open = reminderPlan(data, TODAY, { days: 6, nudge: "21:00" }).items;
  assert.equal(open.filter((x) => x.kind === "habit").length, 6);
  assert.deepEqual(open.filter((x) => x.kind === "nudge").map((x) => x.date), ["2026-11-29"]);
  data.log[TODAY] = { w: 1 };
  assert.deepEqual(reminderPlan(data, TODAY, { days: 6, nudge: "21:00" }).items.map((x) => x.date), []);
});
