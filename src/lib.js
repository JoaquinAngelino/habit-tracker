export const TYPES = ["check", "weekly", "monthly", "amount", "timer", "avoid"];
export const KINDS = ["do", "buy", "fix"];
export const REPEATS = ["", "daily", "weekly", "monthly"];
// An avoid habit's limit is judged over one of these.
export const LIMIT_PERIODS = ["day", "week", "month"];

const DAY = 86_400_000;
const toUtc = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso, n) => fromUtc(toUtc(iso) + n * DAY);
export const daysBetween = (from, to) => Math.round((toUtc(to) - toUtc(from)) / DAY);
export const dayNumber = (iso) => Math.round(toUtc(iso) / DAY);
// Monday is 0.
export const weekday = (iso) => (new Date(toUtc(iso)).getUTCDay() + 6) % 7;
export const weekStart = (iso) => addDays(iso, -weekday(iso));
export const later = (a, b) => (a > b ? a : b);
export const earlier = (a, b) => (a < b ? a : b);
export const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
// A day that exists: 2026-02-31 has the shape of a date and is not one.
export const isIsoDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromUtc(toUtc(v)) === v;

// Amounts are sums of fractions, and a converted unit rounds each one, so they are compared with this much slack.
const SLACK = 1e-9;
const slack = (n) => SLACK * Math.max(1, Math.abs(n));
export const reaches = (value, target) => value >= target - slack(target);
export const exceeds = (value, limit) => value > limit + slack(limit);

// The same day of a later month, or that month's last day when it is shorter.
export function addMonths(iso, n) {
  const first = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return fromUtc(first.getTime() + (Math.min(+iso.slice(8, 10), last) - 1) * DAY);
}

export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export const emptyData = () => ({ v: 1, habits: [], log: {}, skips: {}, notes: {}, sessions: {}, days: {}, breaks: [], goals: [], tasks: [], tags: [] });

const textOr = (fallback) => (v) => (typeof v === "string" ? v : fallback);
const dateOr = (fallback) => (v) => (isIsoDate(v) ? v : fallback);

// `item` itself when nothing needs fixing.
function repair(item, rules) {
  let out = item;
  for (const [field, fix] of Object.entries(rules)) {
    const value = fix(item[field]);
    if (value !== item[field]) out = { ...out, [field]: value };
  }
  return out;
}

const isTextList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const optional = (valid) => (v) => (valid(v) ? v : undefined);
const optionalText = optional((v) => typeof v === "string");
const isCount = (n) => Number.isFinite(n) && n > 0;
const isClock = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isWeekdays = (v) => Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d < 7);

function repairHabit(habit, log) {
  const firstLogged = () => Object.keys(log).filter((date) => isIsoDate(date) && log[date][habit.id]).sort()[0];
  return repair(habit, {
    name: textOr(""),
    start: (v) => (isIsoDate(v) ? v : firstLogged() ?? localIso()),
    unit: optionalText,
    group: optionalText,
    groups: (v) => (isTextList(v) ? v : undefined),
    limit: optional(isMeasure),
    target: optional(isCount),
    minimum: optional(isMeasure),
    every: optional((n) => Number.isInteger(n) && n >= 0),
    measures: repairMeasures,
    ratio: repairRatio,
    time: optional(isClock),
    days: optional(isWeekdays),
    everyFrom: optional(isIsoDate),
  });
}

function repairSteps(steps) {
  if (!Array.isArray(steps)) return undefined;
  const out = steps.filter((s) => s?.id).map((s) => repair(s, { title: textOr("") }));
  return out.length === steps.length && out.every((s, i) => s === steps[i]) ? steps : out;
}

const optionalDate = (v) => (v === undefined ? v : dateOr("")(v));
const repairTask = (task) =>
  repair(task, {
    title: textOr(""),
    due: optionalDate,
    from: optionalDate,
    steps: repairSteps,
    done: (v) => (v === undefined || isIsoDate(v) ? v : v ? localIso() : ""),
    repeat: optionalText,
    anchor: optional(isIsoDate),
    fromAnchor: optional(isIsoDate),
    priority: optionalText,
    time: optional(isClock),
    habitId: optionalText,
    labels: (v) => (isTextList(v) ? v : undefined),
  });

const isMeasure = (n) => Number.isFinite(n) && n >= 0;

// Fields a newer version adds to a session are kept; measures are checked where they are read.
function validSession(s) {
  if (typeof s === "number") return Number.isFinite(s) && s > 0 ? s : null;
  if (!s || typeof s !== "object" || !(Number.isFinite(s.v) && s.v > 0)) return null;
  return s.m && typeof s.m === "object" && !Array.isArray(s.m) ? s : { ...s, m: {} };
}

const validSessions = (v) => (Array.isArray(v) ? v.map(validSession).filter((s) => s != null) : []);

const BETTER = ["higher", "lower"];
const isMeasureDef = (x) => typeof x?.id === "string" && x.id && x.id !== "main" && x.id !== "ratio";

function repairMeasures(list) {
  if (!Array.isArray(list)) return undefined;
  const out = list.filter(isMeasureDef).map((x) => repair(x, { name: textOr(""), unit: textOr(""), better: (v) => (BETTER.includes(v) ? v : "higher") }));
  return out.length === list.length && out.every((x, i) => x === list[i]) ? list : out;
}

// The habit's worked-out figure, if both measures it divides still exist.
export function validRatio(habit) {
  const r = habit.ratio;
  const ids = new Set(["main", ...(habit.measures ?? []).map((m) => m.id)]);
  return r && r.of !== r.per && ids.has(r.of) && ids.has(r.per) ? r : undefined;
}

const repairRatio = (r) => (r && typeof r.of === "string" && typeof r.per === "string" && r.of !== r.per ? repair(r, { better: (v) => (BETTER.includes(v) ? v : "higher") }) : undefined);
function cleanDay(day) {
  const out = { ...day };
  if (out.tags !== undefined && !isTextList(out.tags)) delete out.tags;
  if (out.event !== undefined && typeof out.event !== "string") delete out.event;
  return Object.keys(out).length === Object.keys(day).length ? day : out;
}

// A habit's groups: the one Today lists it under first, then the others it also counts in.
export function groupsOf(habit) {
  const first = (habit.group ?? "").trim();
  const rest = (habit.groups ?? []).map((g) => g.trim()).filter((g) => g && g !== first);
  return first ? [first, ...new Set(rest)] : [...new Set(rest)];
}

// Two devices finishing a repeating task on different days each open its next one; the later one stands.
function oneOpenPerSeries(tasks) {
  const date = (x) => x.due || x.from || "";
  const latest = new Map();
  for (const x of tasks) if (x.series && !x.done && !(date(latest.get(x.series) ?? x) > date(x))) latest.set(x.series, x);
  const out = tasks.filter((x) => !x.series || x.done || latest.get(x.series) === x);
  return out.length === tasks.length ? tasks : out;
}

// Unknown fields and habit types are kept, so an older version never drops what a newer one saved.
// `known` are habits kept elsewhere, as when a file is imported into data that holds them.
export function normalize(data, known = []) {
  if (!data || typeof data !== "object") return emptyData();
  const list = (items) => (Array.isArray(items) ? items : []);
  const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const map = (value) => (isMap(value) ? value : {});
  const dayMap = (value) => Object.fromEntries(Object.entries(map(value)).filter(([date, day]) => isIsoDate(date) && isMap(day)));
  // A habit deleted on one device can still be logged from another, and older versions leave sessions behind.
  const ids = new Set([...known, ...list(data.habits).map((h) => h?.id)]);
  const ofHabits = (value, clean) =>
    Object.fromEntries(
      Object.entries(dayMap(value))
        .map(([date, day]) => [date, Object.fromEntries(Object.entries(day).filter(([id]) => ids.has(id)).map(([id, v]) => [id, clean(v)]).filter(([, v]) => present(v)))])
        .filter(([, day]) => Object.keys(day).length),
    );
  const log = ofHabits(data.log, (v) => (isCount(v) ? v : 0));
  const sessions = ofHabits(data.sessions, validSessions);
  return {
    ...data,
    v: 1,
    habits: list(data.habits).filter((h) => h?.id).map((h) => repairHabit(h, log)),
    goals: list(data.goals).filter((g) => g?.id && g.habitId),
    tasks: oneOpenPerSeries(list(data.tasks).filter((x) => x?.id).map(repairTask)),
    breaks: list(data.breaks).filter((b) => b?.id && b.from && b.to),
    tags: list(data.tags).filter((x) => x?.id).map((x) => repair(x, { name: textOr("") })),
    log,
    skips: ofHabits(data.skips, (v) => v),
    notes: ofHabits(data.notes, (v) => v),
    sessions,
    days: Object.fromEntries(Object.entries(dayMap(data.days)).map(([date, day]) => [date, cleanDay(day)])),
  };
}

export const entry = (data, id, date) => data.log[date]?.[id] ?? 0;

// Anything logged for the habit before `date`, which a rule change could count differently.
export const loggedBefore = (data, id, date) =>
  ["log", "sessions", "skips"].some((name) => Object.entries(data[name] ?? {}).some(([d, day]) => d < date && day?.[id]));

export const note = (data, id, date) => data.notes?.[date]?.[id] ?? "";

// A timer is an amount counted in minutes.
export const isAmount = (habit) => habit.type === "amount" || habit.type === "timer";

// Only habits measured per day can have a schedule: chosen weekdays, every N days, or single days skipped.
export const canSchedule = (habit) => habit.type === "check" || isAmount(habit);
export const isSkipped = (data, id, date) => Boolean(data.skips?.[date]?.[id]);

// Fixed when the interval is chosen, so moving the start date leaves the days where they were.
export const everyFrom = (habit) => habit.everyFrom ?? habit.start;

// Earlier dates are typos, and walking decades of empty days would stall the app.
export const MIN_DATE = "1970-01-01";
export const lifeStart = (habit) => later(habit.start, MIN_DATE);

// The fields that decide whether a day is due and done.
const ruleOf = (habit) => ({
  ...(habit.type === "avoid" && { limit: habit.limit ?? 0, per: periodOf(habit) }),
  type: habit.type,
  target: habit.target ?? 1,
  days: [...(habit.days ?? [])].sort(),
  every: habit.every ?? 0,
  everyFrom: everyFrom(habit),
  track: habit.track ?? "",
  minimum: habit.minimum ?? 0,
  combine: habit.combine ?? "add",
});

// Eras come from synced or imported files, so only well-formed rule fields are taken from them.
function cleanEra(era) {
  if (!era || typeof era !== "object" || !isIsoDate(era.until)) return null;
  const out = { until: era.until };
  if (typeof era.type === "string") out.type = era.type;
  if (Number.isFinite(era.target) && era.target > 0) out.target = era.target;
  if (Array.isArray(era.days)) out.days = era.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7);
  if (Number.isFinite(era.every) && era.every >= 0) out.every = era.every;
  if (isIsoDate(era.everyFrom)) out.everyFrom = era.everyFrom;
  // Eras saved before tracking existed were untracked, whatever the habit tracks now.
  out.track = typeof era.track === "string" ? era.track : "";
  out.minimum = Number.isFinite(era.minimum) && era.minimum >= 0 ? era.minimum : 0;
  out.combine = typeof era.combine === "string" ? era.combine : "add";
  // Eras saved before limits existed allowed none.
  out.limit = isMeasure(era.limit) ? era.limit : 0;
  out.per = typeof era.per === "string" ? era.per : "day";
  return out;
}

const byUntil = (a, b) => (a.until < b.until ? -1 : a.until > b.until ? 1 : 0);
const MAX_ERAS = 1000;

// `past` holds ended eras by last day; older versions ignore it, so their edits change only the current era.
const erasCache = new WeakMap();
function erasOf(habit) {
  if (!Array.isArray(habit.past) || !habit.past.length) return [];
  let eras = erasCache.get(habit);
  if (!eras) {
    eras = habit.past
      .map(cleanEra)
      .filter(Boolean)
      .sort(byUntil)
      .slice(-MAX_ERAS)
      .map(({ until, ...rule }) => ({ until, habit: { ...habit, ...rule, past: undefined } }));
    erasCache.set(habit, eras);
  }
  return eras;
}

export function habitAt(habit, date) {
  const eras = erasOf(habit);
  if (!eras.length || date > eras.at(-1).until) return habit;
  let lo = 0;
  let hi = eras.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (eras[mid].until < date) lo = mid + 1;
    else hi = mid;
  }
  return eras[lo].habit;
}

// The habit's current rules alone, for what looks ahead, like calendars and reminders.
export const currentRules = (habit) => ({ ...habit, past: undefined });

export function rulesSince(habit) {
  const last = erasOf(habit).at(-1)?.until;
  return last ? later(addDays(last, 1), habit.start) : habit.start;
}

export const hasPastRules = (habit) => erasOf(habit).length > 0;

const sameRule = (a, b) => JSON.stringify(ruleOf(a)) === JSON.stringify(ruleOf(b));

export const changesRules = (habit, patch) => !sameRule(habit, { ...habit, ...patch });

// Once rules changed today, later changes that day only adjust the new ones without asking.
export const asksRuleChoice = (habit, patch, today) =>
  habit.start < today && changesRules(habit, patch) && !erasOf(habit).some((e) => e.until === addDays(today, -1));

// `scope`: "today" ends the current rules yesterday, "current" rewrites them, "all" drops every earlier era.
// Stored eras keep fields this version does not know; ones ending today or later can only come from a wrong clock.
export function withRules(habit, patch, today, scope) {
  const next = { ...habit, ...patch };
  if (scope === "all") return { ...next, past: undefined };
  if (scope !== "today" || !asksRuleChoice(habit, patch, today)) return next;
  const yesterday = addDays(today, -1);
  const kept = (Array.isArray(habit.past) ? habit.past : []).filter((e) => isIsoDate(e?.until) && e.until < yesterday).sort(byUntil);
  return { ...next, past: [...kept, { until: yesterday, ...ruleOf(habit) }] };
}

// These take a habit as `habitAt` returns it; the exported forms below look it up for the date.
function scheduledOn(rule, date) {
  if (!canSchedule(rule)) return true;
  if (rule.every > 1) return daysBetween(everyFrom(rule), date) % rule.every === 0;
  return !rule.days?.length || rule.days.includes(weekday(date));
}

// Avoid habits count through breaks, except one covering days they were archived.
function onBreak(data, rule, date) {
  const avoid = rule.type === "avoid";
  return (data.breaks ?? []).some((b) => (avoid ? b.archived && b.habitId === rule.id : !b.habitId || b.habitId === rule.id) && b.from <= date && date <= b.to);
}

const offOn = (data, rule, date) => onBreak(data, rule, date) || (canSchedule(rule) && (isSkipped(data, rule.id, date) || !scheduledOn(rule, date)));

export const isScheduled = (habit, date) => scheduledOn(habitAt(habit, date), date);
export const isOnBreak = (data, habit, date) => onBreak(data, habitAt(habit, date), date);
export const isOff = (data, habit, date) => offOn(data, habitAt(habit, date), date);

// Older versions restore and re-archive without updating `archivedAt`, so a later entry wins. An avoid habit's
// entries are slips, so one archived before `archivedAt` existed keeps counting, as it always did.
export function lastDay(data, habit, today) {
  if (!habit.archived) return today;
  const known = isIsoDate(habit.archivedAt);
  if (!known && habit.type === "avoid") return today;
  let end = known ? habit.archivedAt : habit.start;
  for (const name of Object.values(HABIT_DAY_MAPS)) {
    for (const [date, day] of Object.entries(data[name] ?? {})) if (day[habit.id] && date > end) end = date;
  }
  return earlier(end, today);
}

export const archiveOps = (habit, today) => [{ t: "habit", habit: { ...habit, archived: true, archivedAt: today } }];

// The days it was archived become a break, so they do not count as missed. Without a known archive day there is
// no telling which days those were, so none are taken out.
export function restoreOps(data, habit, today, newId) {
  const ops = [{ t: "habit", habit: { ...habit, archived: false, archivedAt: undefined } }];
  const from = isIsoDate(habit.archivedAt) && addDays(lastDay(data, habit, today), 1);
  const to = addDays(today, -1);
  if (from && from <= to) ops.push({ t: "break", break: { id: newId(), from, to, habitId: habit.id, archived: true } });
  return ops;
}

// An avoid habit logs how much there was; only going over its limit is a slip, so an empty day is a good one.
export function isDone(habit, value) {
  if (habit.type === "avoid") return !exceeds(value, habit.limit || 0);
  if (isAmount(habit)) return reaches(value, habit.target || 1);
  return value > 0;
}

const monthStart = (iso) => `${iso.slice(0, 7)}-01`;

export const PERIODS = {
  day: { start: (d) => d, next: (d) => addDays(d, 1) },
  week: { start: weekStart, next: (d) => addDays(d, 7) },
  month: { start: monthStart, next: (d) => monthStart(addDays(d, 32)) },
  year: { start: (d) => `${d.slice(0, 4)}-01-01`, next: (d) => addMonths(d, 12) },
};

export function periodOf(habit) {
  if (habit.type === "avoid") return habit.limit > 0 && LIMIT_PERIODS.includes(habit.per) ? habit.per : "day";
  return habit.type === "weekly" ? "week" : habit.type === "monthly" ? "month" : "day";
}

// Weekly, monthly and plain daily habits can record how long or how much each session was.
export const canTrack = (habit) => habit.type !== "avoid" && (periodOf(habit) !== "day" || habit.type === "check");
export const isTracked = (habit) => canTrack(habit) && (habit.track === "time" || habit.track === "amount");

// A session is its main amount, or `{ v, m }` when it also holds the habit's other measures by their id.
export const sessionValue = (s) => (typeof s === "number" ? s : s.v);
// A measure a session holds, if it is a usable number.
export const measureOf = (item, id) => {
  const v = id === "main" ? item.v : item.m && Object.hasOwn(item.m, id) ? item.m[id] : undefined;
  return isMeasure(v) ? v : undefined;
};
export const sessionItems = (data, id, date) => (data.sessions?.[date]?.[id] ?? []).map((s) => (typeof s === "number" ? { v: s, m: {} } : s));
export const sessionsOn = (data, id, date) => (data.sessions?.[date]?.[id] ?? []).map(sessionValue);

// The day's sessions either add up to one or count each on its own; only those reaching the minimum count.
export function countSessions(rule, values) {
  if (!values.length) return 0;
  const counted = rule.combine === "separate" ? values : [values.reduce((a, b) => a + b, 0)];
  return counted.filter((v) => reaches(v, rule.minimum || 0)).length;
}

// Times an older version added by hand on a day with sessions: the log never holds more than one per session.
// Counted against the sessions there are, not those that count: a log written on another device under a lower
// minimum would otherwise pass for times added by hand.
export const handAdded = (data, id, date) => Math.max(0, entry(data, id, date) - sessionsOn(data, id, date).length);

// Times on `date` that count toward the target.
export function timesOn(data, rule, date) {
  const list = sessionsOn(data, rule.id, date);
  if (!isTracked(rule) || !list.length) return entry(data, rule.id, date);
  return countSessions(rule, list) + handAdded(data, rule.id, date);
}

// The log entries to rewrite after a tracked habit's minimum or same-day rule changed, keeping hand-added times.
export function recountOps(data, before, after) {
  const ops = [];
  for (const [date, day] of Object.entries(data.sessions ?? {})) {
    if (!day[after.id]) continue;
    const was = habitAt(before, date);
    const now = habitAt(after, date);
    if (!isTracked(was) || !isTracked(now)) continue;
    const v = countSessions(now, sessionsOn(data, after.id, date)) + handAdded(data, after.id, date);
    if (v !== entry(data, after.id, date)) ops.push({ t: "log", date, id: after.id, v });
  }
  return ops;
}

// The target of the period from `first` to `full`, shrunk by its days on break and by those before `start`, the
// day the habit or its rules began; rounded up, 0 when no day is left.
function targetIn(data, rule, first, start, full) {
  const target = rule.target || 1;
  if (start === first && !data.breaks?.length) return target;
  const length = daysBetween(first, full) + 1;
  let free = 0;
  for (let d = start; d <= full; d = addDays(d, 1)) if (!onBreak(data, rule, d)) free++;
  return free === length ? target : Math.ceil((target * free) / length);
}

function periodSpan(habit, date) {
  const p = PERIODS[periodOf(habit)];
  const start = p.start(date);
  return { start, full: addDays(p.next(start), -1), first: later(start, lifeStart(habit)) };
}

// Times counted so far in the week or month that holds `date`, judged like the period, by its last day's rules.
export function periodCount(data, habit, date) {
  const { start, full } = periodSpan(habit, date);
  const rule = habitAt(habit, full);
  let n = 0;
  for (let d = start; d <= full; d = addDays(d, 1)) n += timesOn(data, rule, d);
  return n;
}

// The period's target after breaks; a period wholly on break keeps its usual one, met only as a bonus.
export const periodTarget = (data, habit, date) => {
  const { start, first, full } = periodSpan(habit, date);
  const rule = habitAt(habit, full);
  return targetIn(data, rule, start, first, full) || rule.target || 1;
};

// Whether a period from `start` to `end` met `rule`, and the day it did; an avoid habit's, the day it went over.
function tally(data, rule, start, end, target) {
  if (rule.type === "avoid") {
    let sum = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      sum += entry(data, rule.id, d);
      if (exceeds(sum, rule.limit || 0)) return { met: false, on: d };
    }
    return { met: true, on: end };
  }
  if (periodOf(rule) === "day") return { met: isDone(rule, isTracked(rule) ? timesOn(data, rule, start) : entry(data, rule.id, start)), on: start };
  let sum = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    sum += timesOn(data, rule, d);
    if (reaches(sum, target)) return { met: true, on: d };
  }
  return { met: false, on: end };
}

// Spans of days under one habit type and period, oldest first; the last one has no end.
function typeRuns(habit) {
  const runs = [];
  let from = lifeStart(habit);
  const add = (rule, to) => {
    const unit = periodOf(rule);
    if (runs.at(-1)?.type === rule.type && runs.at(-1).unit === unit) runs.at(-1).to = to;
    else runs.push({ type: rule.type, unit, from, to });
  };
  for (const era of erasOf(habit)) {
    if (era.until < from) continue;
    add(era.habit, era.until);
    from = addDays(era.until, 1);
  }
  add(habit, null);
  return runs;
}

// Each period is judged by the rules of its last day, and counts `on` the day its target was met, else its last
// day, at most `to`. A change of type or period starts a new `run`, which owns the period holding the change; the
// old one keeps that period's days before the change only if they had already met its target.
export function periodsOf(data, habit, from, to) {
  const out = [];
  const runs = typeRuns(habit);
  runs.forEach((r, run) => {
    const { unit } = r;
    const p = PERIODS[unit];
    const next = runs[run + 1];
    if (r.from > to) return;
    const lastStart = p.start(r.to && r.to < to ? r.to : to);
    for (let d = p.start(later(from, r.from)); d <= lastStart; d = p.next(d)) {
      const full = unit === "day" ? d : addDays(p.next(d), -1);
      const cut = next && full >= next.from;
      const end = cut ? addDays(next.from, -1) : full;
      const rule = habitAt(habit, end);
      const target = unit === "day" ? 1 : targetIn(data, rule, d, later(d, r.from), full);
      const { met, on } = tally(data, rule, d, end, target || rule.target || 1);
      if (cut) {
        if (met) out.push({ start: d, end, unit, rule, run, met, off: false, on: earlier(on, to) });
        break;
      }
      const off = unit === "day" ? offOn(data, rule, d) : !target;
      out.push({ start: d, end, unit, rule, run, met, target, on: earlier(on, to), off: (!met || rule.type === "avoid") && off });
    }
  });
  return out;
}

// An open period counts once met, except an avoid habit's, whose slips are final.
export function countsTowardRate(period, last) {
  const avoid = period.rule.type === "avoid";
  if (period.off) return period.met && !avoid;
  return period.met || period.end < last || avoid;
}

// An unfinished current period does not break a streak yet; a slip on an avoid habit is final.
const stillOpen = (period) => period.rule.type !== "avoid" && !period.met;

// `prior` is the best before the latest unbroken run began, which that run has to pass to set a record.
export function streakRecord(data, habit, today) {
  const periods = periodsOf(data, habit, habit.start, today);
  const unit = periodOf(habit);
  let best = 0;
  let count = 0;
  let prior = 0;
  periods.forEach((x, i) => {
    if (i && x.run !== periods[i - 1].run) count = 0;
    if (x.off || (i === periods.length - 1 && stillOpen(x))) return;
    if (!x.met || !count) prior = best;
    count = x.met ? count + 1 : 0;
    if (x.unit === unit) best = Math.max(best, count);
  });
  let current = 0;
  const last = periods.at(-1);
  for (let i = last && stillOpen(last) ? periods.length - 2 : periods.length - 1; i >= 0 && periods[i].run === last.run; i--) {
    if (periods[i].off) continue;
    if (periods[i].met) current++;
    else break;
  }
  return { current, best, unit, prior };
}

export function streak(data, habit, today) {
  const { current, best, unit } = streakRecord(data, habit, today);
  return { current, best, unit };
}

// Periods count on the day they were met, or their last day, so the window holds the same ones as Compare's ranges.
export function rate(data, habit, today, days) {
  const from = addDays(today, -(days - 1));
  let hit = 0;
  let total = 0;
  for (const x of periodsOf(data, habit, from, today)) {
    if (x.on < from || !countsTowardRate(x, today)) continue;
    total++;
    if (x.met) hit++;
  }
  return total ? hit / total : null;
}

// 0 = missed, 1–4 = how much got done, -1 = slipped (avoid habits; 3 = some, within the limit), "off" = a day off, null = outside the habit's life.
export function level(data, habit, date, today) {
  if (date > today || date < habit.start) return null;
  habit = habitAt(habit, date);
  const v = entry(data, habit.id, date);
  const logged = v || (isTracked(habit) && sessionsOn(data, habit.id, date).length);
  if (!logged && offOn(data, habit, date)) return "off";
  if (habit.type === "avoid") return overOn(data, habit, date) ? -1 : v ? 3 : 4;
  if (isAmount(habit)) return v > 0 ? Math.min(4, Math.ceil((v / (habit.target || 1)) * 4)) : 0;
  // A session short of the minimum still shows, fainter.
  if (isTracked(habit) && logged && !timesOn(data, habit, date)) return 2;
  return logged ? 4 : 0;
}

// Levels of the last `weeks` weeks, Monday first, up to the end of this week; days still to come are null.
export function recentLevels(data, habit, today, weeks) {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  return Array.from({ length: weeks * 7 }, (_, i) => level(data, habit, addDays(first, i), today));
}

export const isDatedGoal = (goal) => isIsoDate(goal.start) && isIsoDate(goal.deadline) && goal.target > 0;
export const GOAL_UNITS = ["week", "month"];
export const ALL_HABITS = "*";
// A rate to reach each week or month, or the last one to beat. Older versions skip these.
export const isPeriodGoal = (goal) =>
  GOAL_UNITS.includes(goal.unit) && (goal.kind === "beat" || (goal.kind === "rate" && goal.target > 0 && goal.target <= 1));

const MAX_WAIT = 365 * 100;

// Whether an avoid habit is over its limit on `date`, counting its week or month up to that day.
export function overOn(data, rule, date) {
  let sum = 0;
  for (let d = PERIODS[periodOf(rule)].start(date); d <= date; d = addDays(d, 1)) sum += entry(data, rule.id, d);
  return exceeds(sum, rule.limit || 0);
}

// Whether `date` was done by `rule`, a tracked habit counting its sessions.
export function doneOn(data, rule, date) {
  if (rule.type === "avoid") return !overOn(data, rule, date);
  return isDone(rule, isTracked(rule) ? timesOn(data, rule, date) : entry(data, rule.id, date));
}

export function goalProgress(data, goal, habit, today) {
  const end = goal.deadline < today ? goal.deadline : today;
  let done = 0;
  for (let d = later(goal.start, habit.start); d <= end; d = addDays(d, 1)) {
    const v = entry(data, habit.id, d);
    const rule = habitAt(habit, d);
    done += periodOf(rule) !== "day" && rule.type !== "avoid" ? timesOn(data, rule, d) : isAmount(rule) ? v : doneOn(data, rule, d) ? 1 : 0;
  }
  const target = goal.target > 0 ? goal.target : 0;
  const span = daysBetween(goal.start, goal.deadline) + 1;
  const elapsed = Math.min(span, Math.max(0, daysBetween(goal.start, today) + 1));
  const expected = (target * elapsed) / span;
  const daysLeft = Math.max(0, daysBetween(today, goal.deadline) + 1);
  const remaining = Math.max(0, target - done);
  const status = target && reaches(done, target) ? "done" : today > goal.deadline ? "missed" : done >= expected ? "ahead" : "behind";
  // The day the target falls at the pace kept since the goal began; none when that is past any date shown.
  const pace = elapsed ? done / elapsed : 0;
  const wait = pace > 0 ? Math.ceil(remaining / pace) : Infinity;
  return {
    done,
    eta: (status === "ahead" || status === "behind") && wait <= MAX_WAIT ? addDays(today, wait) : null,
    pct: target ? Math.min(1, done / target) : 0,
    expectedPct: target ? Math.min(1, expected / target) : 0,
    diff: done - expected,
    daysLeft,
    perDay: daysLeft ? remaining / daysLeft : remaining,
    status,
  };
}

function upsert(list, item) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) list.push(item);
  else list[i] = item;
}

// Each keeps one value per habit per day; a session list is one value.
const HABIT_DAY_MAPS = { log: "log", skip: "skips", note: "notes", session: "sessions" };

const repeated = (date, repeat, k) => (repeat === "daily" ? addDays(date, k) : repeat === "weekly" ? addDays(date, 7 * k) : addMonths(date, k));
// A repeat a newer version added is not this one's to move.
const repeats = (task) => REPEATS.includes(task.repeat) && Boolean(task.repeat);

// Repeats from `first` to the first date after both today and `current`.
function repeatsAfter(first, current, repeat, today) {
  const after = later(current || today, today);
  for (let k = 1; ; k++) if (repeated(first, repeat, k) > after) return k;
}

// Repeats from `first` to `date`; the two dates of a task keep separate anchors, moved apart.
function repeatsTo(first, date, repeat) {
  let i = 0;
  while (repeated(first, repeat, i) < date) i++;
  return i;
}

// Next due date of a repeating task: the first one after both today and its due date. It is counted from
// `anchor`, the first due date of the series, so a task due on the 31st comes back to the 31st after February.
export function nextDue({ due, repeat, anchor }, today) {
  const first = anchor || due || today;
  return repeated(first, repeat, repeatsAfter(first, due, repeat, today));
}

export const isUpcoming = (task, today) => !task.done && isIsoDate(task.from) && task.from > today;

// Finishing a repeating task opens its next one, with the steps to do again. The done one remembers which.
// Its due date comes next after today, or its start when it has no due date; the other date moves as many repeats,
// so a window such as the 1st to the 10th stays that window. `fromAnchor` is the start of the series' first task.
// The next one's ID comes from the series and its date, so two devices finishing the same task open the same one.
// A next one already finished, as after an undo, is left as it is.
export function completeTask(task, today, newId, tasks = []) {
  if (!repeats(task)) return [{ t: "task", task: { ...task, done: today } }];
  const series = task.series || task.id;
  const next = { ...task, series, created: today };
  const fromAnchor = task.fromAnchor || task.from;
  if (!task.due && isIsoDate(task.from)) {
    next.from = repeated(fromAnchor, task.repeat, repeatsAfter(fromAnchor, task.from, task.repeat, today));
    next.fromAnchor = fromAnchor;
  } else {
    const anchor = task.anchor || task.due || today;
    const k = repeatsAfter(anchor, task.due, task.repeat, today);
    Object.assign(next, { due: repeated(anchor, task.repeat, k), anchor });
    const moved = k - repeatsTo(anchor, task.due, task.repeat);
    if (isIsoDate(task.from)) Object.assign(next, { from: repeated(fromAnchor, task.repeat, repeatsTo(fromAnchor, task.from, task.repeat) + moved), fromAnchor });
  }
  next.id = `${series}-${next.due || next.from}`;
  if (task.steps) next.steps = task.steps.map((s) => ({ ...s, id: newId(), done: false }));
  const finished = tasks.some((x) => x.id === next.id && x.done);
  return [...(finished ? [] : [{ t: "task", task: next }]), { t: "task", task: { ...task, done: today, nextId: next.id } }];
}

// A repeating task moved to another date repeats from it; its other date keeps its own day.
export function rescheduled(task, dates) {
  if (!task.repeat) return dates;
  return { ...dates, ...("due" in dates && { anchor: dates.due }), ...("from" in dates && { fromAnchor: dates.from }) };
}

const DAYS_OF_MONTH = 31;
export const dayOfMonth = (iso) => (isIsoDate(iso) ? +iso.slice(8, 10) : "");

// A monthly task set by days of the month, such as the 1st to the 5th: the dates of its first window not over
// on `today`. A start day after the due day is in the month before. Each anchor is a date that has its day,
// so the 31st set in a shorter month stays the 31st.
export function monthlyDates(fromDay, dueDay, today) {
  const valid = (day) => (Number.isInteger(day) && day >= 1 && day <= DAYS_OF_MONTH ? day : 0);
  const at = (day, k) => addMonths(`${today.slice(0, 7)}-${String(day).padStart(2, "0")}`, k);
  const anchored = (day, k) => {
    while (dayOfMonth(at(day, k)) !== day) k--;
    return at(day, k);
  };
  const [f, d] = [valid(fromDay), valid(dueDay)];
  const last = d || f;
  if (!last) return { from: "", fromAnchor: "", due: "", anchor: "" };
  const k = at(last, 0) < today ? 1 : 0;
  const fk = f > d && d ? k - 1 : k;
  return { from: f ? at(f, fk) : "", fromAnchor: f ? anchored(f, fk) : "", due: d ? at(d, k) : "", anchor: d ? anchored(d, k) : "" };
}

// A daily task has no start date: one it had becomes its due date when it has none.
export function repeating(task, repeat) {
  if (repeat !== "daily" || !task.from) return { repeat };
  return { repeat, from: "", fromAnchor: "", ...(!task.due && { due: task.from, anchor: task.from }) };
}

// A weekly task set by weekdays, Monday first, such as Monday to Friday: the dates of its first window not over
// on `today`. The start is the last such weekday up to the due date.
export function weeklyDates(fromDay, dueDay, today) {
  const valid = (day) => Number.isInteger(day) && day >= 0 && day < 7;
  const next = (day) => addDays(today, (day - weekday(today) + 7) % 7);
  const due = valid(dueDay) ? next(dueDay) : "";
  const from = !valid(fromDay) ? "" : due ? addDays(due, -((dueDay - fromDay + 7) % 7)) : next(fromDay);
  return { from, fromAnchor: from, due, anchor: due };
}

// Undoing takes back the task it opened, unless that one was finished meanwhile.
export function reopenTask(task, tasks) {
  const { nextId, ...rest } = task;
  const next = tasks.find((x) => x.id === nextId);
  return [...(next && !next.done ? [{ t: "delTask", id: next.id }] : []), { t: "task", task: { ...rest, done: "" } }];
}

const EVERY_DAY = 127;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const isTime = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);

// The day an open task with a time reminds on: its due date, or its start when it has none.
const taskRemindDate = (task) => (!task.done && isTime(task.time) && (isIsoDate(task.due) ? task.due : isIsoDate(task.from) ? task.from : "")) || "";

// Each time of day to remind at as a minute of the local day, with its weekdays as bits, Sunday first; a plain
// minute means every day. They come from habits, from open tasks on the weekday they are due, and from `nudge`,
// the evening check. The server is sent the device's time zone with them and keeps the clock, so they hold
// through daylight saving.
export function reminderTimes(habits, { tasks = [], nudge = "" } = {}) {
  const at = new Map();
  const add = (time, weekdays) => {
    const minute = +time.slice(0, 2) * 60 + +time.slice(3, 5);
    if (+time.slice(0, 2) > 23 || +time.slice(3, 5) > 59) return;
    const days = weekdays.reduce((bits, d) => bits | (1 << ((d + 1) % 7)), 0);
    at.set(minute, (at.get(minute) ?? 0) | days);
  };
  for (const habit of habits) {
    if (isTime(habit.time)) add(habit.time, canSchedule(habit) && !(habit.every > 1) && habit.days?.length ? habit.days : ALL_WEEKDAYS);
  }
  for (const task of tasks) {
    const date = taskRemindDate(task);
    if (date) add(task.time, task.repeat === "daily" ? ALL_WEEKDAYS : [weekday(date)]);
  }
  if (isTime(nudge)) add(nudge, ALL_WEEKDAYS);
  return [...at].sort((a, b) => a[0] - b[0]).map(([minute, days]) => (days === EVERY_DAY ? minute : [minute, days]));
}

export const REMINDER_DAYS = 14;

// Whether a habit still has something to do on `date`: due and, on `today`, not done yet. Days ahead count as
// not done. A weekly or monthly habit is open until its target is met.
function openOn(data, habit, date, today) {
  if (habit.start > date || isOff(data, habit, date)) return false;
  if (periodOf(habit) !== "day" && habit.type !== "avoid") return periodCount(data, habit, date) < periodTarget(data, habit, date);
  return date > today || !doneOn(data, habit, date);
}

// What each reminder of the coming days is about, worked out ahead because the service worker that shows them
// cannot read the data: habits at their time, tasks at theirs on the day they are due, and at `nudge` whatever
// is still open that day. `atRisk` are the open habits with a streak to lose, known only for today.
export function reminderPlan(data, today, { days = REMINDER_DAYS, nudge = "", streakOf = () => 0 } = {}) {
  const habits = data.habits.filter((h) => TYPES.includes(h.type) && !h.archived);
  const tasks = (data.tasks ?? []).filter((x) => !x.done);
  const items = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    // An avoid habit has nothing to finish, so its time is a warning for as long as it is not on a break.
    const due = habits.filter((h) => (h.type === "avoid" ? h.start <= date && !isOff(data, h, date) : openOn(data, h, date, today)));
    const byTime = new Map();
    for (const h of due) if (isTime(h.time)) byTime.set(h.time, [...(byTime.get(h.time) ?? []), h]);
    for (const [time, list] of byTime) items.push({ date, time, kind: "habit", habits: list });
    const timed = new Map();
    for (const x of tasks) if (taskRemindDate(x) === date) timed.set(x.time, [...(timed.get(x.time) ?? []), x]);
    for (const [time, list] of timed) items.push({ date, time, kind: "task", tasks: list });
    if (!isTime(nudge)) continue;
    // Only the last day of a week or month puts its habit at stake.
    const open = due.filter((h) => h.type !== "avoid" && (periodOf(h) === "day" || addDays(PERIODS[periodOf(h)].next(PERIODS[periodOf(h)].start(date)), -1) === date));
    const dueTasks = tasks.filter((x) => isIsoDate(x.due) && (x.due === date || (i === 0 && x.due < date)));
    if (!open.length && !dueTasks.length) continue;
    const atRisk = i === 0 ? open.map((h) => ({ habit: h, streak: streakOf(h) })).filter((x) => x.streak > 0) : [];
    items.push({ date, time: nudge, kind: "nudge", habits: open, tasks: dueTasks, atRisk });
  }
  return { until: addDays(today, days - 1), items };
}

// When streaks at risk are shown without an evening check of the person's own.
const EVENING = "19:00";

// What the bell counts at `now`, an HH:MM: from the evening on the streaks that end today, longest first, the
// limits passed by something logged today, and the overdue tasks.
export function alertsFor(data, today, now, { nudge = "", streakOf = () => 0 } = {}) {
  const evening = isTime(nudge) ? nudge : EVENING;
  const check = now >= evening && reminderPlan(data, today, { days: 1, nudge: evening, streakOf }).items.find((x) => x.kind === "nudge");
  const atRisk = [...(check ? check.atRisk : [])].sort((a, b) => b.streak - a.streak);
  const over = data.habits.filter((h) => {
    if (h.type !== "avoid" || h.archived || h.start > today || isOff(data, h, today)) return false;
    const rule = habitAt(h, today);
    return rule.limit > 0 && entry(data, h.id, today) > 0 && overOn(data, rule, today);
  });
  const late = (data.tasks ?? []).filter((x) => !x.done && isIsoDate(x.due) && x.due < today).sort((a, b) => a.due.localeCompare(b.due));
  return [
    ...atRisk.map(({ habit, streak }) => ({ kind: "streak", habit, streak: { count: streak, unit: periodOf(habit) } })),
    ...over.map((habit) => ({ kind: "limit", habit })),
    ...late.map((task) => ({ kind: "overdue", task })),
  ];
}

const MAX_TIMER_MINUTES = 24 * 60;

// To the nearest minute; a timer that ran at all counts for one, and one left running stops counting after a day.
export const timerMinutes = (startMs, nowMs) => Math.min(MAX_TIMER_MINUTES, Math.max(1, Math.round((nowMs - startMs) / 60000)));

const present = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
const compactDay = (day) => Object.fromEntries(Object.entries(day).filter(([, v]) => present(v)));

// A patch changes only the fields it names, null removing one, so edits to different fields on two devices
// both stay; one for an item deleted meanwhile does nothing.
function patched(list, op) {
  const item = list.find((x) => x.id === op.id);
  if (!item) return;
  const next = { ...item };
  for (const [field, value] of Object.entries(op.patch)) {
    if (value == null) delete next[field];
    else next[field] = value;
  }
  upsert(list, next);
}

// What turns `before` into `after`, as a patch op of kind `t`.
export function patchOp(t, before, after) {
  const patch = {};
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) patch[field] = after[field] ?? null;
  }
  return { t, id: after.id, patch };
}

const PATCHED = { habit: "habits", task: "tasks", goal: "goals", break: "breaks" };

// An edit to a habit, task, goal or break the data already holds becomes a patch.
export function asPatch(data, op) {
  const item = op[op.t];
  const before = PATCHED[op.t] && item && (data[PATCHED[op.t]] ?? []).find((x) => x.id === item.id);
  return before ? patchOp(op.t, before, item) : op;
}

export function applyOp(data, op) {
  if ((HABIT_DAY_MAPS[op.t] || op.t === "day") && !isIsoDate(op.date)) return data;
  if (PATCHED[op.t] && op.patch) {
    patched((data[PATCHED[op.t]] ??= []), op);
  } else if (HABIT_DAY_MAPS[op.t]) {
    const days = (data[HABIT_DAY_MAPS[op.t]] ??= {});
    const day = (days[op.date] ??= {});
    if (present(op.v)) day[op.id] = op.v;
    else delete day[op.id];
    if (!Object.keys(day).length) delete days[op.date];
  } else if (op.t === "day") {
    // A patch, so mood set on one device and a note typed on another both stay.
    const day = compactDay({ ...data.days?.[op.date], ...op.patch });
    data.days ??= {};
    if (Object.keys(day).length) data.days[op.date] = day;
    else delete data.days[op.date];
  } else if (op.t === "break") {
    upsert((data.breaks ??= []), op.break);
  } else if (op.t === "delBreak") {
    data.breaks = (data.breaks ?? []).filter((b) => b.id !== op.id);
  } else if (op.t === "tag") {
    upsert((data.tags ??= []), op.tag);
  } else if (op.t === "delTag") {
    data.tags = (data.tags ?? []).filter((x) => x.id !== op.id);
    for (const [date, day] of Object.entries(data.days ?? {})) {
      if (day.tags?.includes(op.id)) applyOp(data, { t: "day", date, patch: { tags: day.tags.filter((id) => id !== op.id) } });
    }
  } else if (op.t === "share") {
    if (op.share) data.share = op.share;
    else delete data.share;
  } else if (op.t === "order") {
    const at = new Map(op.ids.map((id, i) => [id, i]));
    data.habits = data.habits.map((h, i) => [h, at.get(h.id) ?? op.ids.length + i]).sort((a, b) => a[1] - b[1]).map(([h]) => h);
  } else if (op.t === "erase") {
    const empty = emptyData();
    for (const name of IMPORTED) data[name] = empty[name];
  } else if (op.t === "import") {
    const out = addMissing(data, normalize(op.data, data.habits.map((h) => h.id)));
    for (const name of IMPORTED) data[name] = out[name];
  } else if (op.t === "habit") {
    upsert(data.habits, op.habit);
  } else if (op.t === "delHabit") {
    data.habits = data.habits.filter((h) => h.id !== op.id);
    data.goals = data.goals.filter((g) => g.habitId !== op.id);
    data.breaks = (data.breaks ?? []).filter((b) => b.habitId !== op.id);
    for (const [t, name] of Object.entries(HABIT_DAY_MAPS)) {
      for (const date of Object.keys(data[name] ?? {})) applyOp(data, { t, date, id: op.id, v: 0 });
    }
  } else if (op.t === "goal") {
    upsert(data.goals, op.goal);
  } else if (op.t === "delGoal") {
    data.goals = data.goals.filter((g) => g.id !== op.id);
  } else if (op.t === "task") {
    upsert(data.tasks, op.task);
  } else if (op.t === "step" || op.t === "delStep") {
    // One step at a time, so steps ticked on two devices both stay.
    const task = data.tasks.find((x) => x.id === op.task);
    if (task) {
      const steps = (task.steps ?? []).filter((s) => op.t === "step" || s.id !== op.id);
      if (op.step) upsert(steps, op.step);
      upsert(data.tasks, { ...task, steps });
    }
  } else if (op.t === "delTask") {
    data.tasks = data.tasks.filter((x) => x.id !== op.id);
  } else if (op.t === "delTasks") {
    const ids = new Set(op.ids);
    data.tasks = data.tasks.filter((x) => !ids.has(x.id));
  }
  return data;
}

// Whether two sets of data hold the same, whatever order their keys were added in.
export function sameData(a, b) {
  const sorted = (key, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

export const replay = (base, ops) => ops.reduce(applyOp, structuredClone(base));

const LISTS = ["habits", "goals", "tasks", "breaks", "tags"];
// Only these come from an imported file: a share key in it is someone else's.
const IMPORTED = [...LISTS, ...Object.values(HABIT_DAY_MAPS), "days"];

// `device` added into `base`: its habits, goals, tasks, breaks and tags replace those with the same id, and its entries for a day win.
export function merge(base, device) {
  const out = structuredClone(base);
  for (const kind of LISTS) {
    out[kind] ??= [];
    const at = new Map(out[kind].map((item, i) => [item.id, i]));
    for (const item of device[kind] ?? []) {
      if (at.has(item.id)) out[kind][at.get(item.id)] = item;
      else at.set(item.id, out[kind].push(item) - 1);
    }
  }
  for (const name of Object.values(HABIT_DAY_MAPS)) {
    for (const [date, day] of Object.entries(device[name] ?? {})) (out[name] ??= {})[date] = { ...out[name][date], ...day };
  }
  for (const [date, day] of Object.entries(device.days ?? {})) (out.days ??= {})[date] = { ...out.days[date], ...day };
  if (device.share) out.share = device.share;
  return out;
}

// What an imported file adds: items and entries the data does not have. What is already there stays as it is,
// in its order, so importing an older backup changes nothing it already holds.
function addMissing(data, incoming) {
  const out = merge(incoming, data);
  for (const kind of LISTS) {
    const mine = new Set((data[kind] ?? []).map((item) => item.id));
    out[kind] = [...(data[kind] ?? []), ...(incoming[kind] ?? []).filter((item) => !mine.has(item.id))];
  }
  return out;
}

export const hasData = (data) =>
  LISTS.some((kind) => data[kind]?.length) || [...Object.values(HABIT_DAY_MAPS), "days"].some((name) => Object.keys(data[name] ?? {}).length > 0);

function opKey(op) {
  if (HABIT_DAY_MAPS[op.t]) return `${op.t}:${op.date}:${op.id}`;
  if (op.t === "share") return "share";
  if (op.t === "step") return `step:${op.task}:${op.step.id}`;
  if (op.t === "day") return `day:${op.date}:${Object.keys(op.patch)}`;
  if (PATCHED[op.t] && op.patch) return `${op.t}:${op.id}`;
  const item = op.habit ?? op.goal ?? op.task ?? op.break ?? op.tag;
  return item ? `${op.t}:${item.id}` : null;
}

// Back-to-back edits of the same thing collapse into one op, so typing a name queues a single change.
export function queue(ops, op) {
  const last = ops.at(-1);
  const key = opKey(op);
  if (!last || !key || opKey(last) !== key) return [...ops, op];
  if (!op.patch) return [...ops.slice(0, -1), op];
  // A patch after the op that made the item, or after another patch, folds into it.
  const item = last[last.t];
  const merged = item ? replay({ [PATCHED[op.t]]: [item] }, [op])[PATCHED[op.t]][0] : null;
  return [...ops.slice(0, -1), merged ? { ...last, [last.t]: merged } : { ...op, patch: { ...last.patch, ...op.patch } }];
}

// The list without the day entries a later one for the same habit and day overwrites.
export function compact(ops) {
  const last = new Map();
  ops.forEach((op, i) => HABIT_DAY_MAPS[op.t] && last.set(opKey(op), i));
  return ops.filter((op, i) => !HABIT_DAY_MAPS[op.t] || last.get(opKey(op)) === i);
}

export const PRIORITIES = ["high", "", "low"];
const priorityRank = (task) => (task.priority === "high" ? 0 : task.priority === "low" ? 2 : 1);

// A task's labels, trimmed, without repeats.
export const labelsOf = (task) => [...new Set((task.labels ?? []).map((x) => x.trim()).filter(Boolean))];
export const parseLabels = (text) => labelsOf({ labels: text.split(",") });

// Open tasks by priority, then by due date, or start when they have none, with undated ones last; given `today`,
// those not started yet apart, by start. Done ones newest first.
export function sortTasks(tasks, today) {
  const by = (key) => (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  const waiting = (x) => Boolean(today) && isUpcoming(x, today);
  const open = tasks.filter((x) => !x.done && !waiting(x)).sort(by((x) => `${priorityRank(x)}${x.due || x.from || "~"}`));
  const upcoming = tasks.filter(waiting).sort(by((x) => x.from));
  const done = tasks.filter((x) => x.done).sort((a, b) => (a.done < b.done ? 1 : a.done > b.done ? -1 : 0));
  return { open, upcoming, done };
}

// Units that convert into each other, by family, each as a multiple of the family's smallest common one.
const UNIT_FAMILIES = [
  [[1, "s sec secs second seconds seg segundo segundos"], [60, "min mins minute minutes minuto minutos"], [3600, "h hr hrs hour hours hora horas"]],
  [
    [0.001, "mm"],
    [0.01, "cm"],
    [1, "m meter meters metre metres metro metros"],
    [1000, "km kilometer kilometers kilometre kilometres kilometro kilometros kilómetro kilómetros"],
    [1609.344, "mi mile miles milla millas"],
    [0.3048, "ft foot feet pie pies"],
    [0.9144, "yd yard yards yarda yardas"],
  ],
  [[1, "ml"], [10, "cl"], [1000, "l liter liters litre litres litro litros"], [29.5735, "floz"], [236.588, "cup cups taza tazas"]],
  [[0.001, "mg"], [1, "g gram grams gramo gramos"], [1000, "kg kilo kilos kilogram kilograms kilogramo kilogramos"], [453.592, "lb lbs pound pounds libra libras"], [28.3495, "oz ounce ounces onza onzas"]],
];
const UNIT_AT = new Map(UNIT_FAMILIES.flatMap((family, i) => family.flatMap(([size, names]) => names.split(" ").map((name) => [name, [i, size]]))));
const knownUnit = (unit) => UNIT_AT.get(String(unit ?? "").toLowerCase().replace(/[.\s]/g, ""));

// What an amount in `from` is multiplied by to read in `to`, or null when the two do not convert.
export function unitFactor(from, to) {
  const [a, b] = [knownUnit(from), knownUnit(to)];
  return a && b && a[0] === b[0] && a[1] !== b[1] ? a[1] / b[1] : null;
}

// Significant digits, so an amount too small for a fixed number of decimals does not turn into none.
const scaled = (v, factor) => Number((v * factor).toPrecision(12));

// Where a rule keeps amounts in the habit's unit: each day's entry, each session, or nowhere.
const unitUse = (rule) =>
  rule.type === "amount" || (rule.type === "avoid" && rule.limit > 0) ? "day" : isTracked(rule) && rule.track === "amount" ? "session" : null;

function scaledRule(rule, factor) {
  const use = unitUse(rule);
  if (use === "session") return rule.minimum > 0 ? { minimum: scaled(rule.minimum, factor) } : {};
  if (use !== "day") return {};
  return rule.type === "avoid" ? { limit: scaled(rule.limit, factor) } : Number.isFinite(rule.target) ? { target: scaled(rule.target, factor) } : {};
}

// The edits that move a habit to `unit`: what it logged, its target, limit and minimum, those of its earlier
// rules, and the targets of its goals are all multiplied by `factor`. Days logged under rules that counted
// times, not amounts, stay as they are.
export function convertUnitOps(data, habit, unit, factor) {
  const next = { ...habit, unit, ...scaledRule(habit, factor) };
  if (Array.isArray(habit.past)) {
    next.past = habit.past.map((era) => {
      const clean = cleanEra(era);
      return clean ? { ...era, ...scaledRule({ ...habit, ...clean }, factor) } : era;
    });
  }
  const ops = [{ t: "habit", habit: next }];
  for (const [date, day] of Object.entries(data.log ?? {})) {
    if (day[habit.id] && unitUse(habitAt(habit, date)) === "day") ops.push({ t: "log", date, id: habit.id, v: scaled(day[habit.id], factor) });
  }
  for (const [date, day] of Object.entries(data.sessions ?? {})) {
    if (!day[habit.id] || unitUse(habitAt(habit, date)) !== "session") continue;
    ops.push({ t: "session", date, id: habit.id, v: day[habit.id].map((s) => (typeof s === "number" ? scaled(s, factor) : { ...s, v: scaled(s.v, factor) })) });
  }
  if (habit.type === "amount") {
    for (const goal of data.goals ?? []) {
      if (goal.habitId === habit.id && !isPeriodGoal(goal) && goal.target > 0) ops.push({ t: "goal", goal: { ...goal, target: scaled(goal.target, factor) } });
    }
  }
  return ops;
}
