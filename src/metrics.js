import { addDays, addMonths, daysBetween, dayNumber, earlier, later, mean, isAmount, isTracked, periodsOf, periodOf, countsTowardRate, lastDay, lifeStart, habitAt, PERIODS, MIN_DATE, sessionValue, sessionItems, measureOf, validRatio } from "./lib.js";

export const UNITS = ["day", "week", "month", "year", "custom"];
const COMPARES = ["previous", "lastYear", "average", "best"];
export const AVERAGE_OF = { day: 7, week: 4, month: 3, year: 3, custom: 3 };
const TREND_PERIODS = 12;

// A year before a year is the previous one; a custom range has no calendar periods to pick a best from.
export const comparesFor = (unit) => COMPARES.filter((m) => !(m === "best" && unit === "custom") && !(m === "lastYear" && unit === "year"));

export function periodAround(unit, date) {
  const p = PERIODS[unit];
  const from = p.start(date);
  return { from, to: unit === "day" ? from : addDays(p.next(from), -1) };
}

const shift = (unit, date, n) => (unit === "day" ? addDays(date, n) : unit === "week" ? addDays(date, 7 * n) : addMonths(date, (unit === "year" ? 12 : 1) * n));

function stepBack(unit, range, n = 1) {
  if (unit !== "custom") return periodAround(unit, shift(unit, range.from, -n));
  const len = daysBetween(range.from, range.to) + 1;
  return { from: addDays(range.from, -len * n), to: addDays(range.to, -len * n) };
}

const withCut = (range, today) => ({ ...range, cut: earlier(range.to, today) });

// `cut` is the last day counted: today, while the period is still running.
export const rangeFor = (unit, today, { back = 0, from, to } = {}) =>
  withCut(stepBack(unit, unit === "custom" ? { from, to } : periodAround(unit, today), back), today);

function yearBefore(unit, range) {
  if (unit === "week") return periodAround("week", addDays(range.from, -364));
  if (unit === "custom") return { from: addMonths(range.from, -12), to: addMonths(range.to, -12) };
  return periodAround(unit, addMonths(range.from, -12));
}

// The day in `other` as far in as `range` has run: the same date for years, else the same offset.
function matchingCut(unit, range, other) {
  if (range.cut >= range.to) return other.to;
  if (unit === "year") return earlier(addMonths(range.cut, 12 * (+other.from.slice(0, 4) - +range.from.slice(0, 4))), other.to);
  return earlier(addDays(other.from, daysBetween(range.from, range.cut)), other.to);
}

// Like for like, each is cut where `range` has reached; with `full`, each counts whole.
export function comparisonRanges(unit, range, mode, { full = false } = {}) {
  let others;
  if (mode === "lastYear") others = [yearBefore(unit, range)];
  else if (mode === "average") others = Array.from({ length: AVERAGE_OF[unit] }, (_, i) => stepBack(unit, range, i + 1));
  else others = [stepBack(unit, range)];
  return others.map((other) => ({ ...other, cut: full ? other.to : matchingCut(unit, range, other) }));
}

// A rate short of all never rounds up to 100%, nor one above none down to 0%.
export const shownRate = (r) => (r > 0 && r < 1 ? Math.min(0.99, Math.max(0.01, r)) : r);

// Every habit's log and session entries, gathered in one pass for `habitFacts`.
export function logIndex(data) {
  const index = { log: new Map(), sessions: new Map() };
  for (const name of ["log", "sessions"]) {
    for (const [date, day] of Object.entries(data[name] ?? {})) {
      for (const [id, v] of Object.entries(day ?? {})) {
        if (!index[name].has(id)) index[name].set(id, []);
        index[name].get(id).push([date, v]);
      }
    }
  }
  return index;
}

const entriesOf = (data, name, id, index) =>
  index ? index[name].get(id) ?? [] : Object.entries(data[name] ?? {}).filter(([, day]) => day?.[id] != null).map(([date, day]) => [date, day[id]]);

const CLEAN_UNITS = { week: 1, month: 2 };

// A week or month counts on the day its target was met, else its last day, so cut ranges compare the same periods.
// A day still open today and not done yet is `pending`. `avoid` is 1 on an avoid day, 2 with a daily limit, 3 in a
// limit's week or month; `cleanPeriod` holds such a week or month by its unit, negative when it slipped.
export function habitFacts(data, habit, today, index) {
  const start = lifeStart(habit);
  const end = lastDay(data, habit, today);
  if (start > end) return null;
  const n = daysBetween(start, end) + 1;
  const fact = {
    habit,
    start,
    startN: dayNumber(start),
    end,
    due: new Uint8Array(n),
    done: new Uint8Array(n),
    avoid: new Uint8Array(n),
    slips: new Uint8Array(n),
    pending: new Uint8Array(n),
    run: new Uint32Array(n),
    periodDue: new Uint8Array(n),
    periodDone: new Uint8Array(n),
    cleanPeriod: new Int8Array(n),
    periodRun: new Uint32Array(n),
    open: end === today ? n - 1 : -1,
    values: new Float64Array(n),
    sessions: new Uint16Array(n),
    cumDue: new Int32Array(n + 1),
    cumDone: new Int32Array(n + 1),
  };
  for (const [date, raw] of entriesOf(data, "log", habit.id, index)) {
    const v = Number(raw);
    if (v > 0 && Number.isFinite(v) && date >= start && date <= end) fact.values[daysBetween(start, date)] = v;
  }
  // Tracked sessions count by what they measured, not by how many there were.
  for (const [date, list] of entriesOf(data, "sessions", habit.id, index)) {
    if (!list?.length || date < start || date > end || !isTracked(habitAt(habit, date))) continue;
    const i = daysBetween(start, date);
    fact.values[i] = list.reduce((a, b) => a + sessionValue(b), 0);
    fact.sessions[i] = list.length;
  }
  for (const x of periodsOf(data, habit, start, end)) {
    const avoid = x.rule.type === "avoid";
    // An avoid habit's open day or period is clean only once it ends; a slip in it counts at once.
    const counts = countsTowardRate(x, today) && !(avoid && x.met && x.end >= today);
    if (x.unit !== "day") {
      if (avoid) {
        for (let d = later(x.start, start); d <= earlier(x.end, end); d = addDays(d, 1)) if (habitAt(habit, d).type === "avoid") fact.avoid[daysBetween(start, d)] = 3;
      }
      if (!counts) continue;
      const i = Math.max(0, daysBetween(start, earlier(x.on, end)));
      fact.periodDue[i]++;
      if (x.met) fact.periodDone[i]++;
      else if (avoid) fact.slips[i]++;
      if (avoid) {
        fact.cleanPeriod[i] = CLEAN_UNITS[x.unit] * (x.met ? 1 : -1);
        fact.periodRun[i] = x.run;
      }
      continue;
    }
    const i = daysBetween(start, x.start);
    fact.avoid[i] = avoid ? (x.rule.limit > 0 ? 2 : 1) : 0;
    if (avoid && !x.met) fact.slips[i] = 1;
    fact.run[i] = x.run;
    if (counts) {
      fact.due[i] = 1;
      fact.done[i] = x.met ? 1 : 0;
    } else if (!avoid && !x.off && x.end >= today) fact.pending[i] = 1;
  }
  for (let i = 0; i < n; i++) {
    fact.cumDue[i + 1] = fact.cumDue[i] + fact.due[i] + fact.periodDue[i];
    fact.cumDone[i + 1] = fact.cumDone[i] + fact.done[i] + fact.periodDone[i];
  }
  return fact;
}

// Day numbers instead of dates, so scanning many ranges parses no strings.
function span(fact, fromN, toN) {
  const first = Math.max(0, fromN - fact.startN);
  const last = Math.min(fact.due.length - 1, toN - fact.startN);
  const empty = last < first;
  return { first, last, due: empty ? 0 : fact.cumDue[last + 1] - fact.cumDue[first], done: empty ? 0 : fact.cumDone[last + 1] - fact.cumDone[first] };
}

const spanOf = (fact, from, to) => span(fact, dayNumber(from), dayNumber(to));

// Runs restart where the habit's type changed. The longest run counts days only; an avoid habit's clean count and
// clean run are in `cleanUnit`, the days, weeks or months its limit is set by at the end of the range.
function habitFigures(fact, from, to) {
  const { first, last } = spanOf(fact, from, to);
  const rule = habitAt(fact.habit, earlier(to, fact.end));
  const cleanUnit = rule.type === "avoid" ? periodOf(rule) : null;
  const unitCode = CLEAN_UNITS[cleanUnit] ?? 0;
  const row = { habit: fact.habit, rule, cleanUnit, due: 0, done: 0, total: 0, dueTotal: 0, bestDay: 0, dailyDue: 0, slips: 0, clean: 0, longest: 0, longestClean: 0, daysLogged: 0, sessions: 0, measured: 0 };
  let count = 0;
  let clean = 0;
  let run = -1;
  let cleanPeriods = 0;
  let periodRun = -1;
  for (let i = first; i <= last; i++) {
    const v = fact.values[i];
    const avoid = fact.avoid[i];
    row.slips += fact.slips[i];
    // What an avoid habit logs is an amount only under a limit, and never a check-in.
    if (avoid !== 1 && v) {
      if (!avoid) row.daysLogged++;
      row.total += v;
      row.bestDay = Math.max(row.bestDay, v);
    }
    if (avoid === 3 && i !== fact.open) {
      row.dailyDue++;
      row.dueTotal += v;
    }
    if (unitCode && Math.abs(fact.cleanPeriod[i]) === unitCode) {
      if (fact.periodRun[i] !== periodRun) cleanPeriods = 0;
      periodRun = fact.periodRun[i];
      cleanPeriods = fact.cleanPeriod[i] > 0 ? cleanPeriods + 1 : 0;
      if (cleanPeriods) row.clean++;
      row.longestClean = Math.max(row.longestClean, cleanPeriods);
    }
    if (fact.sessions[i]) {
      row.sessions += fact.sessions[i];
      row.measured += v;
    }
    row.due += fact.periodDue[i];
    row.done += fact.periodDone[i];
    if (!fact.due[i]) continue;
    row.due++;
    if (fact.done[i]) row.done++;
    if (fact.run[i] !== run) count = clean = 0;
    run = fact.run[i];
    if (avoid) {
      if (avoid === 2) {
        row.dailyDue++;
        row.dueTotal += v;
      }
      if (unitCode) continue;
      clean = fact.done[i] ? clean + 1 : 0;
      row.clean += fact.done[i];
      row.longestClean = Math.max(row.longestClean, clean);
      continue;
    }
    row.dailyDue++;
    row.dueTotal += v;
    count = fact.done[i] ? count + 1 : 0;
    row.longest = Math.max(row.longest, count);
  }
  row.rate = row.due ? row.done / row.due : null;
  row.average = row.dailyDue ? row.dueTotal / row.dailyDue : null;
  row.perSession = row.sessions ? row.measured / row.sessions : null;
  return { row, first, last };
}

// A day is perfect when every habit due, avoid habits included, was done and nothing is still pending. An avoid
// habit's open day is not due yet. `clean` and `longestClean` count days, so weekly and monthly limits stay out.
export function measure(data, facts, range) {
  const { cut } = range;
  const from = later(range.from, MIN_DATE);
  const len = Math.max(0, daysBetween(from, cut) + 1);
  const dueOn = new Int16Array(len);
  const doneOn = new Int16Array(len);
  const pendingOn = new Uint8Array(len);
  const activeOn = new Uint8Array(len);
  const rows = [];
  let pending = 0;
  for (const fact of facts) {
    if (fact.start > cut || fact.end < from) continue;
    const { row, first, last } = habitFigures(fact, from, cut);
    const offset = daysBetween(from, fact.start);
    for (let i = first; i <= last; i++) {
      if (fact.values[i] && !fact.avoid[i]) activeOn[i + offset] = 1;
      if (fact.pending[i]) {
        pendingOn[i + offset] = 1;
        pending++;
      }
      if (!fact.due[i]) continue;
      dueOn[i + offset]++;
      if (fact.done[i]) doneOn[i + offset]++;
    }
    rows.push(row);
  }
  const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
  let perfectDays = 0;
  let activeDays = 0;
  for (let i = 0; i < len; i++) {
    if (dueOn[i] && doneOn[i] === dueOn[i] && !pendingOn[i]) perfectDays++;
    if (activeOn[i]) activeDays++;
  }
  const moods = [];
  const energies = [];
  for (const [date, day] of Object.entries(data.days ?? {})) {
    if (date < from || date > cut) continue;
    if (day?.mood) moods.push(day.mood);
    if (day?.energy) energies.push(day.energy);
  }
  const due = sum("due");
  const done = sum("done");
  const doneTasks = data.tasks.filter((x) => x.done && x.done >= from && x.done <= cut);
  const dated = doneTasks.filter((x) => x.due);
  const inDays = rows.filter((r) => !CLEAN_UNITS[r.cleanUnit]);
  const best = (key, list = rows) => {
    const row = list.reduce((a, b) => (b[key] > (a?.[key] ?? 0) ? b : a), null);
    return row ? { habit: row.habit, count: row[key] } : null;
  };
  return {
    from,
    cut,
    rows,
    due,
    done,
    rate: due ? done / due : null,
    pending,
    perfectDays,
    activeDays,
    checkins: sum("daysLogged"),
    slips: sum("slips"),
    clean: inDays.reduce((n, r) => n + r.clean, 0),
    longest: best("longest"),
    longestClean: best("longestClean", inDays),
    top: best("daysLogged"),
    mood: mean(moods),
    energy: mean(energies),
    tasksDone: doneTasks.length,
    onTime: dated.length ? dated.filter((x) => x.done <= x.due).length / dated.length : null,
    overdue: data.tasks.filter((x) => x.due && x.due < cut && (x.created ?? x.due) <= cut && (!x.done || x.done > cut)).length,
  };
}

export const KPIS = ["rate", "done", "checkins", "perfectDays", "activeDays", "longest", "slips", "longestClean", "mood", "energy", "tasksDone", "onTime", "overdue"];
// These cover every habit whatever group is picked.
export const GLOBAL_KPIS = new Set(["mood", "energy", "tasksDone", "onTime", "overdue"]);
export const LOWER_BETTER = new Set(["slips", "overdue"]);

// Figures counted in days, kept with the habit they belong to.
export const RUN_KPIS = new Set(["longest", "longestClean"]);

export const kpiValue = (m, key) => (RUN_KPIS.has(key) ? m[key]?.count ?? 0 : m[key]);

const rateOf = ({ due, done }) => (due ? done / due : null);
const meanOf = (values) => mean(values.filter((v) => v != null));
const total = (list, key) => list.reduce((n, x) => n + x[key], 0);

// Each figure's mean; a rate is everything done over everything due, so it agrees with the counts beside it.
export function averageMeasure(measures) {
  if (measures.length === 1) return measures[0];
  const out = { from: measures.at(-1).from, cut: measures[0].cut, average: true };
  for (const key of [...KPIS, "due"]) out[key] = meanOf(measures.map((m) => kpiValue(m, key)));
  out.rate = rateOf({ due: total(measures, "due"), done: total(measures, "done") });
  out.clean = meanOf(measures.map((m) => m.clean));
  for (const key of RUN_KPIS) out[key] = out[key] == null ? null : { habit: null, count: out[key] };
  const ids = new Map();
  for (const m of measures) for (const r of m.rows) ids.set(r.habit.id, [...(ids.get(r.habit.id) ?? []), r]);
  out.rows = [...ids.values()].map((rows) => {
    const row = { habit: rows[0].habit, rule: rows[0].rule, cleanUnit: rows[0].cleanUnit };
    for (const key of ["due", "done", "total", "slips", "clean", "longest", "longestClean", "average", "bestDay", "daysLogged", "sessions", "measured", "perSession"]) row[key] = meanOf(rows.map((r) => r[key]));
    row.rate = rateOf({ due: total(rows, "due"), done: total(rows, "done") });
    return row;
  });
  return out;
}

// Ranges that some habit's life reaches; with `keepLast`, the last one stays either way.
export const rangesWithData = (facts, ranges, { keepLast = false } = {}) =>
  ranges.filter((r, i) => (keepLast && i === ranges.length - 1) || facts.some((f) => f.start <= r.cut && f.end >= r.from));

// Every whole period of `unit` from the first habit's start up to, not including, the one holding `before`.
export function pastRanges(unit, facts, before) {
  const first = facts.reduce((min, f) => (min && min < f.start ? min : f.start), null);
  if (!first) return [];
  const stop = periodAround(unit, before).from;
  const out = [];
  for (let r = periodAround(unit, first); r.from < stop; r = periodAround(unit, PERIODS[unit].next(r.from))) out.push({ ...r, cut: r.to });
  return out;
}

function totalsOver(facts, from, to) {
  const fromN = dayNumber(later(from, MIN_DATE));
  const toN = dayNumber(to);
  let due = 0;
  let done = 0;
  for (const f of facts) {
    const s = span(f, fromN, toN);
    due += s.due;
    done += s.done;
  }
  return { due, done };
}

// Whole past periods with at least half as much due as the fullest, so a first week of one day is neither the
// best nor the worst.
function ratedRanges(unit, facts, before) {
  const all = [];
  let most = 0;
  for (const range of pastRanges(unit, facts, before)) {
    const { due, done } = totalsOver(facts, range.from, range.to);
    if (!due) continue;
    most = Math.max(most, due);
    all.push({ range, due, rate: done / due });
  }
  return all.filter((x) => x.due * 2 >= most);
}

// A range's rate alone, from the running totals, for callers that need nothing else `measure` gives.
export const rateIn = (facts, range) => rateOf(totalsOver(facts, range.from, range.cut));

// The past period with the best rate, the latest on a tie, cut like `range` unless `full`.
export function bestRange(data, facts, unit, range, { full = false } = {}) {
  let best = null;
  for (const { range: r, rate: value } of ratedRanges(unit, facts, range.from)) {
    if (!best || value >= best.value) best = { whole: r, value };
  }
  if (!best) return null;
  const cut = { ...best.whole, cut: full ? best.whole.to : matchingCut(unit, range, best.whole) };
  return { ...best, range: cut, measure: measure(data, facts, cut) };
}

export function compare(data, facts, unit, range, mode, { full = false } = {}) {
  if (mode === "best") {
    const best = unit === "custom" ? null : bestRange(data, facts, unit, range, { full });
    return best ? { before: best.measure, ranges: [best.range] } : { before: null, ranges: [] };
  }
  const ranges = rangesWithData(facts, comparisonRanges(unit, range, mode, { full }));
  return { before: ranges.length ? averageMeasure(ranges.map((r) => measure(data, facts, r))) : null, ranges };
}

// The last `count` ranges up to `range`, oldest first; the earlier ones whole.
export function trendRanges(unit, range, count = TREND_PERIODS) {
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i;
    if (!back) return range;
    const r = stepBack(unit, range, back);
    return { ...r, cut: r.to };
  });
}

export const yearEarlier = (unit, ranges) => ranges.map((r) => {
  const other = yearBefore(unit, r);
  return { ...other, cut: matchingCut(unit, r, other) };
});

// A habit's best and worst whole periods with enough due, the latest on a tie.
export function habitExtremes(fact, unit, before) {
  let best = null;
  let worst = null;
  for (const { range: r, rate } of ratedRanges(unit, [fact], before)) {
    if (!best || rate >= best.rate) best = { ...r, rate };
    if (!worst || rate <= worst.rate) worst = { ...r, rate };
  }
  return best ? { best, worst } : null;
}

// Each amount habit's total in a measure, and each tracked one's.
export const amountTotals = (m) =>
  m.rows.filter((r) => (isAmount(r.rule) && r.total) || (isTracked(r.rule) && r.measured)).map((r) => ({ habit: r.habit, rule: r.rule, total: isAmount(r.rule) ? r.total : r.measured }));

// Each day's habits done and due across all of them, by the rules rates use, from `from` to `to`. A week or month
// counts on the day it was met, or its last day.
export function dailyScores(facts, from, to) {
  const len = Math.max(0, daysBetween(from, to) + 1);
  const due = new Int16Array(len);
  const done = new Int16Array(len);
  for (const fact of facts) {
    const { first, last } = spanOf(fact, from, to);
    const offset = daysBetween(from, fact.start);
    for (let i = first; i <= last; i++) {
      due[i + offset] += fact.due[i] + fact.periodDue[i];
      done[i + offset] += (fact.due[i] && fact.done[i] ? 1 : 0) + fact.periodDone[i];
    }
  }
  return { due, done };
}

// Values logged on a habit's due days, grouped into `bins` equal steps from 0 to the largest.
export function distribution(fact, from, to, bins = 6) {
  const values = [];
  const { first, last } = spanOf(fact, from, to);
  for (let i = first; i <= last; i++) if (fact.due[i] && !fact.avoid[i]) values.push(fact.values[i]);
  const max = Math.max(0, ...values);
  if (!values.length || !max) return [];
  const step = max / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ from: i * step, to: (i + 1) * step, count: 0 }));
  for (const v of values) out[Math.min(bins - 1, Math.floor(v / step))].count++;
  return out;
}

// Spreadsheet apps run a cell that starts with one of these as a formula.
const FORMULA = /^[=+\-@\t\r]/;

function csvCell(value) {
  if (value == null) return "";
  let text = typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value);
  if (FORMULA.test(text) && typeof value !== "number") text = `'${text}`;
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// With `global` off, the figures that belong to no habit group are left blank.
export function metricsCsv(measures, nameOf, label = () => "", { global = true } = {}) {
  const head = ["period", "from", "to", "habit", "due", "done", "rate", "total", "average", "best_day", "slips", "clean_days", "longest_run", "longest_clean_run", "checkins", "perfect_days", "active_days", "mood", "energy", "tasks_done", "tasks_on_time", "tasks_overdue", "sessions", "per_session", "clean_unit"];
  const lines = [head];
  for (const m of measures) {
    const at = [label(m), m.from, m.cut];
    const shared = global ? [m.mood, m.energy, m.tasksDone, m.onTime, m.overdue] : ["", "", "", "", ""];
    lines.push([...at, "", m.due, m.done, m.rate, "", "", "", m.slips, m.clean, m.longest?.count ?? 0, m.longestClean?.count ?? 0, m.checkins, m.perfectDays, m.activeDays, ...shared, "", "", ""]);
    // Later columns go at the end, so files read by position keep working. `clean_unit` says what the clean
    // columns count: days, or the weeks or months a limit is set by.
    for (const r of m.rows) {
      lines.push([...at, nameOf(r.habit), r.due, r.done, r.rate, r.total, r.average, r.bestDay, r.slips, r.clean, r.longest, r.longestClean, r.daysLogged, "", "", "", "", "", "", "", r.sessions || "", r.perSession, r.rule.type === "avoid" ? r.cleanUnit ?? "day" : ""]);
    }
  }
  return lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

// The rate of each of the last `count` months, this one so far, and this month set against the last one cut on
// the same day of the month.
export function monthlyRates(data, facts, today, count = 6) {
  const range = rangeFor("month", today);
  const months = rangesWithData(facts, trendRanges("month", range, count), { keepLast: true }).map((r) => ({ month: r.from.slice(0, 7), rate: rateIn(facts, r) }));
  const [last] = rangesWithData(facts, comparisonRanges("month", range, "previous"));
  return { months, now: months.at(-1)?.rate ?? null, before: last ? rateIn(facts, last) : null };
}

// Where a running period's rate ends if the rest of it goes like the last `recent` days: what is still to come is
// guessed from how much fell due per day so far.
export function forecast(data, facts, range, today, recent = 14) {
  if (range.to <= today || range.from > today) return null;
  const now = totalsOver(facts, range.from, today);
  const elapsed = daysBetween(range.from, today) + 1;
  const left = daysBetween(today, range.to);
  const pace = rateOf(totalsOver(facts, addDays(today, -(recent - 1)), today)) ?? rateOf(now);
  if (!now.due || pace == null) return null;
  const toCome = (now.due / elapsed) * left;
  return { now: rateOf(now), pace, rate: (now.done + pace * toCome) / (now.due + toCome) };
}

// A goal set on a rate rather than a count: reach `target` in each week or month ("rate"), or end it above the last
// one ("beat"). Judged on the running period, with the last few whole ones for a record.
export function periodGoal(data, facts, goal, today, history = 4) {
  const range = rangeFor(goal.unit, today);
  const rate = rateIn(facts, range);
  const [same] = comparisonRanges(goal.unit, range, "previous");
  const whole = trendRanges(goal.unit, range, history + 2).slice(0, -1).map((r) => rateIn(facts, r));
  const beat = goal.kind === "beat";
  const bar = beat ? whole.at(-1) : goal.target;
  // A perfect period can only be matched, so matching it counts as beating it.
  const reaches = (value, mark) => (beat ? value > mark || (value === 1 && mark === 1) : value >= mark);
  const projected = forecast(data, facts, range, today)?.rate ?? rate;
  const past = whole.slice(1).map((r, i) => (r == null || (beat && whole[i] == null) ? null : reaches(r, beat ? whole[i] : goal.target))).filter((x) => x != null);
  let status = "empty";
  if (rate != null) status = bar == null ? "noBar" : reaches(projected, bar) ? "ahead" : "behind";
  return { range, rate, sameDaysBefore: rateIn(facts, same), bar, projected, status, met: past.filter(Boolean).length, of: past.length };
}

// What a habit's sessions are measured by: the main amount, its other measures, and one worked out from two of them.
export function measureDefs(habit) {
  const list = [{ id: "main", better: "higher" }, ...(habit.measures ?? [])];
  const r = validRatio(habit);
  if (r) list.push({ id: "ratio", of: r.of, per: r.per, better: r.better ?? "higher" });
  return list;
}

// Every session from `from` to `to` on days the habit tracked them, oldest first.
export function sessionsIn(data, habit, from, to) {
  const out = [];
  for (const [date, day] of Object.entries(data.sessions ?? {})) {
    if (date < from || date > to || !day[habit.id] || !isTracked(habitAt(habit, date))) continue;
    for (const item of sessionItems(data, habit.id, date)) out.push({ date, item });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// Each measure over `list`: the sessions that hold it, the average per session and the best one. A ratio averages
// as one total over the other, so a long session weighs more than a short one.
export function measureStats(habit, list) {
  const out = {};
  for (const def of measureDefs(habit)) {
    let count = 0;
    let sum = 0;
    let per = 0;
    let best = null;
    for (const { date, item } of list) {
      let v;
      if (def.id === "ratio") {
        const a = measureOf(item, def.of);
        const b = measureOf(item, def.per);
        if (!(a > 0) || !(b > 0)) continue;
        sum += a;
        per += b;
        v = a / b;
      } else {
        v = measureOf(item, def.id);
        if (v == null) continue;
        sum += v;
      }
      count++;
      if (!best || (def.better === "lower" ? v < best.value : v > best.value)) best = { value: v, date };
    }
    out[def.id] = { count, average: count ? sum / (def.id === "ratio" ? per : count) : null, best };
  }
  return out;
}

// How `now` moved from `before`, as a share of `before`; positive means better.
export function improvement(def, now, before) {
  if (now == null || !before) return null;
  const change = (now - before) / before;
  return def.better === "lower" ? -change : change;
}
