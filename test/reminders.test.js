import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, reminderTimes, reminderPlan, alertsFor } from "../src/lib.js";

const TODAY = "2026-11-24"; // a Tuesday

test("reminder times take in open tasks with a time and the evening check", () => {
  const tasks = [
    { id: "a", time: "09:00", due: TODAY, repeat: "daily" },
    { id: "b", time: "10:00", due: TODAY, done: TODAY },
    { id: "c", time: "11:00" },
  ];
  assert.deepEqual(reminderTimes([], { tasks, nudge: "21:00" }), [540, 1260]);
  // A task that does not repeat reminds on the weekday it is due: Tuesday is bit 2, Sunday being bit 0.
  assert.deepEqual(reminderTimes([], { tasks: [{ id: "d", time: "09:00", due: TODAY }] }), [[540, 1 << 2]]);
});

const daily = { id: "h", name: "Habit", type: "check", start: "2026-01-01" };

test("reminder times are minutes of the local day on local weekdays, whatever the device's offset", (t) => {
  const zone = process.env.TZ;
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  const at = (time, more = {}) => ({ ...daily, time, ...more });
  // Habit weekdays count from Monday; the bits sent count from Sunday.
  const habits = [at("07:30"), at("07:30", { days: [0] }), at("02:00", { days: [0, 6] }), at("09:00", { days: [0], every: 2 }), at("")];
  const results = ["Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "UTC"].map((name) => {
    process.env.TZ = name;
    // The offset really did change, so equal results cannot come from the zone being ignored.
    return [new Date(2026, 10, 24, 12).getTimezoneOffset(), reminderTimes(habits)];
  });
  assert.equal(new Set(results.map(([offset]) => offset)).size, 4);
  for (const [, times] of results) assert.deepEqual(times, [[120, 0b11], 450, 540]);
});

test("a time that is not a real HH:MM is left out", () => {
  const times = ["7:30", "0730", "24:00", "12:60", 730, null, "23:59"].map((time) => ({ ...daily, time }));
  assert.deepEqual(reminderTimes(times, { nudge: "25:00" }), [1439]);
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

const kinds = (list) => list.map((x) => [x.kind, (x.habit ?? x.task).id]);

test("the bell holds streaks back until the evening, and counts only those with one to lose", () => {
  const streakOf = (h) => ({ read: 3, run: 12, gym: 5 })[h.id] ?? 0;
  const data = sample();
  data.tasks = [];
  data.habits.push({ id: "new", name: "New", type: "check", start: TODAY });
  assert.deepEqual(alertsFor(data, TODAY, "18:59", { streakOf }), []);
  // "read" is done, "gym" is off on Tuesdays and "new" has no streak yet.
  assert.deepEqual(alertsFor(data, TODAY, "19:00", { streakOf }), [{ kind: "streak", habit: data.habits[1], streak: { count: 12, unit: "day" } }]);
  assert.deepEqual(alertsFor(data, TODAY, "20:59", { nudge: "21:00", streakOf }), []);
  assert.equal(alertsFor(data, TODAY, "21:00", { nudge: "21:00", streakOf }).length, 1);
  data.log[TODAY] = {};
  assert.deepEqual(kinds(alertsFor(data, TODAY, "22:00", { streakOf })), [["streak", "run"], ["streak", "read"]]);
});

test("the bell shows overdue tasks, oldest first, at any hour", () => {
  const data = sample();
  data.tasks.push({ id: "older", title: "Older", due: "2026-11-01" }, { id: "done", title: "Done", due: "2026-11-01", done: TODAY }, { id: "today", title: "Today", due: TODAY });
  assert.deepEqual(kinds(alertsFor(data, TODAY, "08:00")), [["overdue", "older"], ["overdue", "late"]]);
});

test("a limit passed is in the bell the day it is logged over it, not for the rest of the week", () => {
  const data = emptyData();
  data.habits.push({ id: "tv", name: "TV", type: "avoid", start: "2026-01-01", limit: 2, per: "week" }, { id: "sugar", name: "Sugar", type: "avoid", start: "2026-01-01" });
  data.log["2026-11-23"] = { tv: 2 };
  data.log[TODAY] = { sugar: 1 };
  assert.deepEqual(alertsFor(data, TODAY, "08:00"), []);
  data.log[TODAY].tv = 1;
  assert.deepEqual(kinds(alertsFor(data, TODAY, "08:00")), [["limit", "tv"]]);
  assert.deepEqual(alertsFor(data, "2026-11-25", "08:00"), []);
});
