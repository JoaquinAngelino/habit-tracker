import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyData, replay, unitFactor, convertUnitOps, sortTasks, parseLabels, normalize } from "../src/lib.js";

test("units of one family convert, in either language, and others do not", () => {
  assert.equal(unitFactor("hours", "minutes"), 60);
  assert.equal(unitFactor("Horas", " min. "), 60);
  assert.equal(unitFactor("km", "m"), 1000);
  assert.equal(unitFactor("pages", "minutes"), null);
  assert.equal(unitFactor("km", "kg"), null);
  assert.equal(unitFactor("hours", "hrs"), null);
});

test("converting an amount habit rewrites its entries, target, earlier rules and goal", () => {
  const data = emptyData();
  const habit = { id: "h", name: "Read", type: "amount", target: 2, unit: "hours", start: "2026-01-01", past: [{ until: "2026-01-31", type: "amount", target: 1 }] };
  data.habits.push(habit);
  data.log = { "2026-01-10": { h: 1.5 }, "2026-02-10": { h: 2, other: 3 } };
  data.goals.push({ id: "g", habitId: "h", target: 100, start: "2026-01-01", deadline: "2026-12-31" });
  const out = replay(data, convertUnitOps(data, habit, "minutes", 60));
  assert.equal(out.habits[0].unit, "minutes");
  assert.equal(out.habits[0].target, 120);
  assert.equal(out.habits[0].past[0].target, 60);
  assert.deepEqual(out.log, { "2026-01-10": { h: 90 }, "2026-02-10": { h: 120, other: 3 } });
  assert.equal(out.goals[0].target, 6000);
});

test("an avoid habit's limit converts, and days from before it had one keep their counts", () => {
  const data = emptyData();
  const habit = { id: "h", name: "TV", type: "avoid", limit: 1, per: "day", unit: "hours", start: "2026-01-01", past: [{ until: "2026-01-31", type: "avoid", limit: 0 }] };
  data.habits.push(habit);
  data.log = { "2026-01-10": { h: 2 }, "2026-02-10": { h: 0.5 } };
  const out = replay(data, convertUnitOps(data, habit, "minutes", 60));
  assert.equal(out.habits[0].limit, 60);
  assert.equal(out.habits[0].past[0].limit, 0);
  assert.deepEqual(out.log, { "2026-01-10": { h: 2 }, "2026-02-10": { h: 30 } });
});

test("a tracked habit converts its sessions and minimum, not how many times it counted", () => {
  const data = emptyData();
  const habit = { id: "h", name: "Run", type: "weekly", target: 3, track: "amount", minimum: 2, unit: "km", start: "2026-01-01" };
  data.habits.push(habit);
  data.log = { "2026-02-10": { h: 2 } };
  data.sessions = { "2026-02-10": { h: [5, { v: 3, m: { pace: 6 } }] } };
  const out = replay(data, convertUnitOps(data, habit, "m", 1000));
  assert.equal(out.habits[0].minimum, 2000);
  assert.equal(out.habits[0].target, 3);
  assert.deepEqual(out.log, { "2026-02-10": { h: 2 } });
  assert.deepEqual(out.sessions, { "2026-02-10": { h: [5000, { v: 3000, m: { pace: 6 } }] } });
});

test("open tasks sort by priority before date, and labels are trimmed without repeats", () => {
  const tasks = [
    { id: "a", due: "2026-03-01" },
    { id: "b", due: "2026-03-05", priority: "high" },
    { id: "c", priority: "low", due: "2026-02-01" },
    { id: "d" },
  ];
  assert.deepEqual(sortTasks(tasks).open.map((x) => x.id), ["b", "a", "d", "c"]);
  assert.deepEqual(parseLabels(" home, work ,home,, "), ["home", "work"]);
  const [task] = normalize({ ...emptyData(), tasks: [{ id: "t", title: "x", labels: "home", time: 9, priority: "high" }] }).tasks;
  assert.deepEqual([task.labels, task.time, task.priority], [undefined, undefined, "high"]);
});
