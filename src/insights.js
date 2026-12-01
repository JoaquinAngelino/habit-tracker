import { measureDefs, sessionsIn, measureStats, measure, rangeFor } from "./metrics.js";
import { addDays, later, weekday, weekStart, isOff, periodsOf, countsTowardRate, streak, streakRecord, recentLevels, isIsoDate, MIN_DATE, entry, mean, timesOn, habitAt, isAmount, isDone, isTracked, sessionsOn, overOn } from "./lib.js";

export const SHARED_WEEKS = 12;

const perDay = (habit) => habit.type !== "weekly" && habit.type !== "monthly";
// For an avoid habit "done" means a clean day, which would read backwards next to its name.
const correlatable = (habit) => perDay(habit) && habit.type !== "avoid";

// Each day from `from` to `to` the habit was due, with whether it got done, by the rules rates use. For weekly
// and monthly habits each day counts, done when logged that day, or for an avoid habit when still within its limit.
// Days whose rules fail `keep` are left out.
export function dueDays(data, habit, from, to, today, keep = () => true) {
  const out = new Map();
  for (const x of periodsOf(data, habit, from, to)) {
    if (!keep(x.rule)) continue;
    if (x.unit === "day") {
      if (countsTowardRate(x, today)) out.set(x.start, x.met);
      continue;
    }
    for (let d = later(x.start, from); d <= x.end && d <= to; d = addDays(d, 1)) {
      const rule = habitAt(habit, d);
      const done = rule.type === "avoid" ? !overOn(data, rule, d) : timesOn(data, rule, d) > 0;
      if (!done && (isOff(data, habit, d) || d === today)) continue;
      out.set(d, done);
    }
  }
  return out;
}

// The `days` up to `to`, which is today unless a past range is looked at.
const lastDays = (data, habit, today, days, keep, to = today) => dueDays(data, habit, addDays(to, -(days - 1)), to, today, keep);

// Share of each weekday, Monday first, on which the habit got done; null for a weekday it was never due.
export function weekdayPattern(data, habit, today, days = 90) {
  const slots = Array.from({ length: 7 }, () => ({ done: 0, due: 0 }));
  for (const [date, done] of lastDays(data, habit, today, days)) {
    const slot = slots[weekday(date)];
    slot.due++;
    if (done) slot.done++;
  }
  return slots.map((s) => (s.due ? s.done / s.due : null));
}

// Pairs of habits that tend to get done, or missed, on the same days. `withA` and `withoutA` are how often
// b got done on days a was done and on days it was not.
export function correlations(data, habits, today, { days = 90, to = today, minDays = 14, minPhi = 0.3, limit = 5 } = {}) {
  const series = habits.filter(correlatable).map((habit) => ({ habit, days: lastDays(data, habit, today, days, correlatable, to) }));
  const out = [];
  for (let i = 0; i < series.length; i++) {
    for (let j = i + 1; j < series.length; j++) {
      let both = 0;
      let onlyA = 0;
      let onlyB = 0;
      let neither = 0;
      for (const [date, a] of series[i].days) {
        const b = series[j].days.get(date);
        if (b == null) continue;
        if (a && b) both++;
        else if (a) onlyA++;
        else if (b) onlyB++;
        else neither++;
      }
      const n = both + onlyA + onlyB + neither;
      const spread = (both + onlyA) * (onlyB + neither) * (both + onlyB) * (onlyA + neither);
      if (n < minDays || !spread) continue;
      const phi = (both * neither - onlyA * onlyB) / Math.sqrt(spread);
      if (Math.abs(phi) < minPhi) continue;
      out.push({ a: series[i].habit, b: series[j].habit, phi, n, withA: both / (both + onlyA), withoutA: onlyB / (onlyB + neither) });
    }
  }
  return out.sort((x, y) => Math.abs(y.phi) - Math.abs(x.phi)).slice(0, limit);
}

const moodOn = (data, date) => data.days?.[date]?.mood || null;

// Habits whose done days have a different average mood than their missed days.
export function moodLinks(data, habits, today, { days = 90, to = today, minDays = 5, minDiff = 0.3, limit = 5 } = {}) {
  const out = [];
  for (const habit of habits.filter(correlatable)) {
    const done = [];
    const missed = [];
    for (const [date, wasDone] of lastDays(data, habit, today, days, correlatable, to)) {
      const mood = moodOn(data, date);
      if (mood) (wasDone ? done : missed).push(mood);
    }
    if (done.length < minDays || missed.length < minDays) continue;
    const diff = mean(done) - mean(missed);
    if (Math.abs(diff) >= minDiff) out.push({ habit, done: mean(done), missed: mean(missed), diff });
  }
  return out.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)).slice(0, limit);
}

// Days carrying each tag, within `from`..`to` when given.
export function tagCounts(data, from, to) {
  const out = new Map();
  for (const [date, day] of Object.entries(data.days ?? {})) {
    if ((from && date < from) || (to && date > to)) continue;
    for (const id of day.tags ?? []) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

const doneShare = ({ done, due }) => (due ? done / due : null);

// For each tag used on at least `minDays` days: how much of what was due got done on those days and on the
// others, the habit that fell furthest, and mood on both.
export function tagEffects(data, habits, today, { days = 90, to = today, minDays = 3, minDiff = 0.15, limit = 5 } = {}) {
  const from = addDays(to, -(days - 1));
  const tagsOn = new Map();
  for (const [date, day] of Object.entries(data.days ?? {})) if (date >= from && date <= to && day.tags?.length) tagsOn.set(date, day.tags);
  const series = habits.filter(correlatable).map((habit) => ({ habit, days: dueDays(data, habit, from, to, today, correlatable) }));
  const out = [];
  for (const tag of data.tags ?? []) {
    const tagged = new Set([...tagsOn].filter(([, ids]) => ids.includes(tag.id)).map(([date]) => date));
    if (tagged.size < minDays) continue;
    const all = { on: { done: 0, due: 0 }, off: { done: 0, due: 0 } };
    let worst = null;
    for (const { habit, days: due } of series) {
      const own = { on: { done: 0, due: 0 }, off: { done: 0, due: 0 } };
      for (const [date, done] of due) {
        const side = tagged.has(date) ? "on" : "off";
        for (const tally of [all[side], own[side]]) {
          tally.due++;
          if (done) tally.done++;
        }
      }
      const diff = own.on.due && own.off.due ? doneShare(own.on) - doneShare(own.off) : null;
      if (own.on.due >= 2 && diff != null && (!worst || diff < worst.diff)) worst = { habit, on: doneShare(own.on), off: doneShare(own.off), diff };
    }
    const on = doneShare(all.on);
    const off = doneShare(all.off);
    if (on == null || off == null || Math.abs(on - off) < minDiff) continue;
    const moods = { on: [], off: [] };
    for (const [date, day] of Object.entries(data.days ?? {})) {
      if (date >= from && date <= to && day.mood) moods[tagged.has(date) ? "on" : "off"].push(day.mood);
    }
    out.push({ tag, days: tagged.size, on, off, diff: on - off, worst: worst && worst.diff < 0 ? worst : null, moodOn: mean(moods.on), moodOff: mean(moods.off) });
  }
  return out.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, limit);
}

// What a share link shows: a name, and each habit's name, streak, 30-day rate, recent days and monthly rates,
// with all of them together. No notes, amounts or tasks. Version 1 readers ignore `months` and `overall`.
export function sharedProgress(data, habits, today, name, rate30Of, monthsOf) {
  return {
    v: 2,
    name,
    updated: today,
    overall: monthsOf(habits),
    habits: habits.map((habit) => ({
      name: habit.name,
      avoid: habit.type === "avoid",
      streak: streak(data, habit, today),
      rate: rate30Of(habit),
      cells: recentLevels(data, habit, today, SHARED_WEEKS),
      months: monthsOf([habit]),
    })),
  };
}

const MILESTONES = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000];

// What a habit has to beat: days done in all, its streak, its best week other than `week`'s, and its best sessions.
export function records(data, habit, today, week) {
  let total = 0;
  const weeks = new Map();
  const dates = new Set([...Object.keys(data.log), ...Object.keys(data.sessions ?? {})]);
  for (const date of dates) {
    if (date > today || !(data.log[date]?.[habit.id] || data.sessions?.[date]?.[habit.id])) continue;
    const rule = habitAt(habit, date);
    if (rule.type === "avoid") continue;
    const v = entry(data, habit.id, date);
    const times = timesOn(data, rule, date);
    // Tracked days weigh what their sessions measured, short ones included, as the week's total does elsewhere.
    const amount = isTracked(rule) && sessionsOn(data, habit.id, date).length
      ? sessionsOn(data, habit.id, date).reduce((a, b) => a + b, 0)
      : isAmount(rule) ? v : rule.type === "check" ? (isDone(rule, v) ? 1 : 0) : v;
    if (rule.type === "check" ? isDone(rule, times) : times > 0) total++;
    if (amount) weeks.set(weekStart(date), (weeks.get(weekStart(date)) ?? 0) + amount);
  }
  const others = [...weeks].filter(([w]) => w !== week);
  const s = streakRecord(data, habit, today);
  const perf = measureStats(habit, sessionsIn(data, habit, MIN_DATE, today));
  return { total, current: s.current, prior: s.prior, unit: s.unit, thisWeek: weeks.get(week) ?? 0, bestWeek: Math.max(0, ...others.map(([, v]) => v)), weeks: others.length, perf, defs: measureDefs(habit) };
}

// How much past a record needs before beating it means anything.
const MIN_PAST = 3;

// What a log just beat: a round number of days, a streak past the old best, the best week, a best session.
export function newRecords(before, after) {
  const out = [];
  const milestone = MILESTONES.find((m) => before.total < m && after.total >= m);
  if (milestone) out.push({ kind: "milestone", value: milestone });
  if (after.prior >= MIN_PAST && before.current <= after.prior && after.current > after.prior) out.push({ kind: "streak", value: after.current, unit: after.unit });
  if (after.weeks >= MIN_PAST && before.thisWeek <= before.bestWeek && after.thisWeek > after.bestWeek) out.push({ kind: "week", value: after.thisWeek });
  for (const def of after.defs) {
    const was = before.perf[def.id];
    const now = after.perf[def.id];
    if (!was || was.count < MIN_PAST || !now?.best || now.best.value === was.best.value) continue;
    if (def.better === "lower" ? now.best.value < was.best.value : now.best.value > was.best.value) out.push({ kind: def.id === "main" ? "session" : "measure", id: def.id, value: now.best.value });
  }
  return out;
}

// Days marked with an event from `from` to `to`, oldest first; keys that are not dates are skipped.
export const eventsIn = (data, from, to) =>
  Object.entries(data.days ?? {})
    .filter(([date, day]) => isIsoDate(date) && date >= from && date <= to && typeof day.event === "string" && day.event.trim())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, day]) => ({ date, text: day.event.trim() }));

// Last week against the one before, over the same habits Progress shows: its best and lowest habit, its most
// used tag and its events. Null when nothing was due.
export function weekSummary(data, facts, today) {
  const range = rangeFor("week", today, { back: 1 });
  const now = measure(data, facts, range);
  if (!now.due) return null;
  const before = measure(data, facts, rangeFor("week", today, { back: 2 }));
  const rated = now.rows.filter((r) => r.rule.type !== "avoid" && r.due >= 2 && r.rate != null).sort((a, b) => b.rate - a.rate);
  const [top] = [...tagCounts(data, range.from, range.cut)].sort((a, b) => b[1] - a[1]);
  return {
    range,
    now,
    before,
    best: rated[0],
    worst: rated.length > 1 && rated.at(-1).rate < rated[0].rate ? rated.at(-1) : null,
    topTag: top ? { id: top[0], count: top[1] } : null,
    events: eventsIn(data, range.from, range.cut).map((e) => e.text),
  };
}
