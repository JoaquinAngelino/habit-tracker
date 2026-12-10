import { $, el, icon, iconButton, mark, signedMark, lane, toast, confirmDialog, heatmap as heatmapGrid, heatmapLegend, lineChart, columnChart } from "./ui.js";
import { TYPES, KINDS, REPEATS, sortTasks, localIso, addDays, weekStart, uid, entry, note, isDone, isAmount, periodCount, streak, rate, recentLevels, goalProgress, canSchedule, isSkipped, isOnBreak, isOff, completeTask, monthlyDates, repeating, weeklyDates, weekday, dayOfMonth, reopenTask, rescheduled, timerMinutes, reminderTimes, habitAt, archiveOps, restoreOps, MIN_DATE, withRules, changesRules, asksRuleChoice, loggedBefore, hasPastRules, rulesSince, isDatedGoal, isPeriodGoal, GOAL_UNITS, groupsOf, daysBetween, isTracked, canTrack, sessionsOn, sessionItems, sessionValue, measureOf, countSessions, handAdded, recountOps, doneOn, isIsoDate, validRatio, ALL_HABITS, timesOn, periodTarget, periodOf, overOn, LIMIT_PERIODS, isUpcoming, unitFactor, convertUnitOps, reminderPlan, PRIORITIES, labelsOf, parseLabels } from "./lib.js";
import { weekdayPattern, correlations, moodLinks, sharedProgress, tagEffects, tagCounts, records, newRecords, weekSummary, eventsIn } from "./insights.js";
import { UNITS, AVERAGE_OF, KPIS, GLOBAL_KPIS, LOWER_BETTER, RUN_KPIS, amountTotals, comparesFor, kpiValue, rangeFor, compare, habitFacts, measure, rangesWithData, trendRanges, yearEarlier, habitExtremes, distribution, pastRanges, metricsCsv, dailyScores, monthlyRates, forecast, periodGoal, comparisonRanges, measureDefs, sessionsIn, measureStats, improvement, rateIn } from "./metrics.js";
import { toIcs } from "./ics.js";
import { VERSION } from "./version.js";
import { importFile } from "./importer.js";
import { drawCard } from "./card.js";
import { createStore } from "./store.js";
import { local, session, read, write } from "./storage.js";
import { fromB64url, wrap, unwrap, newKey, sealWithKey, newRecoveryCode, cleanCode, formatCode } from "./crypto.js";
import { t, setLanguage, startLanguage, getLanguage, applyTranslations, streakText, LANG_KEY } from "./i18n.js";
import { GOOGLE_CLIENT_ID, signIn, signOut, deleteAccount, publishedLinks, publishLink, updateLink, removeLink, feedUrl, saveRecovery, readRecovery, passkeyCount, removePasskeys } from "./server.js";
import { canRemind, setDeviceReminders, stopDeviceReminders, createPasskey, usePasskey } from "./account.js";

const CONFIG_KEY = "ht.config";
const PASS_KEY = "ht.passphrase";
const SESSION_KEY = "ht.session";
const EMAIL_KEY = "ht.email";
const SECRET_KEYS = [PASS_KEY, SESSION_KEY, EMAIL_KEY];
const MODES = ["account", "none"];
const VIEWS = ["today", "tasks", "progress", "habits", "settings"];
const TIMER_KEY = "ht.timer";
const PROGRESS_TAB_KEY = "ht.progressTab";
const THEME_KEY = "ht.theme";
const SUMMARY_KEY = "ht.summarySeen";
const PROGRESS_TABS = ["overview", "byHabit", "performance", "journal"];
const CHART_TONES = ["green", "blue", "purple", "yellow", "red"];
const JOURNAL_PAGE = 30;
const QUICK_MINUTES = [15, 30, 45, 60];
const DEFAULT_TARGET = { check: 1, weekly: 3, monthly: 8, amount: 1, timer: 20, avoid: 1 };
const HEATMAP_WEEKS = 53;
const CARD_WEEKS = 26;
const MOODS = [1, 2, 3, 4, 5];
const TEMPLATES = [
  { key: "water", type: "amount", target: 8, unit: "glasses" },
  { key: "read", type: "amount", target: 20, unit: "pages" },
  { key: "walk", type: "amount", target: 8000, unit: "steps" },
  { key: "exercise", type: "weekly", target: 3, track: "time" },
  { key: "meditate", type: "timer", target: 10 },
  { key: "journal", type: "check" },
  { key: "sleep", type: "check" },
  { key: "sugar", type: "avoid" },
];
const DONE_TASKS_SHOWN = 20;

const today = () => localIso();
const ui = {
  day: today(),
  lastSeenDay: today(),
  confirm: null,
  allDone: false,
  taskFilter: "all",
  goalDraft: null,
  noteOpen: null,
  openHabit: null,
  // Per habit, history shown or hidden by hand; otherwise it depends on how many habits there are.
  statsOpen: {},
  // Records already toasted this session, so redoing a log does not repeat one.
  announced: new Set(),
  // The measure each habit's performance chart shows, by habit id.
  perfMeasure: {},
  // The session being edited on Today: { id, date, index }.
  sessionEdit: null,
  // Habit or task just checked off, so only its tape plays the check-off.
  popped: null,
  shown: null,
  period: { unit: "week", back: 0, compare: "previous", full: false, from: null, to: null, kpi: "rate", group: "", overlay: false, details: null },
  // A rule change waiting for its scope, and the scope picked per habit today.
  rulePrompt: null,
  rulesPicked: {},
  // Whether Compare shows its less used options.
  compareMore: false,
  // A new habit not added yet, whether adding it was tried without a name, and the view to go back to after.
  draft: null,
  draftError: false,
  returnTo: null,
  // Habits whose editor shows its more options.
  moreOpen: {},
  progressTab: PROGRESS_TABS.includes(read(local, PROGRESS_TAB_KEY)) ? read(local, PROGRESS_TAB_KEY) : "overview",
  // Habits drawn on the shared chart; null picks the first few.
  chartHabits: null,
  journal: { tag: "", q: "", shown: JOURNAL_PAGE },
  // The name being typed for a new tag on Today, or null.
  tagDraft: null,
  // The day whose mood and energy are open again after both were answered.
  checkInEdit: null,
  timer: loadTimer(),
  accountNote: "",
  recovering: false,
  // What the account has published and its passkeys, as the server lists them; null until asked.
  links: null,
  passkeys: null,
  // What each published thing was last made from, so only a change is sent.
  sent: {},
  focus: null,
  status: { state: "off", err: null },
  syncedAt: null,
};

function loadTimer() {
  try {
    const timer = JSON.parse(read(local, TIMER_KEY) ?? "null");
    return timer?.id && timer.at && timer.day ? timer : null;
  } catch {
    return null;
  }
}

function loadSettings() {
  const defaults = { remember: true, sub: "" };
  let saved = {};
  try {
    saved = JSON.parse(read(local, CONFIG_KEY) ?? "{}") ?? {};
  } catch {
    /* start from the defaults */
  }
  return { ...defaults, ...saved, mode: MODES.includes(saved.mode) ? saved.mode : "none" };
}

const settings = loadSettings();
const saveSettings = () => write(local, CONFIG_KEY, JSON.stringify(settings));
const secret = (key) => read(session, key) || read(local, key) || "";

function saveSecret(key, value) {
  write(session, key, settings.remember ? null : value || null);
  write(local, key, settings.remember ? value || null : null);
}

// Earlier versions kept the email with the settings, whatever Remember said.
if (settings.email) {
  saveSecret(EMAIL_KEY, settings.email);
  delete settings.email;
  saveSettings();
}
// GitHub sync is gone, and its token could write to the repository.
for (const kind of [local, session]) write(kind, "ht.token", null);
if ("repo" in settings || "branch" in settings) {
  delete settings.repo;
  delete settings.branch;
  saveSettings();
}

function config() {
  const passphrase = secret(PASS_KEY);
  if (settings.mode === "account") {
    const token = secret(SESSION_KEY);
    return { mode: "account", target: `account:${settings.sub}`, session: token, passphrase, ready: Boolean(settings.sub && token && passphrase) };
  }
  return { mode: "none" };
}

const store = createStore({ config, onChange: () => render(), onStatus: showStatus });
const data = () => store.data();
// Habit types from a newer version stay in the data but are not shown.
const habits = () => data().habits.filter((h) => TYPES.includes(h.type));
const activeHabits = () => habits().filter((h) => !h.archived);

const formatters = new Map();
function formatter(Kind, opts) {
  const key = `${Kind.name}:${getLanguage()}:${JSON.stringify(opts)}`;
  if (!formatters.has(key)) formatters.set(key, new Kind(getLanguage(), opts));
  return formatters.get(key);
}

function fmtDay(iso, opts = { weekday: "short", month: "short", day: "numeric" }) {
  const [y, m, d] = iso.split("-").map(Number);
  return formatter(Intl.DateTimeFormat, opts).format(new Date(y, m - 1, d));
}

const num = (n) => formatter(Intl.NumberFormat, { maximumFractionDigits: 1 }).format(n);
const percent = (r) => (r == null ? "–" : formatter(Intl.NumberFormat, { style: "percent" }).format(r));
const units = (count, unit) => t(unit, { count });
const habitName = (habit) => habit.name.trim() || t("untitled");
const unitOf = (habit) => (habit.type === "timer" || (isTracked(habit) && habit.track === "time") ? t("minutes") : (habit.unit ?? "").trim());
const tagsOf = () => data().tags ?? [];
const tagName = (tag) => tag.name.trim() || t("untitledTag");
const groupOf = (habit) => (habit.group ?? "").trim();
// 2024 began on a Monday.
const weekdayName = (i, weekday) => formatter(Intl.DateTimeFormat, { weekday }).format(new Date(2024, 0, 1 + i));
const byTime = (list) => [...list].sort((a, b) => (a.time || "~").localeCompare(b.time || "~"));

// Streaks and rates walk a habit's whole history, so they are recomputed only when that habit's data changes.
const memo = new Map();
function remember(habit, name, compute) {
  const key = `${name}:${habit.id}`;
  const stamp = `${store.revision(habit.id)}:${today()}`;
  const hit = memo.get(key);
  if (hit?.stamp === stamp) return hit.value;
  const value = compute();
  memo.set(key, { stamp, value });
  return value;
}
// For figures that read all the data: recomputed when any of it, the day or `scope` changes.
function rememberAll(name, scope, compute) {
  const stamp = `${store.edits()}:${today()}:${scope}`;
  const hit = memo.get(name);
  if (hit?.stamp === stamp) return hit.value;
  const value = compute();
  memo.set(name, { stamp, value });
  return value;
}
const streakOf = (habit) => remember(habit, "streak", () => streak(data(), habit, today()));
const rateOf = (habit, days) => remember(habit, `rate${days}`, () => rate(data(), habit, today(), days));

const habitStreakText = (habit, s) => streakText(habit.type === "avoid", s);

function goalUnit(habit) {
  if (isAmount(habit)) return unitOf(habit) || t("unit_total");
  return t(habit.type === "avoid" ? "unit_clean" : "unit_times");
}

function textButton(label, onclick, { small = false, plus = false, danger = false } = {}) {
  return el("button", { type: "button", class: `btn-text${small ? " btn-small" : ""}${danger ? " btn-danger" : ""}`, onclick }, [
    plus ? icon("plus") : null,
    el("span", { textContent: label }),
  ]);
}

function itemRow({ id, tape, body, side = null, closed = false, after = [] }) {
  return el("article", { class: `item${closed ? " is-closed" : ""}`, "data-id": id }, [
    el("div", { class: "item-main" }, [tape, el("div", { class: "item-body" }, body), side]),
    ...after,
  ]);
}

function setConfirm(key, repaint) {
  ui.confirm = key;
  repaint();
}

// The danger button that carries out a confirmed action, and the one that backs out.
function confirmButtons(label, action, repaint) {
  return [
    textButton(label, () => {
      ui.confirm = null;
      action();
    }, { danger: true }),
    textButton(t("cancel"), () => setConfirm(null, repaint), { small: true }),
  ];
}

const commitAll = (ops) => ops.forEach((op, i) => store.commit(op, { quiet: i < ops.length - 1 }));

function undoable(text, ops, undo) {
  commitAll(ops);
  toast(text, { action: t("undo"), onAction: undo });
}

const firstHabitLink = () => [`${t("noHabits")} `, el("a", { href: "#habits", textContent: t("addFirst") }), "."];

function setLog(habit, date, value) {
  const v = value > 0 ? value : 0;
  const rule = habitAt(habit, date);
  if (rule.type !== "avoid" && isDone(rule, v) && !isDone(rule, entry(data(), habit.id, date))) {
    ui.popped = habit.id;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate?.(10);
  }
  const commit = () => store.commit({ t: "log", date, id: habit.id, v });
  if (limited(rule)) {
    const before = periodCount(data(), habit, date);
    const after = before - entry(data(), habit.id, date) + v;
    commit();
    return warnLimit(habit, rule, before, after);
  }
  if (v > entry(data(), habit.id, date)) toastRecord(commitWithRecords([habit], date, commit));
  else commit();
}

const NEAR_LIMIT = 0.8;

// Says once when an avoid habit gets close to its limit, and once when it passes it.
function warnLimit(habit, rule, before, after) {
  const args = { name: habitName(habit), used: amountText(rule, after), limit: amountText(rule, rule.limit) };
  if (after > rule.limit && before <= rule.limit) toast(t("limitOver", args));
  else if (after >= rule.limit * NEAR_LIMIT && after <= rule.limit && before < rule.limit * NEAR_LIMIT) toast(t("limitNear", args));
}

const toastRecord = (text) => text && toast(text);
const recordsOf = (habit, week) => remember(habit, `records:${week}`, () => records(data(), habit, today(), week));

// Commits `change` and gives the first record it set among `list`, if any. Each is given once a session, so
// taking a log back and redoing it stays quiet.
function commitWithRecords(list, date, change) {
  const week = weekStart(date);
  const before = list.map((habit) => recordsOf(habit, week));
  change();
  for (const [i, habit] of list.entries()) {
    const found = newRecords(before[i], recordsOf(habit, week)).find((x) => !ui.announced.has(`${habit.id}:${x.kind}:${x.id ?? ""}:${x.value}`));
    if (!found) continue;
    ui.announced.add(`${habit.id}:${found.kind}:${found.id ?? ""}:${found.value}`);
    return recordText(habit, habitAt(habit, date), found);
  }
  return null;
}

function recordText(habit, rule, found) {
  const def = measureDefs(habit).find((x) => x.id === found.id);
  const args = { name: habitName(habit), measure: def ? measureLabel(habit, def).name : "", units: units(found.value, found.unit ?? "day"), value: num(found.value) };
  if (found.kind === "measure") args.value = measureText(habit, def, found.value);
  else if (found.kind === "session" || (found.kind === "week" && (isAmount(rule) || isTracked(rule)))) args.value = amountText(rule, found.value);
  return t(`record_${found.kind}`, args);
}

// The log keeps how many times the day counts, for older versions; times one of them added by hand stay.
function setSessions(habit, date, list, { restoring = false } = {}) {
  const rule = habitAt(habit, date);
  const count = countSessions(rule, list.map(sessionValue)) + handAdded(data(), habit.id, date);
  if (count > timesOn(data(), rule, date)) ui.popped = habit.id;
  const commit = () => commitAll([{ t: "session", date, id: habit.id, v: list.length ? list : 0 }, { t: "log", date, id: habit.id, v: count }]);
  if (!restoring && list.length >= rawSessions(habit, date).length) toastRecord(commitWithRecords([habit], date, commit));
  else commit();
}

const rawSessions = (habit, date) => data().sessions?.[date]?.[habit.id] ?? [];
// A session with nothing but its main amount stays a plain number.
const sessionOf = (amount, m = {}) => (Object.keys(m).length ? { v: amount, m } : amount);

function addSession(habit, date, amount, m) {
  setSessions(habit, date, [...rawSessions(habit, date), sessionOf(amount, m)]);
}

function removeSession(habit, date, index) {
  const before = rawSessions(habit, date);
  const restore = () => {
    const now = rawSessions(habit, date);
    setSessions(habit, date, [...now.slice(0, index), before[index], ...now.slice(index)], { restoring: true });
  };
  toast(t("sessionRemoved"), { action: t("undo"), onAction: restore });
  setSessions(habit, date, before.filter((_, i) => i !== index));
}

function setSkip(habit, date, skipped) {
  store.commit({ t: "skip", date, id: habit.id, v: skipped ? 1 : 0 });
}

function patchHabit(id, patch, opts) {
  const habit = data().habits.find((h) => h.id === id);
  if (habit) store.commit({ t: "habit", habit: { ...habit, ...patch } }, opts);
}

function patchTask(id, patch, opts) {
  const task = data().tasks.find((x) => x.id === id);
  if (task) store.commit({ t: "task", task: { ...task, ...patch } }, opts);
}

function taskTape(task) {
  return el("button", {
    type: "button",
    class: `tape item-tape${task.done ? " is-done" : ""}${task.done && ui.popped === task.id ? " is-popping" : ""}`,
    "aria-pressed": String(Boolean(task.done)),
    title: t(task.done ? "markUndone" : "markDone"),
    "data-focus-key": `${task.id}:tape`,
    "aria-label": `${t(task.done ? "tape_done" : "tape_todo")}, ${task.title.trim() || t("untitledTask")}`,
    textContent: t(task.done ? "tape_done" : "tape_todo"),
    onclick: () => toggleTask(task),
  });
}

function toggleTask(task) {
  if (!task.done) ui.popped = task.id;
  commitAll(task.done ? reopenTask(task, data().tasks) : completeTask(task, today(), uid));
}

function stepsMark(task) {
  const steps = task.steps ?? [];
  return steps.length ? mark(t("stepsDone", { done: steps.filter((s) => s.done).length, total: steps.length })) : null;
}

function stepRows(task) {
  const save = (step, patch) => store.commit({ t: "step", task: task.id, step: { ...step, ...patch } });
  // Put back where it was, among the steps as they are by then.
  const restore = (step, at) => {
    const now = data().tasks.find((x) => x.id === task.id);
    if (!now) return;
    const steps = (now.steps ?? []).filter((s) => s.id !== step.id);
    steps.splice(at, 0, step);
    store.commit({ t: "task", task: { ...now, steps } });
  };
  return (task.steps ?? []).map((step, at) => {
    const check = el("input", {
      type: "checkbox",
      checked: Boolean(step.done),
      "aria-label": t("stepDone"),
      "data-focus-key": `${step.id}:done`,
      onchange: () => save(step, { done: check.checked }),
    });
    const title = el("input", {
      class: "title-input",
      value: step.title,
      placeholder: t("stepPlaceholder"),
      "aria-label": t("stepPlaceholder"),
      "data-focus-key": `${step.id}:title`,
      onchange: () => save(step, { title: title.value }),
      onkeydown: (e) => e.key === "Enter" && title.blur(),
    });
    const remove = () => undoable(t("stepRemoved"), [{ t: "delStep", task: task.id, id: step.id }], () => restore(step, at));
    return el("div", { class: `step${step.done ? " is-closed" : ""}` }, [el("label", { class: "step-check" }, [check]), title, iconButton("x", t("removeStep"), remove)]);
  });
}

function addStep(task) {
  const id = uid();
  ui.focus = `${id}:title`;
  store.commit({ t: "step", task: task.id, step: { id, title: "", done: false } });
}

function dueMark(task) {
  if (!task.due) return null;
  const date = fmtDay(task.due, { month: "short", day: "numeric" });
  if (task.done || task.due > today()) return mark(t("dueOn", { date }));
  return task.due === today() ? mark(t("dueToday"), "yellow") : mark(t("overdue", { date }), "red");
}

const linkedHabit = (task) => (task.habitId ? habits().find((h) => h.id === task.habitId) : null);

// What a task shows besides its dates: its priority, the time it reminds at, its habit and its labels.
function taskMarks(task) {
  const habit = linkedHabit(task);
  return [
    task.priority === "high" ? mark(t("priority_high"), "red") : task.priority === "low" ? mark(t("priority_low")) : null,
    task.time ? mark(task.time) : null,
    habit ? mark(habitName(habit), "green") : null,
    ...labelsOf(task).map((x) => mark(`#${x}`)),
  ];
}

const fromMark = (task) => (isUpcoming(task, today()) ? mark(t("fromOn", { date: fmtDay(task.from, { month: "short", day: "numeric" }) })) : null);

function setTaskDates(task, dates) {
  const next = { ...task, ...dates };
  if (next.from && next.due && next.from > next.due) {
    toast(t("fromAfterDue"));
    return render();
  }
  patchTask(task.id, rescheduled(task, dates));
}

function dueRow(task) {
  return itemRow({
    id: task.id,
    tape: taskTape(task),
    body: [
      el("p", { class: "item-title", textContent: task.title.trim() || t("untitledTask") }),
      el("p", { class: "item-marks" }, [mark(t(`kind_${task.kind}`)), dueMark(task), task.repeat ? mark(t(`repeat_${task.repeat}`)) : null, stepsMark(task), ...taskMarks(task)]),
    ],
  });
}

function taskRow(task) {
  const title = el("input", {
    class: "title-input",
    value: task.title,
    placeholder: t("taskPlaceholder"),
    "aria-label": t("taskName"),
    "data-focus-key": `${task.id}:title`,
    oninput: () => patchTask(task.id, { title: title.value }, { quiet: true }),
    onkeydown: (e) => e.key === "Enter" && title.blur(),
  });
  const kind = el(
    "select",
    { class: "pill-select", "aria-label": t("type"), "data-focus-key": `${task.id}:kind`, onchange: () => patchTask(task.id, { kind: kind.value }) },
    KINDS.map((k) => el("option", { value: k, textContent: t(`kind_${k}`) })),
  );
  kind.value = task.kind;
  const from = el("input", {
    type: "date",
    value: task.from ?? "",
    max: task.due || null,
    "aria-label": t("fromDate"),
    "data-focus-key": `${task.id}:from`,
    onchange: () => setTaskDates(task, { from: from.value }),
  });
  const due = el("input", {
    type: "date",
    value: task.due,
    min: task.from || null,
    "aria-label": t("dueDate"),
    "data-focus-key": `${task.id}:due`,
    onchange: () => setTaskDates(task, { due: due.value }),
  });
  // A monthly task is set by days of the month instead of dates.
  const byDay = task.repeat === "monthly" && !task.done;
  const dayInput = (key, anchor) =>
    el("input", {
      class: "num-input",
      type: "number",
      min: 1,
      max: 31,
      step: 1,
      inputMode: "numeric",
      value: dayOfMonth(anchor),
      "aria-label": t(key),
      "data-focus-key": `${task.id}:${key}`,
      onchange: () => patchTask(task.id, monthlyDates(Number(fromDay.value), Number(dueDay.value), today())),
    });
  const fromDay = dayInput("fromDay", task.fromAnchor || task.from);
  const dueDay = dayInput("dueDay", task.anchor || task.due);
  // A weekly one by weekdays.
  const byWeekday = task.repeat === "weekly" && !task.done;
  const picked = (select) => (select.value === "" ? null : Number(select.value));
  const weekdaySelect = (key, date) => {
    const select = el(
      "select",
      {
        class: "pill-select",
        "aria-label": t(key),
        "data-focus-key": `${task.id}:${key}`,
        onchange: () => patchTask(task.id, weeklyDates(picked(fromWeekday), picked(dueWeekday), today())),
      },
      [el("option", { value: "", textContent: "—" }), ...[0, 1, 2, 3, 4, 5, 6].map((i) => el("option", { value: String(i), textContent: weekdayName(i, "long") }))],
    );
    select.value = date ? String(weekday(date)) : "";
    return select;
  };
  const fromWeekday = weekdaySelect("fromWeekday", task.from);
  const dueWeekday = weekdaySelect("dueWeekday", task.due);
  const repeat = el(
    "select",
    { class: "pill-select", "aria-label": t("taskRepeat"), "data-focus-key": `${task.id}:repeat`, onchange: () => patchTask(task.id, repeating(task, repeat.value)) },
    REPEATS.map((k) => el("option", { value: k, textContent: t(`repeat_${k || "none"}`) })),
  );
  repeat.value = REPEATS.includes(task.repeat) ? task.repeat : "";
  const priority = el(
    "select",
    { class: "pill-select", "aria-label": t("priority"), "data-focus-key": `${task.id}:priority`, onchange: () => patchTask(task.id, { priority: priority.value || undefined }) },
    PRIORITIES.map((k) => el("option", { value: k, textContent: t(`priority_${k || "normal"}`) })),
  );
  priority.value = PRIORITIES.includes(task.priority) ? task.priority : "";
  const time = el("input", {
    type: "time",
    value: task.time ?? "",
    "data-focus-key": `${task.id}:time`,
    onchange: () => patchTask(task.id, { time: time.value || undefined }),
  });
  const linked = linkedHabit(task);
  const habit = el(
    "select",
    { class: "pill-select", "aria-label": t("taskHabit"), "data-focus-key": `${task.id}:habit`, onchange: () => patchTask(task.id, { habitId: habit.value || undefined }) },
    // An archived habit a task already points to stays listed, so opening the task does not drop it.
    [el("option", { value: "", textContent: t("noHabit") }), ...habits().filter((h) => !h.archived || h === linked).map((h) => el("option", { value: h.id, textContent: habitName(h) }))],
  );
  habit.value = linked?.id ?? "";
  const labels = el("input", {
    class: "unit-input",
    value: labelsOf(task).join(", "),
    maxLength: 80,
    placeholder: t("labelsPlaceholder"),
    "aria-label": t("labels"),
    "data-focus-key": `${task.id}:labels`,
    onchange: () => {
      const list = parseLabels(labels.value);
      patchTask(task.id, { labels: list.length ? list : undefined });
    },
    onkeydown: (e) => e.key === "Enter" && labels.blur(),
  });
  const steps = stepRows(task);
  return itemRow({
    id: task.id,
    closed: Boolean(task.done),
    tape: taskTape(task),
    body: [
      title,
      el("div", { class: "item-meta" }, [
        kind,
        task.repeat === "daily" && !task.from
          ? null
          : el("span", { class: "meta-group" }, [el("span", { class: "meta-label", textContent: t(byDay ? "fromDay" : "from") }), byDay ? fromDay : byWeekday ? fromWeekday : from]),
        el("span", { class: "meta-group" }, [el("span", { class: "meta-label", textContent: t(byDay ? "dueDay" : "due") }), byDay ? dueDay : byWeekday ? dueWeekday : due]),
        fromMark(task),
        dueMark(task),
        task.done ? null : repeat,
        stepsMark(task),
        ...(task.done ? taskMarks(task) : [priority, task.due || task.from ? labelled(t("remindAt"), time) : null, habits().length ? habit : null, labels]),
        task.done ? null : textButton(t("addStep"), () => addStep(task), { small: true, plus: true }),
      ]),
    ],
    side: el("div", { class: "item-x" }, [iconButton("x", t("deleteTask"), () => removeTasks([task.id], t("taskDeleted")))]),
    after: steps.length ? [el("div", { class: "steps" }, steps)] : [],
  });
}

// Titles are saved as they are typed, without a repaint, so what Undo puts back is read at the time.
function removeTasks(ids, text) {
  const removed = data().tasks.filter((x) => ids.includes(x.id));
  undoable(text, [ids.length === 1 ? { t: "delTask", id: ids[0] } : { t: "delTasks", ids }], () => commitAll(removed.map((task) => ({ t: "task", task }))));
}

function addTask() {
  const task = { id: uid(), title: "", kind: KINDS.includes(ui.taskFilter) ? ui.taskFilter : "do", due: "", done: "", created: today() };
  if (ui.taskFilter.startsWith("#")) task.labels = [ui.taskFilter.slice(1)];
  ui.focus = `${task.id}:title`;
  store.commit({ t: "task", task });
}

function tasksView() {
  const allLabels = [...new Set(data().tasks.filter((x) => !x.done).flatMap(labelsOf))].sort((a, b) => a.localeCompare(b));
  // A label nothing open carries any more would leave the list empty with no way back to it.
  if (ui.taskFilter.startsWith("#") && !allLabels.includes(ui.taskFilter.slice(1))) ui.taskFilter = "all";
  const byLabel = ui.taskFilter.startsWith("#") ? ui.taskFilter.slice(1) : null;
  const shown = data().tasks.filter((x) => ui.taskFilter === "all" || (byLabel ? labelsOf(x).includes(byLabel) : x.kind === ui.taskFilter));
  const { open, upcoming, done } = sortTasks(shown, today());
  const filter = el(
    "select",
    {
      class: "pill-select",
      "aria-label": t("show"),
      "data-focus-key": "tasks:filter",
      onchange: () => {
        ui.taskFilter = filter.value;
        ui.confirm = null;
        render();
      },
    },
    [
      ...["all", ...KINDS].map((k) => el("option", { value: k, textContent: t(k === "all" ? "filter_all" : `kind_${k}`) })),
      ...allLabels.map((x) => el("option", { value: `#${x}`, textContent: `#${x}` })),
    ],
  );
  filter.value = ui.taskFilter;
  const clear = textButton(t("clearDone"), () => removeTasks(done.map((x) => x.id), t("tasksCleared", { count: done.length })), { small: true });
  const listed = ui.allDone ? done : done.slice(0, DONE_TASKS_SHOWN);
  const more = done.length > DONE_TASKS_SHOWN
    ? textButton(t(ui.allDone ? "showFewer" : "showAll", { count: done.length }), () => {
      ui.allDone = !ui.allDone;
      render();
    }, { small: true })
    : null;
  return [
    lane("blue", t("tasks"), {
      count: open.length ? t("open", { count: open.length }) : "",
      tools: [filter, textButton(t("addTask"), addTask, { plus: true })],
      rows: open.map(taskRow),
      empty: upcoming.length ? t("tasksNoneNow") : ui.taskFilter === "all" ? t("tasksEmpty") : t("filterEmpty"),
    }),
    upcoming.length ? lane("muted", t("upcoming"), { count: String(upcoming.length), rows: upcoming.map(taskRow) }) : null,
    done.length ? lane("muted", t("doneTasks"), { count: String(done.length), tools: [more, clear], rows: listed.map(taskRow) }) : null,
  ];
}

function tapeState(habit, value, day) {
  if (habit.type !== "avoid") return isDone(habit, value) ? "done" : "todo";
  return overOn(data(), habit, day) ? "slipped" : "clean";
}

const TAPE_TITLES = { slipped: "undoSlip", clean: "logSlip", done: "markUndone", todo: "markDone" };
const TAPE_TONES = { slipped: " is-slip", done: " is-done", clean: " is-done", todo: "" };

function todayTape(habit, day, value) {
  const state = tapeState(habit, value, day);
  const tone = TAPE_TONES[state] + (state === "done" && ui.popped === habit.id ? " is-popping" : "");
  if (isAmount(habit) || limited(habit)) {
    // A weekly or monthly limit is shown beside the row, as the day's amount is only part of it.
    const of = isAmount(habit) ? habit.target || 1 : periodOf(habit) === "day" ? habit.limit : null;
    const input = el("input", {
      class: "tape-input",
      type: "number",
      min: 0,
      step: "any",
      inputMode: "decimal",
      value: value || "",
      placeholder: "0",
      "aria-label": t("amountOf", { name: habitName(habit) }),
      "data-focus-key": `${habit.id}:amount`,
      onchange: () => setLog(habit, day, Number(input.value) || 0),
      onkeydown: (e) => e.key === "Enter" && input.blur(),
    });
    return el("label", { class: `tape item-tape${tone}` }, [input, of == null ? null : el("span", { class: "tape-of", textContent: `/${num(of)}` })]);
  }
  const text = t(`tape_${state}`) + (value > 1 ? ` ×${value}` : "");
  return el("button", {
    type: "button",
    class: `tape item-tape${tone}`,
    "aria-label": `${text}, ${habitName(habit)}`,
    "aria-pressed": String(state === "slipped" || state === "done"),
    title: t(TAPE_TITLES[state]),
    "data-focus-key": `${habit.id}:tape`,
    textContent: text,
    onclick: () => setLog(habit, day, value ? 0 : 1),
  });
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const timerLabel = () => t("stopTimer", { time: clock(Date.now() - ui.timer.at) });

function saveTimer(timer) {
  ui.timer = timer;
  write(local, TIMER_KEY, timer ? JSON.stringify(timer) : null);
}

// Logged on the day it started. Read again first: another tab may have stopped or replaced it.
function stopTimer() {
  const timer = loadTimer();
  saveTimer(null);
  const habit = timer && habits().find((h) => h.id === timer.id);
  if (!habit) return render();
  const minutes = timerMinutes(timer.at, Date.now());
  const rule = habitAt(habit, timer.day);
  if (isTracked(rule)) return addSession(habit, timer.day, minutes);
  // Tracking was turned off while it ran: it was one session.
  const step = rule.type === "weekly" || rule.type === "monthly" ? 1 : minutes;
  setLog(habit, timer.day, entry(data(), habit.id, timer.day) + step);
}

function timerButton(habit) {
  const running = ui.timer?.id === habit.id;
  return el("button", {
    type: "button",
    class: "btn",
    "data-timer": running ? "on" : null,
    "data-focus-key": `${habit.id}:timer`,
    textContent: running ? timerLabel() : t("start"),
    onclick: () => {
      stopTimer();
      if (running) return;
      saveTimer({ id: habit.id, at: Date.now(), day: today() });
      render();
    },
  });
}

const noteKey = (habit) => `${habit.id}:note`;

function openNote(habit, day) {
  ui.noteOpen = `${habit.id}:${day}`;
  ui.focus = noteKey(habit);
  render();
}

// Shown once there is a note, or while one is being started.
function noteField(habit, day) {
  const text = note(data(), habit.id, day);
  if (!text && ui.noteOpen !== `${habit.id}:${day}`) return null;
  const save = (v, opts) => store.commit({ t: "note", date: day, id: habit.id, v }, opts);
  const input = el("input", {
    class: "title-input note-input",
    value: text,
    maxLength: 500,
    placeholder: t("notePlaceholder"),
    "aria-label": t("noteFor", { name: habitName(habit) }),
    "data-focus-key": noteKey(habit),
    oninput: () => save(input.value, { quiet: true }),
    onchange: () => {
      if (input.value.trim()) return;
      ui.noteOpen = null;
      save("");
    },
    onkeydown: (e) => e.key === "Enter" && input.blur(),
  });
  return input;
}

function offMark(d, habit, day) {
  if (isSkipped(d, habit.id, day)) return t("skipped");
  return t(isOnBreak(d, habit, day) ? "onBreak" : "notScheduled");
}

function todayRow(habit, day) {
  const d = data();
  const value = entry(d, habit.id, day);
  const s = streakOf(habit);
  const rule = habitAt(habit, day);
  const marks = [habit.time ? mark(habit.time) : null, mark(habitStreakText(habit, s), s.current ? "green" : null)];
  if (s.best > s.current) marks.push(mark(t("best", { units: units(s.best, s.unit) })));
  if (rule.type === "weekly" || rule.type === "monthly") {
    marks.push(mark(t(rule.type === "weekly" ? "thisWeek" : "thisMonth", { count: periodCount(d, habit, day), target: periodTarget(d, habit, day) })));
  }
  if (limited(rule) && periodOf(rule) !== "day") {
    const used = periodCount(d, habit, day);
    marks.push(mark(t(periodOf(rule) === "week" ? "usedThisWeek" : "usedThisMonth", { count: num(used), limit: num(rule.limit) }), overOn(d, rule, day) ? "red" : null));
  }
  if (isTracked(rule)) marks.push(...sessionMarks(habit, rule, day));
  if ((isAmount(rule) || limited(rule)) && unitOf(rule)) marks.push(mark(unitOf(rule)));
  const linkedTasks = data().tasks.filter((x) => x.habitId === habit.id && !x.done && !isUpcoming(x, today())).length;
  if (linkedTasks) marks.push(el("a", { class: "mark", href: "#tasks", textContent: t("linkedTasks", { count: linkedTasks }) }));
  const dayOff = isOff(d, habit, day);
  if (!value && dayOff) marks.push(mark(offMark(d, habit, day)));
  const links = [];
  if (isSkipped(d, habit.id, day)) links.push(textButton(t("undoSkip"), () => setSkip(habit, day, false), { small: true }));
  else if (canSchedule(rule) && !isDone(rule, value) && !dayOff) links.push(textButton(t("skip"), () => setSkip(habit, day, true), { small: true }));

  const noteInput = noteField(habit, day);
  if (!noteInput) links.push(textButton(t("addNote"), () => openNote(habit, day), { small: true }));

  const actions = [];
  // Times logged without amounts, by an older version or before tracking began, stay countable by hand.
  const countedByHand = isTracked(rule) && value > 0 && !sessionsOn(d, habit.id, day).length;
  const withSessions = isTracked(rule) && !countedByHand;
  if (countedByHand) marks.push(mark(t("loggedUntimed")));
  if (rule.type === "timer") {
    if (day === today()) actions.push(timerButton(habit));
  } else if (!withSessions && (rule.type === "amount" || rule.type === "weekly" || rule.type === "monthly" || limited(rule))) {
    actions.push(
      iconButton("minus", t("oneLess"), () => setLog(habit, day, Math.max(0, value - 1)), { disabled: !value }),
      iconButton("plus", t("oneMore"), () => setLog(habit, day, value + 1)),
    );
  }
  return itemRow({
    id: habit.id,
    tape: withSessions ? sessionTape(habit, rule, day) : todayTape(rule, day, value),
    body: [
      el("p", { class: "item-title", textContent: habitName(habit) }),
      el("p", { class: "item-marks" }, marks),
      withSessions ? el("div", { class: "row session-row" }, sessionInput(habit, rule, day)) : null,
      noteInput,
      links.length ? el("p", { class: "item-links" }, links) : null,
    ],
    side: actions.length ? el("div", { class: "item-actions" }, actions) : null,
  });
}

const amountText = (rule, v) => `${num(v)} ${unitOf(rule)}`.trim();
const limited = (rule) => rule.type === "avoid" && rule.limit > 0;
const limitText = (habit) => (limited(habit) ? t("atMost", { amount: amountText(habit, habit.limit), per: t(`limitPer_${periodOf(habit)}`) }) : t("noneAllowed"));

// A measure's name and unit; the main one is the session's time or amount, a ratio is one measure per another.
function measureLabel(habit, def) {
  if (def.id === "main") return { name: t(habit.track === "time" ? "measureTime" : "measureAmount"), unit: unitOf(habit) };
  if (def.id === "ratio") {
    const [a, b] = [def.of, def.per].map((id) => measureLabel(habit, measureDefs(habit).find((x) => x.id === id) ?? { id: "main" }));
    return { name: t("ratioName", { of: a.name, per: b.name }), unit: a.unit && b.unit ? `${a.unit}/${b.unit}` : "" };
  }
  return { name: def.name?.trim() || t("untitledMeasure"), unit: def.unit?.trim() ?? "" };
}

// Small ratios such as 0.15 km a minute need two decimals to show any change.
const measureNum = (v) => formatter(Intl.NumberFormat, { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 1 }).format(v);
const measureText = (habit, def, v) => (v == null ? "–" : `${measureNum(v)} ${measureLabel(habit, def).unit}`.trim());

function sessionText(habit, rule, item) {
  const extra = (habit.measures ?? []).filter((m) => measureOf(item, m.id) != null).map((m) => measureText(habit, m, measureOf(item, m.id)));
  return [amountText(rule, item.v), ...extra].join(" · ");
}

// Each session logged that day; a short one shows it did not reach the minimum. With other measures a session
// opens to be edited, else it is removed.
function sessionMarks(habit, rule, day) {
  const editable = Boolean(habit.measures?.length);
  return sessionItems(data(), habit.id, day).map((item, i) => {
    const text = sessionText(habit, rule, item);
    const short = rule.combine === "separate" && item.v < (rule.minimum || 0);
    const editing = ui.sessionEdit?.id === habit.id && ui.sessionEdit.date === day && ui.sessionEdit.index === i;
    const label = t(editable ? "editSession" : "removeSession", { amount: text });
    return el("button", {
      type: "button",
      class: `chip chip-small${short ? " is-short" : ""}`,
      "aria-label": label,
      "aria-pressed": editable ? String(editing) : null,
      title: short ? t("belowMinimum") : label,
      "data-focus-key": `${habit.id}:session${i}`,
      onclick: () => {
        if (!editable) return removeSession(habit, day, i);
        ui.sessionEdit = editing ? null : { id: habit.id, date: day, index: i };
        ui.focus = `${habit.id}:session`;
        render();
      },
    }, [el("span", { textContent: text }), editable ? null : icon("x")]);
  });
}

function sessionTape(habit, rule, day) {
  const count = timesOn(data(), rule, day);
  const state = count ? "done" : "todo";
  const tone = TAPE_TONES[state] + (state === "done" && ui.popped === habit.id ? " is-popping" : "");
  return el("span", { class: `tape item-tape${tone}`, textContent: t(`tape_${state}`) + (count > 1 ? ` ×${count}` : "") });
}

function sessionInput(habit, rule, day) {
  const edit = ui.sessionEdit?.id === habit.id && ui.sessionEdit.date === day ? ui.sessionEdit : null;
  const item = edit ? sessionItems(data(), habit.id, day)[edit.index] : null;
  if (edit && !item) ui.sessionEdit = null;
  const measures = habit.measures ?? [];
  const field = (key, value, label, placeholder) => el("input", {
    type: "number",
    class: "num-input",
    min: 0,
    step: "any",
    inputMode: "decimal",
    value: value ?? "",
    placeholder,
    "aria-label": label,
    "data-focus-key": key,
    onkeydown: (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      save();
    },
  });
  const main = field(`${habit.id}:session`, item?.v, t("sessionAmountFor", { name: habitName(habit) }), unitOf(rule) || "0");
  // `list` is read-only as a property.
  if (rule.track === "time") main.setAttribute("list", "quickMinutes");
  const extras = measures.map((m) => {
    const { name, unit } = measureLabel(habit, m);
    return [m, field(`${habit.id}:m:${m.id}`, item && measureOf(item, m.id), t("measureFor", { measure: name, name: habitName(habit) }), unit || name)];
  });
  const values = () => Object.fromEntries(extras.filter(([, input]) => input.value !== "" && Number(input.value) >= 0).map(([m, input]) => [m.id, Number(input.value)]));
  const save = () => {
    const amount = Number(main.value);
    if (!Number.isFinite(amount) || amount <= 0) return;
    ui.focus = `${habit.id}:session`;
    if (!item) return addSession(habit, day, amount, values());
    const list = [...rawSessions(habit, day)];
    const old = list[edit.index];
    // Fields and measures this version does not show stay as they were.
    list[edit.index] = typeof old === "object" ? { ...old, v: amount, m: { ...Object.fromEntries(Object.entries(old.m).filter(([id]) => !measures.some((m) => m.id === id))), ...values() } } : sessionOf(amount, values());
    ui.sessionEdit = null;
    setSessions(habit, day, list);
  };
  const close = () => {
    ui.sessionEdit = null;
    render();
  };
  const labelledField = (name, input) => (measures.length ? labelled(name, input, "", "session-field") : input);
  const inputs = [labelledField(measureLabel(habit, { id: "main" }).name, main), ...extras.map(([m, input]) => labelledField(measureLabel(habit, m).name, input))];
  if (item) {
    return [
      ...inputs,
      el("button", { type: "button", class: "btn", textContent: t("save"), onclick: save }),
      textButton(t("removeOne"), () => {
        ui.sessionEdit = null;
        removeSession(habit, day, edit.index);
      }, { small: true, danger: true }),
      textButton(t("cancel"), close, { small: true }),
    ];
  }
  return [
    ...inputs,
    iconButton("plus", t("addSession"), save, { "data-focus-key": `${habit.id}:addSession` }),
    rule.track === "time" && day === today() ? timerButton(habit) : null,
  ];
}

function groupLane(name, list, day) {
  const d = data();
  const done = list.filter((h) => doneOn(d, habitAt(h, day), day)).length;
  // A tracked habit is done by a session long enough, which marking it can't give.
  const todo = list.filter((h) => habitAt(h, day).type === "check" && !isTracked(habitAt(h, day)) && !entry(d, h.id, day));
  const log = (v) => todo.map((h) => ({ t: "log", date: day, id: h.id, v }));
  const doAll = () => {
    const record = commitWithRecords(todo, day, () => commitAll(log(1)));
    toast([t("markedDone", { count: todo.length }), record].filter(Boolean).join(" · "), { action: t("undo"), onAction: () => commitAll(log(0)) });
  };
  return completed(lane("green", name, {
    count: t("doneCount", { done, total: list.length }),
    tools: todo.length > 1 ? [textButton(t("doAll"), doAll, { small: true })] : [],
    rows: list.map((h) => todayRow(h, day)),
  }), list, done);
}

function completed(section, list, done) {
  if (list.length && done === list.length && list.some((h) => h.id === ui.popped)) section.classList.add("just-completed");
  return section;
}

function startRow(own, hint = null) {
  return el("div", { class: "item onboarding" }, [
    hint ? el("p", { class: "hint", textContent: hint }) : null,
    el("p", {}, [`${t("startWith")} `, el("button", { type: "button", class: "btn-text btn-inline", textContent: t("createOwn"), onclick: own }), "."]),
    el("div", { class: "chips" }, TEMPLATES.map((x) => el("button", { type: "button", class: "chip", onclick: () => addHabit(x) }, [icon("plus"), el("span", { textContent: t(`tpl_${x.key}`) })]))),
  ]);
}

// A row of toggle buttons, as for weekdays or a 1 to 5 scale.
function toggleRow(label, items) {
  return el("span", { class: "days", role: "group", "aria-label": label }, items.map((item) =>
    el("button", {
      type: "button",
      class: "day",
      "aria-pressed": String(item.on),
      "aria-label": item.label,
      title: item.label,
      "data-focus-key": item.key,
      textContent: item.text,
      onclick: item.pick,
    })));
}

const moodText = (m) => t(`mood_${m}`);
const energyText = (m) => t("energyLevel", { level: m });

// Mood and energy, asked first; once both are answered they fold into one line until edited.
function checkInRow(day) {
  const current = data().days?.[day] ?? {};
  const editing = ui.checkInEdit === day;
  const answered = Boolean(current.mood && current.energy);
  const edit = () => {
    ui.checkInEdit = day;
    ui.focus = `day:mood${current.mood}`;
    render();
  };
  if (answered && !editing) {
    return el("article", { class: "item check-in is-folded" }, [
      el("div", { class: "item-meta" }, [
        el("span", { class: "meta-label", textContent: t("checkIn") }),
        mark(moodText(current.mood)),
        mark(energyText(current.energy)),
        el("button", { type: "button", class: "btn-text btn-small", "data-focus-key": "day:checkInEdit", onclick: edit }, [el("span", { textContent: t("edit") })]),
      ]),
    ]);
  }
  const pick = (field, m) => {
    const next = { ...current, [field]: current[field] === m ? 0 : m };
    if (!editing && next.mood && next.energy) ui.focus = "day:checkInEdit";
    store.commit({ t: "day", date: day, patch: { [field]: next[field] } });
  };
  const scale = (field, label) => toggleRow(t(field), MOODS.map((m) => ({
    on: current[field] === m,
    label: label(m),
    key: `day:${field}${m}`,
    text: String(m),
    pick: () => pick(field, m),
  })));
  const done = () => {
    ui.checkInEdit = null;
    ui.focus = "day:checkInEdit";
    render();
  };
  return el("article", { class: "item check-in" }, [
    el("p", { class: "item-title", textContent: t(day === today() ? "checkInToday" : "checkInDay") }),
    el("div", { class: "item-meta" }, [
      el("span", { class: "meta-label", textContent: t("mood") }),
      scale("mood", moodText),
      current.mood ? mark(moodText(current.mood)) : null,
    ]),
    el("div", { class: "item-meta" }, [
      el("span", { class: "meta-label", textContent: t("energy") }),
      scale("energy", energyText),
    ]),
    editing && answered ? el("div", { class: "row" }, [textButton(t("done"), done, { small: true })]) : null,
  ]);
}

function dayLane(day) {
  const current = data().days?.[day] ?? {};
  const set = (patch, opts) => store.commit({ t: "day", date: day, patch }, opts);
  const text = el("input", {
    class: "title-input note-input",
    value: current.note ?? "",
    maxLength: 1000,
    placeholder: t("dayNotePlaceholder"),
    "aria-label": t("dayNote"),
    "data-focus-key": "day:note",
    oninput: () => set({ note: text.value }, { quiet: true }),
    onkeydown: (e) => e.key === "Enter" && text.blur(),
  });
  const event = el("input", {
    class: "title-input note-input",
    value: current.event ?? "",
    maxLength: 60,
    placeholder: t("eventPlaceholder"),
    "aria-label": t("dayEvent"),
    "data-focus-key": "day:event",
    oninput: () => set({ event: event.value }, { quiet: true }),
    onchange: () => render(),
    onkeydown: (e) => e.key === "Enter" && event.blur(),
  });
  return lane("purple", t("dayLog"), {
    rows: [
      checkInRow(day),
      el("article", { class: "item" }, [
        dayTags(day, current, set),
        text,
        labelled(t("dayEvent"), event),
      ]),
    ],
  });
}

function newTag(name) {
  const tag = { id: uid(), name: name.trim() };
  store.commit({ t: "tag", tag }, { quiet: true });
  return tag;
}

// Tags picked for the day, and a field to make a new one that the day then carries.
function dayTags(day, current, set) {
  const on = current.tags ?? [];
  const toggle = (id) => set({ tags: on.includes(id) ? on.filter((x) => x !== id) : [...on, id] });
  const chips = tagsOf().map((tag) => el("button", {
    type: "button",
    class: "chip",
    "aria-pressed": String(on.includes(tag.id)),
    "data-focus-key": `day:tag:${tag.id}`,
    textContent: tagName(tag),
    onclick: () => toggle(tag.id),
  }));
  const close = () => {
    ui.tagDraft = null;
    render();
  };
  const save = () => {
    const name = ui.tagDraft.trim();
    if (!name) return close();
    ui.tagDraft = null;
    const tag = tagsOf().find((x) => x.name.trim().toLowerCase() === name.toLowerCase()) ?? newTag(name);
    ui.focus = `day:tag:${tag.id}`;
    if (on.includes(tag.id)) render();
    else set({ tags: [...on, tag.id] });
  };
  let extra;
  if (ui.tagDraft != null) {
    const input = el("input", {
      class: "unit-input",
      value: ui.tagDraft,
      maxLength: 40,
      placeholder: t("tagPlaceholder"),
      "aria-label": t("tagName"),
      "data-focus-key": "day:newTag",
      oninput: () => {
        ui.tagDraft = input.value;
      },
      onkeydown: (e) => {
        if (e.key === "Escape") close();
        if (e.key !== "Enter") return;
        // Focus moves to the new tag, which the same Enter would otherwise press.
        e.preventDefault();
        save();
      },
    });
    extra = el("span", { class: "meta-group" }, [
      input,
      el("button", { type: "button", class: "btn", textContent: t("addTag"), onclick: save }),
      textButton(t("cancel"), close, { small: true }),
    ]);
  } else {
    extra = textButton(t("newTag"), () => {
      ui.tagDraft = "";
      ui.focus = "day:newTag";
      render();
    }, { small: true, plus: true });
  }
  return el("div", { class: "item-meta" }, [
    el("span", { class: "meta-label", textContent: t("tags") }),
    el("div", { class: "chips", role: "group", "aria-label": t("tags") }, [...chips, extra]),
  ]);
}

// Dated tasks already started, kept for the rest of the day once checked off.
function dueLane(day) {
  const now = today();
  if (day !== now) return null;
  const { open, done } = sortTasks(data().tasks.filter((x) => (x.due || x.from) && (!x.done || x.done === now)), now);
  if (!open.length && !done.length) return null;
  return lane("blue", t("tasksDue"), {
    count: t("doneCount", { done: done.length, total: open.length + done.length }),
    rows: [...open, ...done].map(dueRow),
  });
}

function emptyToday(groups, started) {
  if (groups.length) return null;
  return t(started.length ? "allOff" : "noneStarted");
}

// The heading opens the browser's date picker; the field itself stays out of sight and out of the tab order.
function dayHeading(day, go) {
  const now = today();
  const title = day === now ? t("today") : fmtDay(day);
  const picker = el("input", {
    type: "date",
    class: "date-shadow",
    value: day,
    max: now,
    tabIndex: -1,
    "aria-hidden": "true",
    onchange: () => picker.value && go(picker.value > now ? now : picker.value),
  });
  const open = () => {
    try {
      picker.showPicker();
    } catch {
      picker.click();
    }
  };
  return el("span", { class: "date-jump" }, [
    el("button", { type: "button", class: "lane-title-btn", "aria-label": `${title}, ${t("pickDay")}`, "data-focus-key": "today:pick", onclick: open }, [title]),
    picker,
  ]);
}

// Last week at a glance, on Today until dismissed or the week after starts.
function weeklySummary() {
  if (ui.day !== today()) return null;
  const week = weekStart(today());
  if (read(local, SUMMARY_KEY) === week) return null;
  const s = rememberAll("summary", week, () => weekSummary(data(), factsOf(), today()));
  if (!s) return null;
  const last = s.range;
  const close = () => {
    write(local, SUMMARY_KEY, week);
    render();
  };
  const open = () => {
    Object.assign(ui.period, { unit: "week", back: 1, compare: "previous", group: "", details: null });
    ui.progressTab = "overview";
    write(local, PROGRESS_TAB_KEY, "overview");
    write(local, SUMMARY_KEY, week);
    location.hash = "#progress/overview";
  };
  const topTag = s.topTag && tagsOf().find((x) => x.id === s.topTag.id);
  return lane("blue", t("weekSummary"), {
    count: spanText(last.from, last.to),
    rows: [el("article", { class: "item" }, [
      el("p", { class: "item-title", textContent: t("weekSummaryRate", { rate: percent(s.now.rate) }) }),
      el("p", { class: "item-marks" }, [
        deltaMark("rate", s.now.rate, s.before.rate),
        s.before.rate != null ? mark(t("vsValue", { value: percent(s.before.rate) })) : null,
        mark(`${t("kpi_perfectDays")}: ${num(s.now.perfectDays)}`),
        s.best ? mark(t("weekBest", { habit: habitName(s.best.habit), rate: percent(s.best.rate) }), "green") : null,
        s.worst ? mark(t("weekWorst", { habit: habitName(s.worst.habit), rate: percent(s.worst.rate) }), "red") : null,
        s.now.mood != null ? mark(`${t("mood")}: ${num(tenth(s.now.mood))}`) : null,
        topTag ? mark(`${tagName(topTag)} · ${t("taggedDays", { count: s.topTag.count })}`, "yellow") : null,
        ...s.events.map((e) => mark(e, "blue")),
      ]),
      el("div", { class: "row" }, [textButton(t("weekSummaryOpen"), open, { small: true }), textButton(t("dismiss"), close, { small: true })]),
    ])],
  });
}

function todayView() {
  const day = ui.day;
  const now = today();
  const started = byTime(activeHabits().filter((h) => h.start <= day));
  // A day off still lists the habit, apart, so it can be logged anyway; logging moves it back.
  const offHabits = started.filter((h) => !entry(data(), h.id, day) && !sessionsOn(data(), h.id, day).length && isOff(data(), h, day));
  const due = started.filter((h) => !offHabits.includes(h));
  const done = due.filter((h) => doneOn(data(), habitAt(h, day), day)).length;
  const groups = [...new Set(due.map(groupOf).filter(Boolean))];
  const go = (to) => {
    ui.day = to;
    render();
  };
  const own = () => {
    startDraft("today");
    location.hash = "#habits";
  };
  const rows = due.filter((h) => !groupOf(h)).map((h) => todayRow(h, day));
  const empty = rows.length ? null : emptyToday(groups, started);
  return [
    completed(lane("green", dayHeading(day, go), {
      count: due.length ? t("doneCount", { done, total: due.length }) : "",
      tools: [
        day !== now ? textButton(t("backToday"), () => go(now), { small: true }) : null,
        iconButton("left", t("prevDay"), () => go(addDays(day, -1))),
        iconButton("right", t("nextDay"), () => go(addDays(day, 1)), { disabled: day >= now }),
      ],
      rows: activeHabits().length ? [...rows, empty ? el("p", { class: "lane-empty", textContent: empty }) : null].filter(Boolean) : [startRow(own)],
    }), due, done),
    activeHabits().length ? weeklySummary() : null,
    ...groups.map((name) => groupLane(name, due.filter((h) => groupOf(h) === name), day)),
    offHabits.length ? lane("muted", t("dayOff"), { count: t("habits", { count: offHabits.length }), rows: offHabits.map((h) => todayRow(h, day)) }) : null,
    el("datalist", { id: "quickMinutes" }, QUICK_MINUTES.map((m) => el("option", { value: m }))),
    dueLane(day),
    activeHabits().length ? dayLane(day) : null,
  ];
}

function goalRow(goal, habit) {
  const p = goalProgress(data(), goal, habit, today());
  const gap = Math.max(1, Math.round(Math.abs(p.diff)));
  const tone = { done: " is-done", ahead: " is-done", behind: " is-behind", missed: " is-slip" }[p.status];
  const status = {
    done: mark(t("reached"), "green"),
    missed: mark(t("missed"), "red"),
    ahead: mark(p.diff >= 0.5 ? t("onPaceAhead", { count: gap }) : t("onPace"), "green"),
    behind: mark(t("behind", { count: gap, perDay: num(Math.ceil(p.perDay * 10) / 10) }), "yellow"),
  }[p.status];
  const title = t("goalTitle", {
    habit: habitName(habit),
    target: num(goal.target),
    unit: goalUnit(habit),
    date: fmtDay(goal.deadline, { month: "short", day: "numeric", year: "numeric" }),
  });
  const open = p.status === "ahead" || p.status === "behind";
  const pct = Math.floor(p.pct * 100);
  return itemRow({
    id: goal.id,
    tape: el("span", { class: `tape item-tape${tone}`, textContent: `${pct}%` }),
    body: [
      el("p", { class: "item-title", textContent: title }),
      el("div", { class: "bar", role: "progressbar", "aria-label": title, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct }, [
        el("span", { class: "bar-fill", style: `width:${p.pct * 100}%` }),
        open ? el("span", { class: "bar-pace", style: `left:${p.expectedPct * 100}%`, title: t("pace") }) : null,
      ]),
      el("p", { class: "item-marks" }, [
        mark(t("ofTarget", { done: num(p.done), target: num(goal.target) })),
        open ? mark(t("daysLeft", { count: p.daysLeft })) : null,
        status,
        open ? mark(p.eta ? t("etaOn", { date: fmtDay(p.eta, longDay) }) : t("etaNone"), p.eta && p.eta <= goal.deadline ? null : "red") : null,
      ]),
    ],
    side: el("div", { class: "item-x" }, [iconButton("x", t("removeGoal"), () => undoable(t("goalRemoved"), [{ t: "delGoal", id: goal.id }], () => store.commit({ t: "goal", goal })))]),
  });
}

const GOAL_KINDS = ["total", "rate", "beat"];

function goalForm(choices) {
  const draft = ui.goalDraft;
  const total = draft.kind === "total";
  const known = choices.some((h) => h.id === draft.habitId) || (!total && draft.habitId === ALL_HABITS);
  if (!known) draft.habitId = choices[0].id;
  const habit = choices.find((h) => h.id === draft.habitId);
  const rerender = (patch) => {
    Object.assign(draft, patch);
    render();
  };
  const kind = pillSelect(t("goalKind"), "goal:kind", draft.kind, GOAL_KINDS.map((k) => [k, t(`goalKind_${k}`)]), (v) => rerender({ kind: v }));
  const habitSelect = pillSelect(t("habit"), "goal:habit", draft.habitId, [...(total ? [] : [[ALL_HABITS, t("allHabits")]]), ...choices.map((h) => [h.id, habitName(h)])], (v) => rerender({ habitId: v }));
  const unit = pillSelect(t("goalEvery"), "goal:unit", draft.unit, GOAL_UNITS.map((u) => [u, t(`goalUnit_${u}`)]), (v) => rerender({ unit: v }));
  const number = (field, label, attrs) => {
    const input = el("input", {
      type: "number",
      class: "num-input",
      step: "any",
      inputMode: "decimal",
      value: draft[field],
      "aria-label": label,
      "data-focus-key": `goal:${field}`,
      ...attrs,
      oninput: () => {
        draft[field] = input.value;
      },
    });
    return input;
  };
  const deadline = el("input", {
    type: "date",
    value: draft.deadline,
    min: today(),
    "aria-label": t("deadline"),
    "data-focus-key": "goal:deadline",
    oninput: () => {
      draft.deadline = deadline.value;
    },
  });
  const add = () => {
    let goal;
    if (total) {
      const value = Number(draft.target);
      if (!(value > 0) || !draft.deadline || draft.deadline < today()) return;
      goal = { id: uid(), habitId: draft.habitId, target: value, start: today(), deadline: draft.deadline };
    } else {
      const pct = Number(draft.pct);
      if (draft.kind === "rate" && !(pct > 0 && pct <= 100)) return;
      goal = { id: uid(), kind: draft.kind, habitId: draft.habitId, unit: draft.unit, ...(draft.kind === "rate" ? { target: pct / 100 } : {}) };
    }
    ui.goalDraft = null;
    store.commit({ t: "goal", goal });
  };
  const cancel = () => {
    ui.goalDraft = null;
    render();
  };
  const fields = total
    ? [
      el("span", { class: "meta-group" }, [number("target", t("target"), { min: 1 }), el("span", { class: "meta-label", textContent: goalUnit(habit) })]),
      el("span", { class: "meta-group" }, [el("span", { class: "meta-label", textContent: t("by") }), deadline]),
    ]
    : [
      draft.kind === "rate" ? el("span", { class: "meta-group" }, [number("pct", t("targetRate"), { min: 1, max: 100 }), el("span", { class: "meta-label", textContent: "%" })]) : null,
      unit,
    ];
  return el("div", { class: "item" }, [
    el("div", { class: "item-meta" }, [
      kind,
      habitSelect,
      ...fields,
      el("span", { class: "meta-group" }, [
        el("button", { type: "button", class: "btn", textContent: t("addGoal"), onclick: add }),
        textButton(t("cancel"), cancel, { small: true }),
      ]),
    ]),
  ]);
}

const goalScope = (goal) => (goal.habitId === ALL_HABITS ? t("allHabits") : habitName(habits().find((h) => h.id === goal.habitId)));

function goalFacts(goal) {
  const facts = factsOf().filter((f) => !f.habit.archived);
  return goal.habitId === ALL_HABITS ? facts : facts.filter((f) => f.habit.id === goal.habitId);
}

// A rate to keep each week or month, or the last one to beat: the running period so far, where it is heading,
// and how the last whole ones went.
function periodGoalRow(goal) {
  const g = rememberAll(`goal:${goal.id}`, JSON.stringify([goal]), () => periodGoal(data(), goalFacts(goal), goal, today()));
  const beat = goal.kind === "beat";
  const title = t(beat ? "goalBeatTitle" : "goalRateTitle", { scope: goalScope(goal), rate: percent(goal.target), unit: t(`goalUnit_${goal.unit}`), last: t(`goalLast_${goal.unit}`) });
  const pct = g.rate == null ? 0 : Math.round(g.rate * 100);
  const tone = { ahead: " is-done", behind: " is-behind", empty: "", noBar: "" }[g.status];
  const status = {
    ahead: mark(t("goalOnTrack"), "green"),
    behind: mark(t("goalBehind"), "yellow"),
    empty: mark(t("goalNothingDue")),
    noBar: mark(t(`goalNoBar_${goal.unit}`)),
  }[g.status];
  return itemRow({
    id: goal.id,
    tape: el("span", { class: `tape item-tape${tone}`, textContent: g.rate == null ? "–" : `${pct}%` }),
    body: [
      el("p", { class: "item-title", textContent: title }),
      el("div", { class: "bar", role: "progressbar", "aria-label": title, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct }, [
        el("span", { class: "bar-fill", style: `width:${pct}%` }),
        g.bar != null ? el("span", { class: "bar-pace", style: `left:${g.bar * 100}%`, title: t("goalBar") }) : null,
      ]),
      el("p", { class: "item-marks" }, [
        mark(t(`goalSoFar_${goal.unit}`, { rate: percent(g.rate) })),
        g.projected != null && g.rate != null ? mark(t("projectedRate", { rate: percent(g.projected) })) : null,
        beat && g.bar != null ? mark(t(`goalLastWas_${goal.unit}`, { rate: percent(g.bar) })) : null,
        beat && g.sameDaysBefore != null && g.rate != null ? deltaMark("rate", g.rate, g.sameDaysBefore) : null,
        status,
        g.of > 1 ? mark(t(`goalHistory_${goal.unit}`, { met: g.met, count: g.of })) : null,
        g.of === 1 ? mark(t(`${g.met ? "goalLastMet" : "goalLastMissed"}_${goal.unit}`)) : null,
      ]),
    ],
    side: el("div", { class: "item-x" }, [iconButton("x", t("removeGoal"), () => undoable(t("goalRemoved"), [{ t: "delGoal", id: goal.id }], () => store.commit({ t: "goal", goal })))]),
  });
}

const stat = (label, value) => el("div", { class: "stat" }, [el("dt", { textContent: label }), el("dd", { textContent: value })]);

function cellText(habit, value, lvl, list = []) {
  if (lvl === "off") return t("cell_off");
  if (isTracked(habit) && list.length) return t("cell_sessions", { count: list.length, total: amountText(habit, list.reduce((a, b) => a + b, 0)) });
  if (isAmount(habit)) return t("cell_amount", { value: num(value), target: num(habit.target || 1) });
  if (habit.type === "avoid") return t(lvl < 0 ? "cell_slipped" : "cell_clean") + (value && limited(habit) ? ` · ${amountText(habit, value)}` : "");
  return t(value ? "cell_done" : "cell_missed") + (value > 1 ? ` ×${value}` : "");
}

function heatmap(habit) {
  const d = data();
  const now = today();
  const first = addDays(weekStart(now), -7 * (HEATMAP_WEEKS - 1));
  const levels = recentLevels(d, habit, now, HEATMAP_WEEKS);
  const cells = levels.map((_, i) => {
    const date = addDays(first, i);
    const level = date > now ? null : levels[i] ?? "before";
    const text = level == null || level === "before" ? "" : `${fmtDay(date)}: ${cellText(habitAt(habit, date), entry(d, habit.id, date), level, sessionsOn(d, habit.id, date))}`;
    return { level, text };
  });
  return heatmapGrid(cells, { label: t("heatmapLabel", { name: habitName(habit) }), hint: t("heatmapHint") });
}

const legend = () => heatmapLegend({ less: t("legendLess"), more: t("legendMore"), slip: t("legendSlip"), off: t("legendOff") });

function weekdayBars(habit) {
  const rates = remember(habit, "weekdayBars", () => weekdayPattern(data(), habit, today()));
  if (rates.every((r) => r == null)) return null;
  return el("div", { class: "weekday-bars", role: "img", "aria-label": t("byWeekday"), title: t("byWeekday") }, rates.map((r, i) =>
    el("span", { class: "weekday-bar", title: `${weekdayName(i, "long")}: ${percent(r)}` }, [
      el("span", { class: "weekday-track" }, [el("span", { class: "weekday-fill", style: `height:${Math.round((r ?? 0) * 100)}%` })]),
      el("span", { class: "weekday-label", textContent: weekdayName(i, "narrow") }),
    ])));
}

function download(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

async function streakCard(habit) {
  const s = streakOf(habit);
  const css = getComputedStyle(document.documentElement);
  const canvas = drawCard({
    name: habitName(habit),
    label: t(habit.type === "avoid" ? "cleanLabel" : "streakLabel"),
    big: units(s.current, s.unit),
    lines: [`${t("bestLabel")}: ${units(s.best, s.unit)}`, `${t("last30")}: ${percent(rateOf(habit, 30))}`],
    cells: recentLevels(data(), habit, today(), CARD_WEEKS),
    footer: t("title"),
    colors: Object.fromEntries(["panel", "ink", "muted", "green", "red"].map((name) => [name, css.getPropertyValue(`--${name}`).trim()])),
  });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;
  const file = new File([blob], "streak.png", { type: "image/png" });
  if (!navigator.canShare?.({ files: [file] })) return download(blob, "streak.png");
  try {
    await navigator.share({ files: [file], title: habitName(habit) });
  } catch {
    /* closed without sharing */
  }
}

const insight = (text) => el("article", { class: "item" }, [el("p", { class: "item-title", textContent: text })]);

const factsOf = () => habits().map((h) => remember(h, "facts", () => habitFacts(data(), h, today()))).filter(Boolean);

const shortDay = { month: "short", day: "numeric" };
const longDay = { month: "short", day: "numeric", year: "numeric" };
const tenth = (v) => Math.round(v * 10) / 10;
// An average can be fractional: `count` picks the plural form and `n` shows it in the language's format.
const countOf = (v) => ({ count: tenth(v), n: num(tenth(v)) });

function spanText(from, to) {
  if (from === to) return fmtDay(from, longDay);
  return `${fmtDay(from, from.slice(0, 4) === to.slice(0, 4) ? shortDay : longDay)} – ${fmtDay(to, longDay)}`;
}

function rangeText(unit, r, whole = r.cut >= r.to) {
  if (!whole) return spanText(r.from, r.cut);
  if (unit === "month") return fmtDay(r.from, { month: "long", year: "numeric" });
  if (unit === "year") return r.from.slice(0, 4);
  if (unit === "day") return fmtDay(r.from, { weekday: "short", ...longDay });
  return spanText(r.from, r.to);
}

function tickText(unit, r) {
  if (unit === "day") return fmtDay(r.from, { weekday: "narrow" });
  if (unit === "month") return fmtDay(r.from, { month: "short" });
  if (unit === "year") return r.from.slice(0, 4);
  return fmtDay(r.from, shortDay);
}

const periodsText = (unit, count) => t(unit === "custom" ? "rangesCount" : unit, { count });

const PERCENT_KPIS = new Set(["rate", "onTime"]);
const SCALE_KPIS = new Set(["mood", "energy"]);

function kpiText(key, v) {
  if (v == null) return "–";
  if (PERCENT_KPIS.has(key)) return percent(v);
  if (RUN_KPIS.has(key)) return units(Math.round(v), "day");
  return num(v);
}

function deltaMark(key, now, before) {
  if (now == null || before == null) return null;
  const diff = PERCENT_KPIS.has(key) ? Math.round((now - before) * 100) : tenth(now - before);
  return signedMark(diff, { wrap: PERCENT_KPIS.has(key) ? (value) => t("pts", { value }) : undefined, higherBetter: !LOWER_BETTER.has(key), format: num });
}

function currentRange() {
  const p = ui.period;
  if (p.unit !== "custom") return rangeFor(p.unit, today(), { back: p.back });
  p.to ??= today();
  p.from ??= addDays(p.to, -29);
  return rangeFor("custom", today(), { from: p.from, to: p.to, back: p.back });
}

const factsIn = (facts, group) => (group ? facts.filter((f) => groupsOf(f.habit).includes(group)) : facts);
const allGroups = () => [...new Set(habits().flatMap(groupsOf))].sort();

function compareLabel(unit, mode, ranges) {
  if (mode === "best") return t("bestWas", { period: rangeText(unit, ranges[0]) });
  if (mode === "average") return t("avgOfLabel", { span: periodsText(unit, ranges.length) });
  return rangeText(unit, ranges[0]);
}

function compared() {
  const p = ui.period;
  if (p.group && !allGroups().includes(p.group)) p.group = "";
  const range = currentRange();
  const key = JSON.stringify([p.unit, p.back, p.compare, p.full, p.from, p.to, p.group, getLanguage()]);
  return rememberAll("compare", key, () => {
    const facts = factsIn(factsOf(), p.group);
    const { before, ranges } = compare(data(), facts, p.unit, range, p.compare, { full: p.full });
    const now = measure(data(), facts, range);
    // Today, set against a whole day, counts what is still open as not done yet.
    if (p.unit === "day" && range.cut === today() && now.pending) now.rate = now.done / (now.due + now.pending);
    return { range, facts, now, before, ranges, label: before ? compareLabel(p.unit, p.compare, ranges) : "" };
  });
}

function shownKpis(now, before) {
  const has = (key) => kpiValue(now, key) != null || (before && kpiValue(before, key) != null);
  return KPIS.filter((key) => {
    if (ui.period.group && GLOBAL_KPIS.has(key)) return false;
    if (key === "slips" || key === "longestClean") return now.rows.some((r) => r.rule.type === "avoid") || now.slips > 0;
    if (SCALE_KPIS.has(key) || key === "onTime") return has(key);
    if (key === "tasksDone" || key === "overdue") return data().tasks.length > 0;
    return true;
  });
}

function kpiTile(key, now, before) {
  const v = kpiValue(now, key);
  const was = before ? kpiValue(before, key) : null;
  return el("button", {
    type: "button",
    class: "kpi",
    "aria-pressed": String(ui.period.kpi === key),
    "data-focus-key": `kpi:${key}`,
    onclick: () => {
      ui.period.kpi = key;
      render();
    },
  }, [
    el("span", { class: "kpi-label", textContent: t(`kpi_${key}`) }),
    el("span", { class: "kpi-value", textContent: kpiText(key, v) }),
    el("span", { class: "kpi-delta" }, [deltaMark(key, v, was), before ? el("span", { class: "kpi-was", textContent: t("vsValue", { value: kpiText(key, was) }) }) : null]),
  ]);
}

function periodTools() {
  const p = ui.period;
  const pick = (unit) => {
    Object.assign(p, { unit, back: 0, details: null });
    if (!comparesFor(unit).includes(p.compare)) p.compare = "previous";
    render();
  };
  return [el("span", { class: "segmented", role: "group", "aria-label": t("periodUnit") }, UNITS.map((unit) =>
    el("button", { type: "button", class: "segment", "aria-pressed": String(p.unit === unit), "data-focus-key": `unit:${unit}`, textContent: t(`unit_${unit}`), onclick: () => pick(unit) })))];
}

function periodNav(range) {
  const p = ui.period;
  const move = (n) => {
    p.back = Math.max(0, p.back + n);
    render();
  };
  return el("div", { class: "period-nav" }, [
    iconButton("left", t("prevPeriod"), () => move(1), { "data-focus-key": "period:prev" }),
    el("p", { class: "period-label", "aria-live": "polite", textContent: rangeText(p.unit, range, true) }),
    iconButton("right", t("nextPeriod"), () => move(-1), { disabled: !p.back, "data-focus-key": "period:next" }),
  ]);
}

function pillSelect(label, key, value, options, onchange) {
  const select = el("select", { class: "pill-select", "aria-label": label, "data-focus-key": key, onchange: () => onchange(select.value) },
    options.map(([v, text]) => el("option", { value: v, textContent: text })));
  select.value = value;
  return select;
}

function compareControls(range) {
  const p = ui.period;
  const set = (patch) => {
    Object.assign(p, patch);
    render();
  };
  const controls = [
    pillSelect(t("compareWith"), "period:compare", p.compare, comparesFor(p.unit).map((m) => [m, t(`cmp_${m}`, { span: periodsText(p.unit, AVERAGE_OF[p.unit]) })]), (v) => set({ compare: v })),
  ];
  const extra = [];
  const setTo = [];
  if (range.cut < range.to) {
    extra.push(pillSelect(t("countBy"), "period:full", p.full ? "full" : "same", [["same", t("sameDays")], ["full", t("wholePeriod")]], (v) => set({ full: v === "full" })));
    if (p.full) setTo.push(t("wholePeriod"));
  }
  const groups = allGroups();
  if (groups.length) {
    extra.push(pillSelect(t("group"), "period:group", p.group, [["", t("allGroups")], ...groups.map((g) => [g, g])], (v) => set({ group: v, details: null })));
    if (p.group) setTo.push(p.group);
  }
  if (p.unit === "custom") {
    const date = (field, label) => {
      const input = el("input", {
        type: "date",
        value: p[field],
        min: MIN_DATE,
        max: today(),
        "aria-label": label,
        "data-focus-key": `period:${field}`,
        onchange: () => {
          if (!input.value || input.value < MIN_DATE) return;
          p[field] = input.value;
          if (p.to < p.from) Object.assign(p, field === "from" ? { to: p.from } : { from: p.to });
          set({ back: 0 });
        },
      });
      return input;
    };
    controls.push(el("span", { class: "meta-group" }, [date("from", t("rangeFrom")), el("span", { class: "meta-label", textContent: "–" }), date("to", t("rangeTo"))]));
  }
  extra.push(textButton(t("downloadCsv"), downloadCompareCsv, { small: true }));
  const more = el("details", {
    class: "more-options compare-more",
    open: Boolean(ui.compareMore),
    ontoggle: () => {
      ui.compareMore = more.open;
    },
  }, [
    el("summary", { "data-focus-key": "period:more" }, [el("span", { textContent: t("compareOptions") }), setTo.length ? el("span", { class: "more-set", textContent: setTo.join(" · ") }) : null]),
    el("div", { class: "item-meta" }, extra),
  ]);
  return el("div", { class: "compare-controls" }, [el("div", { class: "item-meta" }, controls), more]);
}

function downloadCompareCsv() {
  const { range, now, before, label } = compared();
  const csv = metricsCsv(before ? [now, before] : [now], habitName, (m) => (m === now ? rangeText(ui.period.unit, range) : label), { global: !ui.period.group });
  download(new Blob([csv], { type: "text/csv" }), `habit-tracker-${range.from}-${range.cut}.csv`);
}

function exportMetrics() {
  const facts = factsOf();
  const ranges = [...pastRanges("month", facts, today()), rangeFor("month", today())];
  const csv = metricsCsv(ranges.map((r) => measure(data(), facts, r)), habitName, (m) => fmtDay(m.from, { month: "long", year: "numeric" }));
  download(new Blob([csv], { type: "text/csv" }), `habit-tracker-metrics-${today()}.csv`);
}

const trendLabel = (unit, r) => ({ short: tickText(unit, r), long: rangeText(unit, r) });

// Days marked with an event, placed on the chart's period that holds them.
function chartNotes(ranges) {
  const events = rememberAll("events", "", () => eventsIn(data(), MIN_DATE, today()));
  const out = [];
  ranges.forEach((r, i) => {
    for (const e of events) if (e.date >= r.from && e.date <= r.cut) out.push({ i, text: `${fmtDay(e.date, shortDay)} · ${e.text}` });
  });
  return out;
}

function trendCharts(range, facts) {
  const p = ui.period;
  const key = JSON.stringify([p.unit, p.back, p.from, p.to, p.group, p.overlay]);
  const { ranges, measures, earlierMeasures } = rememberAll("trend", key, () => {
    const list = rangesWithData(facts, trendRanges(p.unit, range), { keepLast: true });
    return {
      ranges: list,
      measures: list.map((r) => measure(data(), facts, r)),
      earlierMeasures: p.overlay ? yearEarlier(p.unit, list).map((r) => measure(data(), facts, r)) : null,
    };
  });
  const kpi = p.kpi;
  const series = [{ name: t("thisSeries"), tone: "green", values: measures.map((m) => kpiValue(m, kpi)) }];
  if (earlierMeasures) series.push({ name: t("yearBefore"), tone: "muted", values: earlierMeasures.map((m) => kpiValue(m, kpi)) });
  const scale = PERCENT_KPIS.has(kpi) ? { min: 0, max: 1 } : SCALE_KPIS.has(kpi) ? { min: 1, max: 5 } : { min: 0 };
  const labels = ranges.map((r) => trendLabel(p.unit, r));
  const title = t("trendOf", { metric: t(`kpi_${kpi}`), span: periodsText(p.unit, ranges.length) });
  const overlay = el("label", { class: "meta-group check-label" }, [
    el("input", { type: "checkbox", checked: p.overlay, "data-focus-key": "period:overlay", onchange: (e) => {
      p.overlay = e.target.checked;
      render();
    } }),
    el("span", { class: "meta-label", textContent: t("showYearBefore") }),
  ]);
  const out = [el("article", { class: "item" }, [
    el("div", { class: "item-meta" }, [el("p", { class: "chart-title", textContent: title }), overlay]),
    lineChart({ label: title, labels, series, format: (v) => kpiText(kpi, v), ...scale, tableSummary: t("showTable"), notes: chartNotes(ranges) }),
  ])];
  if (!SCALE_KPIS.has(kpi) && !p.group && measures.some((m) => m.mood != null || m.energy != null)) {
    out.push(el("article", { class: "item" }, [
      el("p", { class: "chart-title", textContent: t("moodEnergy") }),
      lineChart({
        label: t("moodEnergy"),
        labels,
        series: [{ name: t("mood"), tone: "mood", values: measures.map((m) => m.mood) }, { name: t("energy"), tone: "energy", values: measures.map((m) => m.energy) }],
        format: num,
        min: 1,
        max: 5,
        tableSummary: t("showTable"),
      }),
    ]));
  }
  return out;
}

function rowFigures(row) {
  if (!row) return { value: null, text: "–" };
  if (row.rule.type === "avoid") return { value: row.slips, text: t("slipsCount", countOf(row.slips)), key: "slips" };
  return { value: row.rate, text: percent(row.rate), key: "rate" };
}

function habitDetails(row, range, facts) {
  const p = ui.period;
  const { habit, rule } = row;
  const avoid = rule.type === "avoid";
  const fact = facts.find((f) => f.habit.id === habit.id);
  const { ranges, measures, extremes, bins } = rememberAll(`habitTrend:${habit.id}`, JSON.stringify([p.unit, p.back, p.from, p.to]), () => {
    const list = rangesWithData([fact], trendRanges(p.unit, range), { keepLast: true });
    return {
      ranges: list,
      measures: list.map((r) => measure(data(), [fact], r)),
      extremes: p.unit === "custom" ? null : habitExtremes(fact, p.unit, range.from),
      bins: isAmount(rule) ? distribution(fact, list[0].from, range.cut) : [],
    };
  });
  // A period ruled by another kind of habit has nothing comparable to plot.
  const values = measures.map((m) => {
    const r = m.rows[0];
    if (!r || (r.rule.type === "avoid") !== avoid) return null;
    return avoid ? r.slips : r.rate;
  });
  const metric = avoid ? t("kpi_slips") : t("kpi_rate");
  const distributionTitle = t("distributionLabel", { span: periodsText(p.unit, ranges.length) });
  const labels = ranges.map((r) => trendLabel(p.unit, r));
  const perSession = isTracked(rule) && measures.some((m) => m.rows[0]?.perSession != null)
    ? lineChart({
      label: t("trendOf", { metric: `${habitName(habit)} · ${t("avgPerSession")}`, span: periodsText(p.unit, ranges.length) }),
      labels,
      series: [{ name: t("avgPerSession"), tone: "blue", values: measures.map((m) => m.rows[0]?.perSession ?? null) }],
      format: (v) => amountText(rule, v),
      tableSummary: t("showTable"),
    })
    : null;
  return el("div", { class: "habit-details" }, [
    lineChart({
      label: t("trendOf", { metric: `${habitName(habit)} · ${metric}`, span: periodsText(p.unit, ranges.length) }),
      labels: ranges.map((r) => trendLabel(p.unit, r)),
      series: [{ name: metric, tone: avoid ? "red" : "green", values }],
      format: avoid ? num : percent,
      ...(avoid ? { min: 0 } : { min: 0, max: 1 }),
      tableSummary: t("showTable"),
      notes: chartNotes(ranges),
    }),
    perSession ? el("p", { class: "chart-title", textContent: t("avgPerSession") }) : null,
    perSession,
    extremes ? el("p", { class: "item-marks" }, [
      mark(t("bestPeriod", { period: rangeText(p.unit, extremes.best), rate: percent(extremes.best.rate) }), "green"),
      mark(t("worstPeriod", { period: rangeText(p.unit, extremes.worst), rate: percent(extremes.worst.rate) })),
    ]) : null,
    isAmount(rule) && row.average != null ? el("p", { class: "item-marks" }, [mark(t("amountSummary", { average: num(row.average), best: num(row.bestDay), unit: unitOf(rule) }))]) : null,
    bins.length ? el("p", { class: "chart-title", textContent: distributionTitle }) : null,
    bins.length ? columnChart({ label: distributionTitle, bars: bins.map((b) => ({ label: `${num(b.from)}–${num(b.to)}`, value: b.count })) }) : null,
  ]);
}

// Sessions, their total and the average per session, each against the compared period.
function sessionFigures(row, was) {
  const delta = (key, now, then) => (was ? deltaMark(key, now, then) : null);
  return [
    mark(t("sessionsCount", countOf(row.sessions))),
    delta("sessions", row.sessions, was?.sessions ?? 0),
    mark(amountText(row.rule, row.measured)),
    delta("measured", row.measured, was?.measured ?? 0),
    row.perSession != null ? mark(t("perSessionValue", { value: amountText(row.rule, row.perSession) })) : null,
    row.perSession != null && was?.perSession != null ? delta("perSession", row.perSession, was.perSession) : null,
  ];
}

// `before` is the comparison's figures for this habit, or null when nothing is compared; `was` its raw row.
function compareRow(row, before, range, facts, was) {
  const p = ui.period;
  const { habit, rule } = row;
  const open = p.details === habit.id;
  const now = rowFigures(row);
  const marks = [];
  if (row.due && rule.type === "avoid" && periodOf(rule) === "day") {
    marks.push(mark(t("cleanDays", countOf(row.clean))));
    if (row.longestClean) marks.push(mark(`${t("kpi_longestClean")}: ${units(Math.round(row.longestClean), "day")}`));
  } else if (row.due) marks.push(mark(t(rule.type === "avoid" ? "cleanOfDue" : "doneOfDue", { done: num(row.done), due: num(row.due) })));
  else if (row.total && !isAmount(rule) && !isTracked(rule)) marks.push(mark(t("loggedTimes", countOf(row.total))));
  if (isAmount(rule) && row.total) marks.push(mark(`${num(row.total)} ${unitOf(rule)}`.trim()));
  if (isTracked(rule) && row.sessions) marks.push(...sessionFigures(row, was));
  // Slips and rates cannot be set against each other, as when the habit's type changed in between.
  const comparable = before && (!before.key || !now.key || before.key === now.key);
  if (comparable && (before.value != null || now.value != null)) {
    marks.push(el("span", { class: "meta-label", textContent: t("vsValue", { value: before.text }) }), deltaMark(now.key ?? before.key, now.value, before.value));
  }
  const toggle = el("button", {
    type: "button",
    class: "btn-text btn-small",
    "aria-expanded": String(open),
    "data-focus-key": `${habit.id}:details`,
    textContent: t(open ? "hideDetails" : "details"),
    onclick: () => {
      p.details = open ? null : habit.id;
      render();
    },
  });
  const tone = rule.type === "avoid" ? (row.slips ? " is-slip" : " is-done") : row.rate >= 1 ? " is-done" : "";
  return itemRow({
    id: `cmp-${habit.id}`,
    tape: el("span", { class: `tape item-tape${tone}`, textContent: now.text }),
    body: [el("p", { class: "item-title", textContent: habitName(habit) + (habit.archived ? ` · ${t("archived")}` : "") }), el("p", { class: "item-marks" }, [...marks, toggle])],
    after: open ? [habitDetails(row, range, facts)] : [],
  });
}

function compareRows(now, before, range, facts) {
  const was = new Map((before?.rows ?? []).map((r) => [r.habit.id, r]));
  const change = (r) => {
    const b = was.get(r.habit.id);
    if (!b) return -1;
    // Slips as a share of the days due, so both kinds of change sit on one scale.
    if (r.rule.type === "avoid") return b.slips == null ? -1 : Math.abs(r.slips - b.slips) / Math.max(1, r.due, b.due);
    return r.rate == null || b.rate == null ? -1 : Math.abs(r.rate - b.rate);
  };
  return now.rows
    .filter((r) => r.due || r.slips || r.total)
    .sort((a, b) => change(b) - change(a))
    .map((r) => compareRow(r, before ? rowFigures(was.get(r.habit.id)) : null, range, facts, before ? was.get(r.habit.id) ?? null : null));
}

function yearExtras(m) {
  const totals = amountTotals(m);
  if (!m.top && !m.longest && !totals.length) return null;
  return el("p", { class: "item-marks" }, [
    m.top ? mark(`${t("topHabit")}: ${habitName(m.top.habit)} · ${units(m.top.count, "day")}`, "green") : null,
    m.longest ? mark(`${t("kpi_longest")}: ${habitName(m.longest.habit)} · ${units(m.longest.count, "day")}`) : null,
    ...totals.map((r) => mark(`${habitName(r.habit)}: ${num(r.total)} ${unitOf(r.rule)}`.trim())),
  ]);
}

const inRange = (facts, range) => facts.some((f) => f.start <= range.cut && f.end >= range.from);

// Changes smaller than half a point read as flat.
const FLAT = 0.005;

// Where a running week, month or year is heading at the last two weeks' pace.
function forecastMarks(range, facts) {
  const p = ui.period;
  if (p.unit === "day" || range.cut >= range.to) return null;
  const f = rememberAll("forecast", JSON.stringify([range, p.group]), () => forecast(data(), facts, range, today()));
  if (!f) return null;
  const tone = f.rate > f.now + FLAT ? "green" : f.rate < f.now - FLAT ? "red" : null;
  return el("p", { class: "item-marks" }, [
    mark(t("forecastRate", { rate: percent(f.rate), date: fmtDay(range.to, shortDay) }), tone),
    mark(t("forecastPace", { rate: percent(f.pace) })),
  ]);
}

function compareLane() {
  const p = ui.period;
  const { range, facts, now, before, label } = compared();
  const rows = [periodNav(range), compareControls(range)];
  if (inRange(facts, range)) {
    const kpis = shownKpis(now, before);
    if (!kpis.includes(p.kpi)) p.kpi = "rate";
    rows.push(el("article", { class: "item" }, [
      el("p", { class: "meta-label", textContent: before ? t("comparedWith", { period: label }) : t("noComparison") }),
      el("div", { class: "kpis" }, kpis.map((key) => kpiTile(key, now, before))),
      forecastMarks(range, facts),
      p.unit === "year" ? yearExtras(now) : null,
    ]));
    rows.push(...trendCharts(range, facts));
  } else {
    rows.push(el("p", { class: "lane-empty", textContent: t("compareEmpty") }));
  }
  return lane("green", t("compare"), { tools: periodTools(), rows });
}

const NOTABLE_CHANGE = 0.1;

// Days in `from`..`to` on a break that covers every habit.
function breakDays(from, to) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if ((data().breaks ?? []).some((b) => !b.habitId && b.from <= d && d <= b.to)) n++;
  return n;
}

function whyLane() {
  const { range, now, before, ranges, label } = compared();
  if (!before) return lane("purple", t("whatChanged"), { rows: [], empty: t("noComparison") });
  const was = new Map(before.rows.map((r) => [r.habit.id, r]));
  const moved = now.rows
    .filter((r) => r.rule.type !== "avoid" && r.rate != null && was.get(r.habit.id)?.rate != null)
    .map((r) => ({ r, diff: r.rate - was.get(r.habit.id).rate }));
  const items = [];
  for (const { r, diff } of moved.filter((m) => m.diff <= -NOTABLE_CHANGE).sort((a, b) => a.diff - b.diff).slice(0, 3)) {
    items.push([t("whyHabitDown", { habit: habitName(r.habit), now: percent(r.rate), before: percent(r.rate - diff) }), "red"]);
  }
  const counts = tagCounts(data(), range.from, range.cut);
  const usual = new Map();
  for (const r of ranges) for (const [id, n] of tagCounts(data(), r.from, r.cut)) usual.set(id, (usual.get(id) ?? 0) + n / ranges.length);
  for (const tag of tagsOf()) {
    const n = counts.get(tag.id) ?? 0;
    const then = usual.get(tag.id) ?? 0;
    if (n >= then + 1) items.push([t("whyTag", { tag: tagName(tag), count: n, usual: num(tenth(then)) }), "yellow"]);
  }
  for (const key of ["mood", "energy"]) {
    if (now[key] != null && before[key] != null && Math.abs(now[key] - before[key]) >= 0.3) {
      items.push([t(`why_${key}`, { now: num(tenth(now[key])), before: num(tenth(before[key])) }), now[key] < before[key] ? "red" : "green"]);
    }
  }
  const off = breakDays(range.from, range.cut);
  if (off) items.push([t("whyBreak", { count: off }), null]);
  for (const { r, diff } of moved.filter((m) => m.diff >= NOTABLE_CHANGE).sort((a, b) => b.diff - a.diff).slice(0, 2)) {
    items.push([t("whyHabitUp", { habit: habitName(r.habit), now: percent(r.rate), before: percent(r.rate - diff) }), "green"]);
  }
  return lane("purple", t("whatChanged"), {
    count: label,
    rows: items.map(([text, tone]) => el("article", { class: "item" }, [el("p", { class: "item-marks" }, [mark(text, tone)])])),
    empty: t("whyEmpty"),
  });
}


// Every habit together, day by day: the share of what was due that got done.
function calendarLane() {
  const now = today();
  const first = addDays(weekStart(now), -7 * (HEATMAP_WEEKS - 1));
  const facts = factsOf();
  const { due, done } = rememberAll("calendar", "", () => dailyScores(facts, first, now));
  const started = facts.reduce((min, f) => (min && min < f.start ? min : f.start), null) ?? now;
  const days = data().days ?? {};
  const names = new Map(tagsOf().map((x) => [x.id, tagName(x)]));
  const cells = Array.from({ length: HEATMAP_WEEKS * 7 }, (_, i) => {
    const date = addDays(first, i);
    if (date > now) return { level: null, text: "" };
    if (date < started) return { level: "before", text: "" };
    const day = days[date] ?? {};
    const extra = [
      day.mood ? `${t("mood")}: ${moodText(day.mood)}` : "",
      ...(day.tags ?? []).map((id) => names.get(id)).filter(Boolean),
    ].filter(Boolean).join(" · ");
    const text = (body) => `${fmtDay(date)}: ${body}${extra ? ` · ${extra}` : ""}`;
    if (!due[i]) return { level: "off", text: text(t("calendarNone")) };
    const rate = done[i] / due[i];
    return { level: rate ? Math.min(4, Math.ceil(rate * 4)) : 0, text: text(t("doneOfDue", { done: done[i], due: due[i] })) };
  });
  return lane("blue", t("calendarTitle"), {
    tools: [legend()],
    rows: [el("article", { class: "item" }, [heatmapGrid(cells, { label: t("calendarLabel"), hint: t("heatmapHint") })])],
  });
}

// The chosen habits' completion on one chart; avoid habits count slips, on another scale, so they stay out.
function habitsChart(range, facts) {
  const p = ui.period;
  const choices = facts.filter((f) => f.habit.type !== "avoid" && !f.habit.archived);
  if (!choices.length) return [];
  const ids = new Set(choices.map((f) => f.habit.id));
  ui.chartHabits = (ui.chartHabits ?? choices.slice(0, 3).map((f) => f.habit.id)).filter((id) => ids.has(id));
  const picked = choices.filter((f) => ui.chartHabits.includes(f.habit.id));
  const key = JSON.stringify([p.unit, p.back, p.from, p.to, ui.chartHabits]);
  const { ranges, series } = rememberAll("habitsChart", key, () => {
    const list = rangesWithData(facts, trendRanges(p.unit, range), { keepLast: true });
    return {
      ranges: list,
      series: picked.map((f, i) => ({ name: habitName(f.habit), tone: CHART_TONES[i], values: list.map((r) => rateIn([f], r)) })),
    };
  });
  const full = ui.chartHabits.length >= CHART_TONES.length;
  const chips = choices.map((f) => {
    const on = ui.chartHabits.includes(f.habit.id);
    return el("button", {
      type: "button",
      class: "chip",
      "aria-pressed": String(on),
      disabled: !on && full,
      "data-focus-key": `chart:${f.habit.id}`,
      textContent: habitName(f.habit),
      onclick: () => {
        ui.chartHabits = on ? ui.chartHabits.filter((id) => id !== f.habit.id) : [...ui.chartHabits, f.habit.id];
        render();
      },
    });
  });
  const title = t("trendOf", { metric: t("kpi_rate"), span: periodsText(p.unit, ranges.length) });
  return [el("article", { class: "item" }, [
    el("p", { class: "chart-title", textContent: t("habitsChart") }),
    el("p", { class: "hint", textContent: t("chartPick", { count: CHART_TONES.length }) }),
    el("div", { class: "chips", role: "group", "aria-label": t("chartHabits") }, chips),
    series.length ? lineChart({ label: title, labels: ranges.map((r) => trendLabel(p.unit, r)), series, format: percent, min: 0, max: 1, tableSummary: t("showTable"), notes: chartNotes(ranges) }) : null,
  ])];
}

function byHabitLane() {
  const { range, facts, now, before } = compared();
  const rows = [periodNav(range), compareControls(range)];
  if (inRange(facts, range)) rows.push(...habitsChart(range, facts), ...compareRows(now, before, range, facts));
  else rows.push(el("p", { class: "lane-empty", textContent: t("compareEmpty") }));
  return lane("green", t("progress_byHabit"), { tools: periodTools(), rows });
}

function tagInsight(e) {
  return el("article", { class: "item" }, [
    el("p", { class: "item-title", textContent: t("tagEffect", { tag: tagName(e.tag), on: percent(e.on), off: percent(e.off) }) }),
    el("p", { class: "item-marks" }, [
      mark(t("taggedDays", { count: e.days })),
      e.worst ? mark(t("tagWorst", { habit: habitName(e.worst.habit), on: percent(e.worst.on), off: percent(e.worst.off) }), "red") : null,
      e.moodOn != null && e.moodOff != null ? mark(t("tagMood", { on: num(tenth(e.moodOn)), off: num(tenth(e.moodOff)) })) : null,
    ]),
  ]);
}

// Patterns need weeks of days to mean anything; a shorter period is read as the 90 days up to its end.
const PATTERN_DAYS = 28;
const PATTERN_FALLBACK = 90;
const PATTERN_MAX = 365;

function patternsLane(active) {
  const { range } = compared();
  const own = daysBetween(range.from, range.cut) + 1;
  const opts = { days: own >= PATTERN_DAYS ? Math.min(own, PATTERN_MAX) : PATTERN_FALLBACK, to: range.cut };
  const [pairs, moods, tags] = rememberAll("patterns", JSON.stringify(opts), () => [correlations(data(), active, today(), opts), moodLinks(data(), active, today(), opts), tagEffects(data(), active, today(), opts)]);
  const span = spanText(addDays(opts.to, -(opts.days - 1)), opts.to);
  const found = [
    ...tags.map(tagInsight),
    ...pairs.map((c) => insight(t("corrWith", { a: habitName(c.a), b: habitName(c.b), withA: percent(c.withA), withoutA: percent(c.withoutA) }))),
    ...moods.map((m) => insight(t("moodLink", { habit: habitName(m.habit), done: num(m.done), missed: num(m.missed) }))),
  ];
  const rows = [
    own < PATTERN_DAYS ? el("p", { class: "hint", textContent: t("patternsShort", { count: PATTERN_FALLBACK, weeks: PATTERN_DAYS / 7 }) }) : null,
    ...(found.length ? found : [el("p", { class: "lane-empty", textContent: t("patternsEmpty") })]),
  ].filter(Boolean);
  return lane("purple", t("patterns"), { count: span, rows });
}

// Each group's rate in the period against the one compared, so a habit in several groups counts in each.
function groupsLane() {
  const groups = allGroups();
  if (!groups.length) return null;
  const p = ui.period;
  const { range } = compared();
  const key = JSON.stringify([p.unit, p.back, p.compare, p.full, p.from, p.to, groups]);
  const list = rememberAll("groups", key, () => groups.map((name) => {
    const facts = factsIn(factsOf(), name);
    const { before } = compare(data(), facts, p.unit, range, p.compare, { full: p.full });
    return { name, count: facts.length, now: rateIn(facts, range), before: before?.rate ?? null };
  }));
  const show = (name) => {
    Object.assign(p, { group: name, details: null });
    ui.focus = "period:group";
    render();
  };
  return lane("blue", t("groupsTitle"), {
    rows: list.map((g) => itemRow({
      id: `group:${g.name}`,
      tape: el("span", { class: "tape item-tape", textContent: percent(g.now) }),
      body: [
        el("p", { class: "item-title", textContent: g.name }),
        el("p", { class: "item-marks" }, [
          mark(t("habits", { count: g.count })),
          deltaMark("rate", g.now, g.before),
          p.group === g.name ? mark(t("groupShown"), "green") : textButton(t("groupShow"), () => show(g.name), { small: true }),
        ]),
      ],
    })),
  });
}

function habitKind(habit) {
  let kind = t(`type_${habit.type}`);
  if (habit.type === "weekly") kind += ` · ${t("perWeek", { count: habit.target })}`;
  if (habit.type === "monthly") kind += ` · ${t("perMonth", { count: habit.target })}`;
  if (isAmount(habit)) kind += ` · ${t("perDayUnit", { count: num(habit.target), unit: unitOf(habit) })}`;
  if (limited(habit)) kind += ` · ${limitText(habit)}`;
  if (isTracked(habit)) kind += ` · ${habit.minimum > 0 ? t("atLeastEach", { amount: amountText(habit, habit.minimum) }) : unitOf(habit) || habit.track === "time" ? t(`tracks_${habit.track}`, { unit: unitOf(habit) }) : t("tracks_amountPlain")}`;
  return kind;
}

function statsRow(habit, open) {
  const s = streakOf(habit);
  const history = el("button", {
    type: "button",
    class: "btn-text btn-small",
    "aria-expanded": String(open),
    "data-focus-key": `${habit.id}:history`,
    textContent: t(open ? "hideHistory" : "showHistory"),
    onclick: () => {
      ui.statsOpen[habit.id] = !open;
      render();
    },
  });
  return itemRow({
    id: habit.id,
    tape: el("span", { class: `tape item-tape${s.current ? " is-done" : ""}`, title: habitStreakText(habit, s), textContent: t(`short_${s.unit}`, { count: s.current }) }),
    body: [el("p", { class: "item-title", textContent: habitName(habit) }), el("p", { class: "item-marks" }, [mark(habitKind(habit)), textButton(t("share"), () => streakCard(habit), { small: true }), history])],
    after: [
      el("dl", { class: "stats" }, [
        stat(t(habit.type === "avoid" ? "cleanLabel" : "streakLabel"), units(s.current, s.unit)),
        stat(t("bestLabel"), units(s.best, s.unit)),
        stat(t("last7"), percent(rateOf(habit, 7))),
        stat(t("last30"), percent(rateOf(habit, 30))),
        stat(t("last90"), percent(rateOf(habit, 90))),
      ]),
      ...(open ? [weekdayBars(habit), heatmap(habit)] : []),
    ],
  });
}

function startGoal(choices) {
  ui.goalDraft = { kind: "total", habitId: choices[0].id, target: "30", deadline: addDays(today(), 30), pct: "80", unit: "month" };
  ui.focus = "goal:target";
  render();
}

function progressTabs() {
  const pick = (tab) => {
    ui.progressTab = tab;
    write(local, PROGRESS_TAB_KEY, tab);
    ui.focus = `progress:${tab}`;
    if (location.hash === `#progress/${tab}`) render();
    else location.hash = `#progress/${tab}`;
  };
  return el("nav", { class: "progress-tabs", "aria-label": t("progressViews") }, [
    el("span", { class: "segmented" }, PROGRESS_TABS.map((tab) =>
      el("button", { type: "button", class: "segment", "aria-pressed": String(ui.progressTab === tab), "data-focus-key": `progress:${tab}`, textContent: t(`progress_${tab}`), onclick: () => pick(tab) }))),
  ]);
}

function overviewTab(active) {
  if (!habits().length) return [lane("blue", t("compare"), { rows: [], empty: firstHabitLink() })];
  return [compareLane(), whyLane(), calendarLane(), active.length ? patternsLane(active) : null];
}

function byHabitTab(active) {
  const byId = new Map(habits().map((h) => [h.id, h]));
  const goals = data().goals.filter((g) => (byId.has(g.habitId) && isDatedGoal(g)) || ((g.habitId === ALL_HABITS || byId.has(g.habitId)) && isPeriodGoal(g)));
  const rows = goals.map((g) => (isPeriodGoal(g) ? periodGoalRow(g) : goalRow(g, byId.get(g.habitId))));
  if (ui.goalDraft && active.length) rows.push(goalForm(active));
  const historyOpen = (h) => ui.statsOpen[h.id] ?? active.length <= 3;
  return [
    habits().length ? byHabitLane() : null,
    habits().length ? groupsLane() : null,
    lane("purple", t("goals"), {
      count: goals.length ? t("goals", { count: goals.length }) : "",
      tools: active.length && !ui.goalDraft ? [textButton(t("addGoal"), () => startGoal(active), { plus: true })] : [],
      rows,
      empty: active.length ? t("noGoals") : t("addHabitFirst"),
    }),
    lane("blue", t("stats"), {
      tools: active.some(historyOpen) ? [legend()] : [],
      rows: active.map((h) => statsRow(h, historyOpen(h))),
      empty: firstHabitLink(),
    }),
  ];
}

function performanceTab() {
  const withSessions = rememberAll("withSessions", "", () => new Set(Object.values(data().sessions ?? {}).flatMap(Object.keys)));
  const list = habits().filter((h) => !h.archived && (isTracked(habitAt(h, today())) || withSessions.has(h.id)));
  if (!list.length) {
    return [lane("green", t("progress_performance"), { rows: [], empty: [`${t("performanceEmpty")} `, el("a", { href: "#habits", textContent: t("performanceSetUp") }), "."] })];
  }
  const p = ui.period;
  const range = currentRange();
  const [before] = comparisonRanges(p.unit, range, "previous", { full: p.full });
  return [lane("green", t("progress_performance"), {
    tools: periodTools(),
    rows: [periodNav(range), el("p", { class: "hint", textContent: t("performanceHint") }), ...list.map((h) => performanceCard(h, range, before))],
  })];
}

const changeMark = (change) => (change == null ? null : signedMark(Math.round(change * 100), { wrap: (v) => `${v}%`, format: num }));

const MIN_POINTS = 2;
// How far each measure has come is told from the first weeks of sessions.
const FIRST_WEEKS = 4;

function performanceCard(habit, range, before) {
  const p = ui.period;
  const defs = measureDefs(habit);
  const f = rememberAll(`perf:${habit.id}`, JSON.stringify([p.unit, p.back, p.from, p.to, p.full]), () => {
    const all = sessionsIn(data(), habit, MIN_DATE, range.cut);
    const of = (from, to) => measureStats(habit, all.filter((s) => s.date >= from && s.date <= to));
    const ranges = trendRanges(p.unit, range);
    const trend = ranges.map((r) => of(r.from, r.cut));
    // Periods before the first session are left off, keeping enough to draw a line.
    const from = Math.max(0, Math.min(trend.findIndex((x) => x.main.count), ranges.length - MIN_POINTS));
    const start = all[0]?.date;
    return {
      now: trend.at(-1),
      was: before ? of(before.from, before.cut) : null,
      all: measureStats(habit, all),
      start,
      first: start ? of(start, addDays(start, FIRST_WEEKS * 7 - 1)) : null,
      ranges: ranges.slice(from),
      trend: trend.slice(from),
    };
  });
  const picked = defs.find((d) => d.id === ui.perfMeasure[habit.id]) ?? defs[0];
  const tile = (def) => {
    const { name } = measureLabel(habit, def);
    const now = f.now[def.id];
    const was = f.was?.[def.id];
    return el("button", {
      type: "button",
      class: "kpi",
      "aria-pressed": String(def === picked),
      "data-focus-key": `perf:${habit.id}:${def.id}`,
      onclick: () => {
        ui.perfMeasure[habit.id] = def.id;
        render();
      },
    }, [
      el("span", { class: "kpi-label", textContent: name }),
      el("span", { class: "kpi-value", textContent: measureText(habit, def, now.average) }),
      el("span", { class: "kpi-delta" }, [
        changeMark(improvement(def, now.average, was?.average)),
        was?.average != null ? el("span", { class: "kpi-was", textContent: t("vsValue", { value: measureText(habit, def, was.average) }) }) : null,
      ]),
    ]);
  };
  const label = measureLabel(habit, picked);
  const title = t("trendOf", { metric: `${habitName(habit)} · ${label.name}`, span: periodsText(p.unit, f.ranges.length) });
  const best = f.all[picked.id].best;
  const periodBest = f.now[picked.id].best;
  const started = f.first?.[picked.id]?.average;
  const showStart = started != null && f.start < range.from;
  return el("article", { class: "item perf-card" }, [
    el("p", { class: "item-title", textContent: habitName(habit) }),
    el("p", { class: "item-marks" }, [
      mark(t("sessionsCount", countOf(f.now.main.count))),
      f.was ? deltaMark("sessions", f.now.main.count, f.was.main.count) : null,
    ]),
    el("p", { class: "meta-label", textContent: t("avgPerSession") }),
    el("div", { class: "kpis" }, defs.map(tile)),
    el("p", { class: "item-marks" }, [
      periodBest ? mark(t("bestInPeriod", { value: measureText(habit, picked, periodBest.value) })) : null,
      best ? mark(t("allTimeBest", { value: measureText(habit, picked, best.value), date: fmtDay(best.date, longDay) }), "green") : null,
      showStart && f.now[picked.id].average != null
        ? mark(t("sinceStart", { date: fmtDay(f.start, { month: "short", year: "numeric" }), from: measureText(habit, picked, started), to: measureText(habit, picked, f.now[picked.id].average) }))
        : null,
      showStart ? changeMark(improvement(picked, f.now[picked.id].average, started)) : null,
    ]),
    f.trend.some((x) => x[picked.id].average != null)
      ? lineChart({
        label: title,
        labels: f.ranges.map((r) => trendLabel(p.unit, r)),
        series: [{ name: label.name, tone: "blue", values: f.trend.map((x) => x[picked.id].average) }],
        format: (v) => measureText(habit, picked, v),
        min: 0,
        tableSummary: t("showTable"),
        notes: chartNotes(f.ranges),
      })
      : el("p", { class: "lane-empty", textContent: t("noMeasureYet") }),
  ]);
}

function openDay(date) {
  ui.day = date;
  location.hash = "#today";
}

// Days with a day entry or a habit note, newest first.
function journalDays() {
  const d = data();
  const dates = new Set([...Object.keys(d.days ?? {}), ...Object.keys(d.notes ?? {})]);
  return [...dates].filter((date) => isIsoDate(date) && date <= today()).sort().reverse();
}

function journalEntry(date, names) {
  const d = data();
  const day = d.days?.[date] ?? {};
  const habitNotes = Object.entries(d.notes?.[date] ?? {})
    .map(([id, text]) => [habits().find((h) => h.id === id), text])
    .filter(([habit, text]) => habit && text);
  return el("article", { class: "item journal-entry" }, [
    el("button", {
      type: "button",
      class: "btn-text journal-date",
      "aria-label": t("openDay", { date: fmtDay(date, longDay) }),
      textContent: fmtDay(date, { weekday: "long", ...longDay }),
      onclick: () => openDay(date),
    }),
    el("p", { class: "item-marks" }, [
      day.mood ? mark(`${t("mood")}: ${moodText(day.mood)}`) : null,
      day.energy ? mark(energyText(day.energy)) : null,
      ...(day.tags ?? []).filter((id) => names.has(id)).map((id) => mark(names.get(id), "yellow")),
      day.event?.trim() ? mark(day.event.trim(), "blue") : null,
    ]),
    day.note ? el("p", { class: "journal-note", textContent: day.note }) : null,
    ...habitNotes.map(([habit, text]) => el("p", { class: "journal-note" }, [el("strong", { textContent: `${habitName(habit)}: ` }), text])),
  ]);
}

function journalLane() {
  const j = ui.journal;
  const d = data();
  const names = new Map(tagsOf().map((x) => [x.id, tagName(x)]));
  if (j.tag && !names.has(j.tag)) j.tag = "";
  const q = j.q.trim().toLowerCase();
  const matches = (date) => {
    const day = d.days?.[date] ?? {};
    if (j.tag && !day.tags?.includes(j.tag)) return false;
    const habitNotes = Object.values(d.notes?.[date] ?? {});
    const written = day.note || day.event?.trim() || day.mood || day.energy || day.tags?.some((id) => names.has(id)) || habitNotes.some(Boolean);
    if (!written) return false;
    if (!q) return true;
    const text = [day.note ?? "", day.event ?? "", ...habitNotes, ...(day.tags ?? []).map((id) => names.get(id) ?? "")].join(" ").toLowerCase();
    return text.includes(q);
  };
  const days = journalDays().filter(matches);
  const search = el("input", {
    type: "search",
    class: "unit-input",
    value: j.q,
    placeholder: t("journalSearch"),
    "aria-label": t("journalSearch"),
    "data-focus-key": "journal:q",
    oninput: () => {
      Object.assign(j, { q: search.value, shown: JOURNAL_PAGE });
      render();
    },
  });
  const filters = [search];
  if (names.size) {
    filters.push(pillSelect(t("tags"), "journal:tag", j.tag, [["", t("allTags")], ...names], (v) => {
      Object.assign(j, { tag: v, shown: JOURNAL_PAGE });
      render();
    }));
  }
  const more = days.length > j.shown
    ? textButton(t("showAll", { count: days.length }), () => {
      j.shown = days.length;
      render();
    }, { small: true })
    : null;
  const filtered = Boolean(q || j.tag);
  return lane("purple", t("progress_journal"), {
    count: days.length ? t("entries", { count: days.length }) : "",
    rows: [
      el("div", { class: "item-meta journal-filters" }, filters),
      ...days.slice(0, j.shown).map((date) => journalEntry(date, names)),
      ...(days.length ? [] : [el("p", { class: "lane-empty", textContent: t(filtered ? "journalNoMatch" : "journalEmpty") })]),
      more,
    ].filter(Boolean),
  });
}

function tagRow(tag, uses) {
  const name = el("input", {
    class: "unit-input",
    value: tag.name,
    maxLength: 40,
    "aria-label": t("tagName"),
    "data-focus-key": `${tag.id}:tagName`,
    oninput: () => store.commit({ t: "tag", tag: { ...tag, name: name.value } }, { quiet: true }),
    onchange: () => render(),
    onkeydown: (e) => e.key === "Enter" && name.blur(),
  });
  // Undo puts the tag back on the days it was taken off.
  const remove = () => {
    const days = Object.entries(data().days ?? {}).filter(([, day]) => day.tags?.includes(tag.id)).map(([date, day]) => [date, day.tags]);
    undoable(t("tagRemoved"), [{ t: "delTag", id: tag.id }], () => commitAll([{ t: "tag", tag }, ...days.map(([date, tags]) => ({ t: "day", date, patch: { tags } }))]));
  };
  return el("article", { class: "item" }, [
    el("div", { class: "edit-row" }, [
      el("div", { class: "item-meta" }, [name, mark(t("tagUsed", { count: uses }))]),
      el("div", { class: "item-actions" }, [iconButton("x", t("removeTag"), remove)]),
    ]),
  ]);
}

function tagsLane() {
  const uses = tagCounts(data());
  const add = () => {
    const tag = newTag("");
    ui.focus = `${tag.id}:tagName`;
    render();
  };
  return lane("yellow", t("tags"), {
    tools: [textButton(t("addTag"), add, { plus: true })],
    rows: tagsOf().map((tag) => tagRow(tag, uses.get(tag.id) ?? 0)),
    empty: t("tagsEmpty"),
  });
}

function progressView() {
  const active = activeHabits();
  const tab = { overview: overviewTab, byHabit: byHabitTab, performance: performanceTab, journal: () => [journalLane(), tagsLane()] }[ui.progressTab];
  return [progressTabs(), ...tab(active)];
}

const templateFields = (template) => ({
  name: t(`tpl_${template.key}`),
  type: template.type,
  target: template.target ?? DEFAULT_TARGET[template.type],
  unit: template.unit ? t(`unit_${template.unit}`) : "",
  track: template.track ?? "",
});

const newHabit = () => ({ id: uid(), name: "", type: "check", target: 1, unit: "", start: today(), archived: false });

// From a template the habit is added at once, since it already has a name.
function addHabit(template) {
  const habit = { ...newHabit(), ...templateFields(template) };
  ui.openHabit = habit.id;
  store.commit({ t: "habit", habit });
  if (currentView() === "habits") return toast(t("habitAdded", { name: habitName(habit) }));
  toast(t("habitAdded", { name: habitName(habit) }), {
    action: t("edit"),
    onAction: () => {
      ui.openHabit = habit.id;
      ui.focus = `${habit.id}:name`;
      location.hash = "#habits";
    },
  });
}

// A new habit stays out of the data until it is added with a name.
function startDraft(returnTo = null) {
  ui.draft = newHabit();
  ui.draftError = false;
  ui.returnTo = returnTo;
  ui.openHabit = null;
  ui.focus = `${ui.draft.id}:name`;
}

function leaveDraft() {
  const back = ui.returnTo;
  ui.draft = null;
  ui.draftError = false;
  ui.returnTo = null;
  if (back) location.hash = `#${back}`;
  else render();
}

function addDraft() {
  const habit = ui.draft;
  if (!habit.name.trim()) {
    ui.draftError = true;
    ui.focus = `${habit.id}:name`;
    render();
    return;
  }
  store.commit({ t: "habit", habit }, { quiet: true });
  toast(t("habitAdded", { name: habitName(habit) }));
  leaveDraft();
}

// Unpicking the last day goes back to every day.
function dayPicker(habit, patch) {
  const chosen = habit.days ?? [];
  return toggleRow(t("onDays"), [0, 1, 2, 3, 4, 5, 6].map((i) => ({
    on: chosen.includes(i),
    label: weekdayName(i, "long"),
    key: `${habit.id}:day${i}`,
    text: weekdayName(i, "narrow"),
    pick: () => patch({ days: chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i].sort() }),
  })));
}

const SCHEDULES = {
  daily: () => ({ days: [], every: 0 }),
  days: () => ({ days: [0, 1, 2, 3, 4], every: 0 }),
  every: () => ({ days: [], every: 2, everyFrom: today() }),
};

function scheduleFields(habit, patch) {
  const mode = habit.every > 1 ? "every" : habit.days?.length ? "days" : "daily";
  const select = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:schedule`, onchange: () => patch(SCHEDULES[select.value]()) },
    Object.keys(SCHEDULES).map((k) => el("option", { value: k, textContent: t(`schedule_${k}`) })),
  );
  select.value = mode;
  const repeats = labelled(t("schedule"), select);
  if (mode === "days") return [repeats, dayPicker(habit, patch)];
  if (mode === "daily") return [repeats];
  const every = el("input", {
    type: "number",
    class: "num-input",
    min: 2,
    step: 1,
    inputMode: "numeric",
    value: habit.every,
    "aria-label": t("interval"),
    "data-focus-key": `${habit.id}:every`,
    onchange: () => patch({ every: Math.max(2, Math.round(Number(every.value)) || 2) }),
  });
  return [repeats, el("span", { class: "meta-group" }, [el("span", { class: "meta-label", textContent: t("everyN") }), every, el("span", { class: "meta-label", textContent: t("daysWord") })])];
}

function trackFields(habit, patchRule) {
  const track = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:track`, onchange: () => patchRule({ track: track.value }) },
    ["", "time", "amount"].map((k) => el("option", { value: k, textContent: t(`track_${k || "none"}`) })),
  );
  track.value = isTracked(habit) ? habit.track : "";
  const fields = [labelled(t("trackLabel"), track)];
  if (!isTracked(habit)) return fields;
  const minimum = el("input", {
    type: "number",
    class: "num-input",
    min: 0,
    step: "any",
    inputMode: "decimal",
    value: habit.minimum || 0,
    "data-focus-key": `${habit.id}:minimum`,
    onchange: () => patchRule({ minimum: Math.max(0, Number(minimum.value) || 0) }),
  });
  fields.push(labelled(t("minimumLabel"), minimum, `${unitOf(habit)} ${t("minimumAfter")}`.trim()));
  const combine = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:combine`, onchange: () => patchRule({ combine: combine.value }) },
    ["add", "separate"].map((k) => el("option", { value: k, textContent: t(`combine_${k}`) })),
  );
  combine.value = habit.combine === "separate" ? "separate" : "add";
  fields.push(labelled(t("combineLabel"), combine));
  return fields;
}

const MEASURE_PRESETS = [
  { key: "distance", unit: "km" },
  { key: "reps", unit: "" },
  { key: "weight", unit: "kg" },
  { key: "pages", unit: "" },
  { key: "rating", unit: "/5" },
  { key: "custom", unit: "" },
];
const MAX_MEASURES = 3;

// What each session measures besides its time or amount, and one figure worked out from two of them.
// `get` reads the habit as saved now, since names and units are saved while typed, without a repaint.
function measureFields(habit, patch, get = () => habit) {
  const list = habit.measures ?? [];
  const now = () => get()?.measures ?? [];
  const set = (next) => patch({ measures: next.length ? next : undefined, ratio: validRatio({ ...get(), measures: next }) });
  const change = (m, field, value, opts) => patch({ measures: now().map((x) => (x.id === m.id ? { ...x, [field]: value } : x)) }, opts);
  const betterSelect = (key, value, label, onchange) => pillSelect(label, key, value, [["higher", t("better_higher")], ["lower", t("better_lower")]], onchange);
  const rows = list.map((m) => {
    const name = el("input", {
      class: "unit-input",
      value: m.name,
      maxLength: 30,
      placeholder: t("measureName"),
      "aria-label": t("measureName"),
      "data-focus-key": `${habit.id}:measure:${m.id}`,
      oninput: () => change(m, "name", name.value, { quiet: true }),
      onchange: () => render(),
    });
    const unit = el("input", {
      class: "num-input",
      value: m.unit,
      maxLength: 12,
      placeholder: t("unitPlaceholder"),
      "aria-label": t("measureUnit", { name: measureLabel(habit, m).name }),
      "data-focus-key": `${habit.id}:measureUnit:${m.id}`,
      oninput: () => change(m, "unit", unit.value, { quiet: true }),
      onchange: () => render(),
    });
    return el("div", { class: "measure-row" }, [
      name,
      unit,
      betterSelect(`${habit.id}:better:${m.id}`, m.better, t("betterFor", { name: measureLabel(habit, m).name }), (v) => change(m, "better", v)),
      iconButton("x", t("removeMeasure", { name: measureLabel(habit, m).name }), () => set(now().filter((x) => x.id !== m.id))),
    ]);
  });
  const add = (preset) => {
    const m = { id: uid(), name: preset.key === "custom" ? "" : t(`preset_${preset.key}`), unit: preset.unit, better: "higher" };
    ui.focus = `${habit.id}:measure:${m.id}`;
    set([...now(), m]);
  };
  const presets = list.length < MAX_MEASURES
    ? el("div", { class: "chips", role: "group", "aria-label": t("addMeasure") }, MEASURE_PRESETS.map((x) =>
      el("button", { type: "button", class: "chip chip-small", "data-focus-key": `${habit.id}:preset:${x.key}`, onclick: () => add(x) }, [icon("plus"), el("span", { textContent: t(`preset_${x.key}`) })])))
    : null;
  const defs = [{ id: "main" }, ...list];
  let ratio = null;
  if (defs.length > 1) {
    const r = habit.ratio;
    const options = [["", t("ratioNone")]];
    for (const a of defs) for (const b of defs) if (a.id !== b.id) options.push([`${a.id}|${b.id}`, measureLabel(habit, { id: "ratio", of: a.id, per: b.id }).name]);
    // Time per distance is a pace: lower is better.
    const guess = (of) => (of === "main" && habit.track === "time" ? "lower" : "higher");
    ratio = el("div", { class: "measure-row" }, [
      el("span", { class: "meta-label", textContent: t("ratioLabel") }),
      pillSelect(t("ratioLabel"), `${habit.id}:ratio`, r ? `${r.of}|${r.per}` : "", options, (v) => {
        const [of, per] = v.split("|");
        patch({ ratio: v ? { of, per, better: guess(of) } : undefined });
      }),
      r ? betterSelect(`${habit.id}:ratioBetter`, r.better, t("betterFor", { name: t("ratioLabel") }), (v) => patch({ ratio: { ...r, better: v } })) : null,
    ]);
  }
  return el("div", { class: "measures", role: "group", "aria-label": t("measuresLabel") }, [
    el("p", { class: "meta-label", textContent: t("measuresLabel") }),
    el("p", { class: "hint", textContent: t("measuresHint", { count: MAX_MEASURES }) }),
    ...rows,
    presets,
    ratio,
  ]);
}

const peersOf = (habit) => habits().filter((h) => Boolean(h.archived) === Boolean(habit.archived));

// Swaps a habit with its neighbour in the list it is shown in.
function moveHabit(habit, step) {
  const peers = peersOf(habit);
  const other = peers[peers.findIndex((h) => h.id === habit.id) + step];
  if (!other) return;
  const ids = data().habits.map((h) => h.id);
  const a = ids.indexOf(habit.id);
  const b = ids.indexOf(other.id);
  [ids[a], ids[b]] = [ids[b], ids[a]];
  ui.focus = `${habit.id}:${step < 0 ? "up" : "down"}`;
  store.commit({ t: "order", ids });
}

function scheduleText(habit) {
  if (habit.every > 1) return `${t("everyN")} ${habit.every} ${t("daysWord")}`;
  if (habit.days?.length) return habit.days.map((i) => weekdayName(i, "short")).join(" ");
  return t("schedule_daily");
}

// Other groups the habit counts in, for Progress, besides the one Today lists it under.
function alsoInField(habit, patch) {
  const first = groupOf(habit);
  const extra = groupsOf(habit).filter((g) => g !== first);
  const set = (list) => patch({ groups: list.length ? list : undefined });
  const chips = allGroups().filter((g) => g !== first).map((g) => el("button", {
    type: "button",
    class: "chip chip-small",
    "aria-pressed": String(extra.includes(g)),
    "data-focus-key": `${habit.id}:also:${g}`,
    textContent: g,
    onclick: () => set(extra.includes(g) ? extra.filter((x) => x !== g) : [...extra, g]),
  }));
  const input = el("input", {
    class: "unit-input",
    placeholder: t("newGroup"),
    "aria-label": t("alsoInNew"),
    "data-focus-key": `${habit.id}:alsoNew`,
    onkeydown: (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const name = input.value.trim();
      input.value = "";
      if (!name || name === first || extra.includes(name)) return;
      ui.focus = `${habit.id}:also:${name}`;
      set([...extra, name]);
    },
  });
  input.setAttribute("list", "groups");
  return el("span", { class: "meta-group", role: "group", "aria-label": t("alsoIn") }, [el("span", { class: "meta-label", textContent: t("alsoIn") }), ...chips, input]);
}

function habitSummary(habit) {
  return el("p", { class: "item-marks" }, [
    mark(habitKind(habit)),
    canSchedule(habit) ? mark(scheduleText(habit)) : null,
    habit.time ? mark(habit.time) : null,
    ...groupsOf(habit).map((g) => mark(g)),
  ]);
}

const labelled = (label, input, after = "", cls = "meta-group") =>
  el("label", { class: cls }, [el("span", { class: "meta-label", textContent: label }), input, after ? el("span", { class: "meta-label", textContent: after }) : null]);

// Asks once a day per habit how far back a rule change reaches; changes made while it asks are asked about together.
function patchRules(habit, patch) {
  const current = data().habits.find((h) => h.id === habit.id);
  if (!current) return;
  const merged = ui.rulePrompt?.id === habit.id ? { ...ui.rulePrompt.patch, ...patch } : patch;
  const picked = ui.rulesPicked[habit.id];
  if (!asksRuleChoice(current, merged, today())) return commitRules(habit, merged, "today");
  // Nothing logged to count differently: past days keep their rules without asking.
  if (!loggedBefore(data(), habit.id, today())) return commitRules(habit, merged, "today");
  if (picked?.day === today()) return commitRules(habit, merged, picked.scope);
  ui.rulePrompt = { id: habit.id, patch: merged };
  ui.focus = `${habit.id}:rulesToday`;
  render();
}

function commitRules(habit, patch, scope) {
  const current = data().habits.find((h) => h.id === habit.id);
  if (!current) return;
  ui.rulePrompt = null;
  if (changesRules(current, patch)) ui.rulesPicked[habit.id] = { day: today(), scope };
  const next = withRules(current, patch, today(), scope);
  commitAll([{ t: "habit", habit: next }, ...recountOps(data(), current, next)]);
}

function ruleChanges(habit, patch) {
  const next = { ...habit, ...patch };
  const changed = (...keys) => keys.some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(habit[k]));
  const out = [];
  if (changed("type")) out.push(`${t("type")}: ${t(`type_${next.type}`)}`);
  if (changed("target") && next.type !== "check" && next.type !== "avoid") out.push(`${t("target")}: ${num(next.target)}`);
  if (changed("days", "every")) out.push(`${t("schedule")}: ${scheduleText(next)}`);
  if (changed("track")) out.push(`${t("trackLabel")}: ${t(`track_${next.track || "none"}`)}`);
  if (changed("minimum")) out.push(`${t("minimumLabel")}: ${num(next.minimum || 0)}`);
  if (changed("limit", "per") && next.type === "avoid") out.push(`${t("limitLabel")}: ${limitText(next)}`);
  if (changed("combine")) out.push(`${t("combineLabel")}: ${t(`combine_${next.combine === "separate" ? "separate" : "add"}`)}`);
  return out;
}

function rulePromptRow(habit) {
  const { patch } = ui.rulePrompt;
  const apply = (scope) => () => commitRules(habit, patch, scope);
  const cancel = () => {
    ui.rulePrompt = null;
    ui.focus = `${habit.id}:type:${habit.type}`;
    render();
  };
  return el("div", { class: "rule-prompt", role: "group", "aria-label": t("rulesPrompt") }, [
    el("p", { class: "item-marks" }, ruleChanges(habit, patch).map((text) => mark(text, "yellow"))),
    el("p", { class: "hint", textContent: t("rulesPrompt") }),
    el("div", { class: "row" }, [
      el("button", { type: "button", class: "btn", "data-focus-key": `${habit.id}:rulesToday`, textContent: t("rulesFromToday"), onclick: apply("today") }),
      hasPastRules(habit) ? textButton(t("rulesSinceDate", { date: fmtDay(rulesSince(habit), longDay) }), apply("current"), { small: true }) : null,
      textButton(t("rulesAll"), apply("all"), { small: true }),
      textButton(t("cancel"), cancel, { small: true }),
    ]),
  ]);
}

function restoreHabit(habit) {
  const current = data().habits.find((h) => h.id === habit.id);
  if (current) commitAll(restoreOps(data(), current, today(), uid));
}

const TARGET_AFTER = { weekly: "timesWeek", monthly: "timesMonth", amount: "aDay", timer: "minDay" };
const WHOLE_TARGET = new Set(["weekly", "monthly"]);

function editorSection(id, title, children) {
  return el("div", { class: "editor-section", role: "group", "aria-labelledby": id }, [el("h3", { class: "field-label", id, textContent: title }), ...children]);
}

function typePicker(habit, patchRule) {
  return el("div", { class: "type-options", role: "radiogroup", "aria-label": t("type") }, TYPES.map((k) => {
    const input = el("input", {
      type: "radio",
      name: `type-${habit.id}`,
      value: k,
      checked: habit.type === k,
      "data-focus-key": `${habit.id}:type:${k}`,
      onchange: () => input.checked && patchRule({ type: k, target: DEFAULT_TARGET[k] }),
    });
    return el("label", { class: "type-option" }, [
      input,
      el("span", { class: "type-text" }, [el("span", { class: "type-name", textContent: t(`type_${k}`) }), el("span", { class: "type-hint", textContent: t(`typeHint_${k}`) })]),
    ]);
  }));
}

function unitInput(habit, patch) {
  const unit = el("input", {
    class: "unit-input",
    value: habit.unit ?? "",
    maxLength: 20,
    placeholder: t("unitPlaceholder"),
    "aria-label": t("unit"),
    "data-focus-key": `${habit.id}:unit`,
    oninput: () => patch({ unit: unit.value }, { quiet: true }),
    onchange: () => unitChanged(habit, unit.value.trim()),
  });
  return unit;
}

// Past amounts keep their numbers, so a new unit misreads them: units that convert offer to rewrite them.
function unitChanged(habit, now) {
  const was = habit.unit?.trim();
  if (!(habit.start < today()) || !was || now === was || !data().habits.some((h) => h.id === habit.id)) return;
  const factor = unitFactor(was, now);
  if (factor == null) return toast(t("unitChanged"));
  confirmDialog({
    title: t("convertTitle", { from: was, to: now }),
    body: t("convertBody", { from: was, to: now, factor: formatter(Intl.NumberFormat, { maximumSignificantDigits: 4 }).format(factor) }),
    confirmLabel: t("convert"),
    cancelLabel: t("keepNumbers"),
    danger: false,
    onConfirm: () => {
      const current = data().habits.find((h) => h.id === habit.id);
      if (current) commitAll(convertUnitOps(data(), current, now, factor));
    },
  });
}

function moreOptions(habit, { patch, patchRule, get }) {
  const start = el("input", {
    type: "date",
    value: habit.start,
    max: today(),
    "data-focus-key": `${habit.id}:start`,
    onchange: () => start.value && patch({ start: start.value > today() ? today() : start.value }),
  });
  const group = el("input", {
    class: "unit-input",
    value: habit.group ?? "",
    placeholder: t("groupPlaceholder"),
    "data-focus-key": `${habit.id}:group`,
    oninput: () => patch({ group: group.value }, { quiet: true }),
    onchange: () => render(),
  });
  // `list` is read-only as a property.
  group.setAttribute("list", "groups");
  const fields = [labelled(t("since"), start), labelled(t("group"), group), alsoInField(habit, patch)];
  if (canTrack(habit)) fields.push(...trackFields(habit, patchRule));
  if (isTracked(habit) && habit.track === "amount" && habit.type !== "amount") fields.push(labelled(t("unit"), unitInput(habit, patch)));
  const set = [
    groupsOf(habit).length ? groupsOf(habit).join(", ") : null,
    isTracked(habit) ? t(`track_${habit.track}`) : null,
    habit.start < today() ? `${t("since")} ${fmtDay(habit.start)}` : null,
  ].filter(Boolean);
  const details = el("details", {
    class: "more-options",
    open: Boolean(ui.moreOpen[habit.id]),
    ontoggle: () => {
      ui.moreOpen[habit.id] = details.open;
    },
  }, [
    el("summary", { "data-focus-key": `${habit.id}:more` }, [el("span", { textContent: t("moreOptions") }), set.length ? el("span", { class: "more-set", textContent: set.join(" · ") }) : null]),
    el("div", { class: "editor-fields" }, [el("div", { class: "item-meta" }, fields), isTracked(habit) ? measureFields(habit, patch, get) : null]),
  ]);
  return details;
}

function limitFields(habit, patch, patchRule) {
  const limit = el("input", {
    type: "number",
    class: "num-input",
    min: 0,
    step: "any",
    inputMode: "decimal",
    value: habit.limit ?? 0,
    "aria-label": t("limitLabel"),
    "aria-describedby": `${habit.id}-limit-hint`,
    "data-focus-key": `${habit.id}:limit`,
    onchange: () => {
      const n = Number(limit.value);
      patchRule({ limit: n > 0 ? n : 0 });
    },
  });
  const per = el(
    "select",
    { class: "pill-select", "aria-label": t("limitPeriod"), "data-focus-key": `${habit.id}:per`, onchange: () => patchRule({ per: per.value }) },
    LIMIT_PERIODS.map((k) => el("option", { value: k, textContent: t(`limitPer_${k}`) })),
  );
  per.value = LIMIT_PERIODS.includes(habit.per) ? habit.per : "day";
  return [
    el("div", { class: "editor-row" }, [limit, unitInput(habit, patch), per]),
    el("p", { class: "hint", id: `${habit.id}-limit-hint`, textContent: t("limitHint") }),
  ];
}

function habitEditor(habit, { patch, patchRule, get, onName, draft = false }) {
  const errorId = `${habit.id}-name-error`;
  const showError = draft && ui.draftError;
  const name = el("input", {
    class: "name-input",
    value: habit.name,
    maxLength: 80,
    placeholder: t("namePlaceholder"),
    "aria-invalid": showError ? "true" : null,
    "aria-describedby": showError ? errorId : null,
    "data-focus-key": `${habit.id}:name`,
    oninput: () => {
      patch({ name: name.value }, { quiet: true });
      onName?.(name.value);
    },
    onkeydown: (e) => e.key === "Enter" && (draft ? addDraft() : name.blur()),
  });
  const pickTemplate = (x) => {
    ui.draft = { ...ui.draft, ...templateFields(x) };
    ui.draftError = false;
    ui.focus = `${habit.id}:name`;
    render();
  };
  const templates = draft && !habit.name
    ? el("div", { class: "setting" }, [
      el("p", { class: "hint", textContent: t("orTemplate") }),
      el("div", { class: "chips" }, TEMPLATES.map((x) => el("button", { type: "button", class: "chip chip-small", "data-focus-key": `${habit.id}:tpl:${x.key}`, onclick: () => pickTemplate(x) }, [icon("plus"), el("span", { textContent: t(`tpl_${x.key}`) })]))),
    ])
    : null;

  const goal = [];
  if (habit.type !== "check" && habit.type !== "avoid") {
    const whole = WHOLE_TARGET.has(habit.type);
    const target = el("input", {
      type: "number",
      class: "num-input",
      min: 1,
      step: whole ? 1 : "any",
      inputMode: whole ? "numeric" : "decimal",
      value: habit.target,
      "aria-label": t("target"),
      "data-focus-key": `${habit.id}:target`,
      onchange: () => {
        const n = Number(target.value);
        patchRule({ target: n > 0 ? (whole ? Math.max(1, Math.round(n)) : n) : 1 });
      },
    });
    goal.push(el("div", { class: "editor-row" }, [target, habit.type === "amount" ? unitInput(habit, patch) : null, el("span", { class: "meta-label", textContent: t(TARGET_AFTER[habit.type]) })]));
  }
  if (habit.type === "avoid") goal.push(...limitFields(habit, patch, patchRule));

  const time = el("input", {
    type: "time",
    value: habit.time ?? "",
    "data-focus-key": `${habit.id}:time`,
    onchange: () => patch({ time: time.value || undefined }),
  });
  const when = [...(canSchedule(habit) ? scheduleFields(habit, patchRule) : []), labelled(t("timeOfDay"), time)];

  return [
    el("div", { class: "field" }, [
      el("label", { class: "field-label", for: `${habit.id}-name`, textContent: t("habitName") }),
      Object.assign(name, { id: `${habit.id}-name` }),
      showError ? el("p", { class: "field-error", id: errorId, textContent: t("nameNeeded") }) : null,
    ]),
    templates,
    editorSection(`${habit.id}-what`, t("editWhat"), [typePicker(habit, patchRule)]),
    goal.length ? editorSection(`${habit.id}-goal`, t("editGoal"), goal) : null,
    editorSection(`${habit.id}-when`, t("editWhen"), [el("div", { class: "editor-row" }, when)]),
    ui.rulePrompt?.id === habit.id ? rulePromptRow(get()) : null,
    moreOptions(habit, { patch, patchRule, get }),
    hasPastRules(habit) ? el("p", { class: "item-marks" }, [mark(t("rulesSinceMark", { date: fmtDay(rulesSince(habit), longDay) }))]) : null,
  ];
}

// A rule change still waiting for its scope is answered first, so it is never dropped unseen.
function closeEditor(habit) {
  if (ui.rulePrompt?.id === habit.id) ui.focus = `${habit.id}:rulesToday`;
  else {
    ui.openHabit = null;
    ui.focus = `${habit.id}:toggle`;
  }
  render();
}

function editRow(habit) {
  const open = ui.openHabit === habit.id;
  const get = () => data().habits.find((h) => h.id === habit.id);
  const patch = (p, opts) => patchHabit(habit.id, p, opts);
  const patchRule = (p) => patchRules(habit, p);
  const peers = peersOf(habit);
  const at = peers.findIndex((h) => h.id === habit.id);
  const editorId = `habit-${habit.id}`;
  const title = el("span", { class: "item-title", textContent: habitName(habit) });
  const toggle = el("button", {
    type: "button",
    class: "habit-toggle",
    "aria-expanded": String(open),
    "aria-controls": open ? editorId : null,
    "data-focus-key": `${habit.id}:toggle`,
    onclick: () => {
      if (open) return closeEditor(habit);
      ui.openHabit = habit.id;
      render();
    },
  }, [title, icon(open ? "up" : "down")]);
  const head = el("div", { class: "edit-row" }, [
    toggle,
    el("div", { class: "item-actions" }, [
      habit.archived ? textButton(t("restore"), () => restoreHabit(habit), { small: true }) : null,
      iconButton("up", t("moveUp"), () => moveHabit(habit, -1), { disabled: at === 0, "data-focus-key": `${habit.id}:up` }),
      iconButton("down", t("moveDown"), () => moveHabit(habit, 1), { disabled: at === peers.length - 1, "data-focus-key": `${habit.id}:down` }),
    ]),
  ]);
  if (!open) return el("article", { class: "item", "data-id": habit.id }, [head, habitSummary(habit)]);

  // A rule change waiting for its scope shows as picked, so the fields match what the prompt asks about.
  const shown = ui.rulePrompt?.id === habit.id ? { ...habit, ...ui.rulePrompt.patch } : habit;
  const archive = () => {
    const now = get();
    ui.openHabit = null;
    undoable(t("archivedName", { name: habitName(now) }), archiveOps(now, today()), () => patchHabit(habit.id, { archived: false, archivedAt: undefined }));
  };
  const remove = () => {
    const name = habitName(get());
    confirmDialog({
      title: t("deleteHabitTitle", { name }),
      body: t("deleteHabitBody"),
      confirmLabel: t("deleteHabit"),
      cancelLabel: t("keepHabit"),
      onConfirm: () => {
        ui.openHabit = null;
        store.commit({ t: "delHabit", id: habit.id });
      },
    });
  };
  return el("article", { class: "item is-open", "data-id": habit.id }, [
    head,
    el("div", { class: "habit-editor", id: editorId }, [
      ...habitEditor(shown, { patch, patchRule, get, onName: (v) => (title.textContent = v.trim() || t("untitled")) }),
      el("div", { class: "row editor-footer" }, [
        el("button", { type: "button", class: "btn btn-primary", "data-focus-key": `${habit.id}:done`, onclick: () => closeEditor(habit) }, [el("span", { textContent: t("done") })]),
        el("span", { class: "hint", textContent: t("savesAsYouGo") }),
        el("span", { class: "row editor-danger" }, [
          habit.archived ? null : textButton(t("archive"), archive, { small: true }),
          textButton(t("deleteHabit"), remove, { small: true, danger: true }),
        ]),
      ]),
    ]),
  ]);
}

function draftRow(habit) {
  const patch = (p, opts) => {
    ui.draft = { ...ui.draft, ...p };
    if (p.name?.trim()) ui.draftError = false;
    if (!opts?.quiet) render();
  };
  return el("article", { class: "item is-open is-draft", "data-id": habit.id }, [
    el("h3", { class: "item-title draft-title", textContent: t("newHabit") }),
    el("div", { class: "habit-editor" }, [
      ...habitEditor(habit, { patch, patchRule: patch, get: () => ui.draft, draft: true }),
      el("div", { class: "row editor-footer" }, [
        el("button", { type: "button", class: "btn btn-primary", "data-focus-key": `${habit.id}:add`, onclick: addDraft }, [icon("plus"), el("span", { textContent: t("addHabit") })]),
        textButton(t("cancel"), leaveDraft, { small: true }),
      ]),
    ]),
  ]);
}

function breakRow(item) {
  // Moving one end past the other drags the other along.
  const save = (patch) => {
    const next = { ...item, ...patch };
    // The mark covers the days its own habit was archived, so it does not follow the break to another one.
    if ("habitId" in patch && patch.habitId !== item.habitId) delete next.archived;
    if (next.to < next.from) Object.assign(next, patch.from ? { to: next.from } : { from: next.to });
    store.commit({ t: "break", break: next });
  };
  const who = el(
    "select",
    { class: "pill-select", "aria-label": t("habit"), "data-focus-key": `${item.id}:who`, onchange: () => save({ habitId: who.value }) },
    [el("option", { value: "", textContent: t("allHabits") }), ...habits().filter((h) => h.type !== "avoid" || h.id === item.habitId).map((h) => el("option", { value: h.id, textContent: habitName(h) }))],
  );
  who.value = item.habitId ?? "";
  const date = (field, labelKey, ariaKey) => {
    const input = el("input", {
      type: "date",
      value: item[field],
      "aria-label": t(ariaKey),
      "data-focus-key": `${item.id}:${field}`,
      onchange: () => input.value && save({ [field]: input.value }),
    });
    return el("span", { class: "meta-group" }, [el("span", { class: "meta-label", textContent: t(labelKey) }), input]);
  };
  return el("article", { class: "item", "data-id": item.id }, [
    el("div", { class: "edit-row" }, [
      el("div", { class: "item-meta" }, [who, date("from", "breakFrom", "breakStarts"), date("to", "breakTo", "breakEnds"), item.from <= today() && today() <= item.to ? mark(t("onBreak"), "yellow") : null]),
      el("div", { class: "item-actions" }, [iconButton("x", t("removeBreak"), () => undoable(t("breakRemoved"), [{ t: "delBreak", id: item.id }], () => store.commit({ t: "break", break: item })))]),
    ]),
  ]);
}

function habitsView() {
  const current = habits().filter((h) => !h.archived);
  const archived = habits().filter((h) => h.archived);
  const breaks = [...(data().breaks ?? [])].sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0));
  const addBreak = () => store.commit({ t: "break", break: { id: uid(), from: today(), to: addDays(today(), 6), habitId: "" } });
  const add = () => {
    startDraft();
    render();
  };
  return [
    el("datalist", { id: "groups" }, allGroups().map((name) => el("option", { value: name }))),
    lane("muted", t("habits"), {
      count: current.length ? t("habits", { count: current.length }) : "",
      tools: ui.draft ? [] : [textButton(t("addHabit"), add, { plus: true })],
      rows: ui.draft || current.length ? [ui.draft ? draftRow(ui.draft) : null, ...current.map(editRow)].filter(Boolean) : [startRow(add, t("habitsEmpty"))],
    }),
    habits().length ? lane("blue", t("breaks"), { tools: [textButton(t("addBreak"), addBreak, { plus: true })], rows: breaks.map(breakRow), empty: t("breaksEmpty") }) : null,
    archived.length ? lane("muted", t("archived"), { count: t("habits", { count: archived.length }), rows: archived.map(editRow) }) : null,
  ];
}

// "#progress/journal" opens a view and, for Progress, one of its tabs.
const route = () => location.hash.slice(1).split("/");
const currentView = () => (VIEWS.includes(route()[0]) ? route()[0] : "today");

// A repaint while a press is under way swaps the pressed control for a new one, and the press is lost.
// Held until released, or for PRESS_MS at most, in case the release never reaches the page.
const PRESS_MS = 3000;
let pressAt = 0;
let repaintWaiting = false;
const pressing = () => pressAt > 0 && performance.now() - pressAt < PRESS_MS;
function flushRepaint() {
  if (!repaintWaiting || pressing()) return;
  repaintWaiting = false;
  render();
}
document.addEventListener("pointerdown", () => {
  pressAt = performance.now();
  setTimeout(flushRepaint, PRESS_MS + 1);
}, true);
const released = () => setTimeout(() => {
  pressAt = 0;
  flushRepaint();
});
document.addEventListener("pointerup", released, true);
document.addEventListener("pointercancel", released, true);
// The field that last saved, and its value then: a repaint it causes keeps the saved value.
let changed = null;
document.addEventListener("change", (e) => {
  changed = [e.target, e.target.value];
  // A pick in a select's list may end the press without a pointerup reaching the page.
  if (e.target.tagName === "SELECT") pressAt = 0;
}, true);

const TYPED = new Set(["text", "search", "number", "date", "time", "email", "url", "tel", "password"]);
const typedValue = (node) => (node?.tagName === "TEXTAREA" || (node?.tagName === "INPUT" && TYPED.has(node.type)) ? node.value : null);

function render() {
  if (pressing()) {
    repaintWaiting = true;
    return;
  }
  repaintWaiting = false;
  tellWorkerSoon();
  const view = currentView();
  if (view === "progress" && PROGRESS_TABS.includes(route()[1]) && ui.progressTab !== route()[1]) {
    ui.progressTab = route()[1];
    write(local, PROGRESS_TAB_KEY, ui.progressTab);
  }
  for (const tab of document.querySelectorAll(".tab")) {
    if (tab.getAttribute("href") === `#${view}`) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  $("#today").textContent = fmtDay(today(), { weekday: "long", month: "long", day: "numeric" });

  // Settings are painted on the way in only: repainting while open would drop what is being typed there.
  const inSettings = view === "settings";
  $("#view").hidden = inSettings;
  $("#settings").hidden = !inSettings;
  const entering = inSettings && ui.shown !== "settings";
  ui.shown = view;
  if (inSettings) {
    ui.popped = null;
    if (entering) paintSettings();
    return;
  }

  const active = document.activeElement;
  const jump = Boolean(ui.focus);
  const focus = ui.focus ?? active?.dataset?.focusKey;
  // What is being typed in a field that saves only when left; the repaint would put the saved value back.
  const saved = changed?.[0] === active && changed[1] === active.value;
  const half = active?.value === "" && (active.type === "date" || active.type === "time");
  const typed = jump || saved || half ? null : typedValue(active);
  let selection = null;
  if (!jump && active?.selectionStart != null) selection = [active.selectionStart, active.selectionEnd];
  ui.focus = null;

  const builders = { today: todayView, tasks: tasksView, progress: progressView, habits: habitsView };
  $("#view").replaceChildren(...builders[view]().filter(Boolean));
  $("#view").removeAttribute("aria-busy");
  ui.popped = null;
  for (const wrap of document.querySelectorAll(".heatmap-wrap")) wrap.scrollLeft = wrap.scrollWidth;

  const node = focus && document.querySelector(`[data-focus-key="${CSS.escape(focus)}"]`);
  if (node) {
    if (typed != null && typedValue(node) != null && node.value !== typed) {
      node.value = typed;
      // A value set here fires no change event, so leaving the field saves it.
      node.addEventListener("blur", () => node.dispatchEvent(new Event("change")), { once: true });
    }
    node.focus({ preventScroll: !jump });
    try {
      if (selection) node.setSelectionRange(...selection);
    } catch {
      /* number and date inputs have no selection */
    }
  }
}

// Worded when shown, so changing the language rewords a standing error.
function describe(err) {
  if (!err) return "";
  if (err.name === "OperationError") return t("errPassphrase");
  if (err.code) return t(err.code, { message: err.message });
  if (err instanceof TypeError) return t("errNetwork");
  return err.message || String(err);
}

function paintStatus() {
  const { state, err } = ui.status;
  const time = ui.syncedAt ? formatter(Intl.DateTimeFormat, { hour: "numeric", minute: "2-digit" }).format(ui.syncedAt) : "";
  const status = $("#sync");
  status.textContent = t(`status_${state}`, { time });
  status.dataset.tone = state === "error" ? "error" : state === "synced" ? "ok" : "";
  const banner = $("#banner");
  banner.hidden = state !== "error";
  banner.textContent = state === "error" ? describe(err) : "";
}

function showStatus(state, err = null) {
  if (err?.code === "errSignedOut") endSession();
  ui.status = { state, err };
  if (state === "synced") ui.syncedAt = new Date();
  paintStatus();
  if (state === "synced") refreshPublished();
}

// The server no longer knows this session; the device keeps its data until Sign out.
function endSession() {
  saveSecret(SESSION_KEY, "");
  paintSettings();
}

const listed = (names) => formatter(Intl.ListFormat, { style: "short", type: "unit" }).format(names);
const taskTitle = (task) => task.title.trim() || t("untitledTask");

function reminderText(item) {
  if (item.kind === "habit") return t("remindHabits", { names: listed(item.habits.map(habitName)) });
  if (item.kind === "task") return t("remindTasks", { names: listed(item.tasks.map(taskTitle)) });
  const risk = item.atRisk.map((x) => `${habitName(x.habit)} (${units(x.streak, periodOf(x.habit))})`);
  const safe = item.habits.filter((h) => !item.atRisk.some((x) => x.habit === h)).map(habitName);
  return [
    risk.length ? t("remindStreak", { names: listed(risk) }) : "",
    safe.length ? t("remindOpen", { names: listed(safe) }) : "",
    item.tasks.length ? t("remindTasks", { names: listed(item.tasks.map(taskTitle)) }) : "",
  ].filter(Boolean).join("\n");
}

// The service worker words reminders, and can read neither the data nor these strings, so each reminder of the
// coming days is left written out for it. Past those days it falls back to `body`.
function tellWorker() {
  const told = { title: t("title"), body: t("remindBody") };
  if (settings.remind) {
    // Before the data has loaded there is nothing to plan from, and the last plan still holds.
    if (!storeReady) return;
    const plan = reminderPlan(data(), today(), { nudge: settings.nudge, streakOf: (h) => streakOf(h).current });
    Object.assign(told, { until: plan.until, items: plan.items.map((x) => ({ date: x.date, time: x.time, text: reminderText(x) })) });
  }
  const text = JSON.stringify(told);
  if (text === toldWorker) return;
  toldWorker = text;
  globalThis.caches?.open("habit-tracker-settings").then((cache) => cache.put("notification", new Response(text, { headers: { "Content-Type": "application/json" } }))).catch(() => {});
}

let storeReady = false;
let toldWorker = "";
let tellTimer = 0;
const TELL_AFTER = 1500;
// What is still open changes with every edit; the worker hears once they pause.
function tellWorkerSoon() {
  clearTimeout(tellTimer);
  tellTimer = setTimeout(tellWorker, TELL_AFTER);
}

function changeLanguage(lang) {
  write(local, LANG_KEY, setLanguage(lang));
  tellWorker();
  formatters.clear();
  applyTranslations();
  paintSettings();
  render();
  paintStatus();
}

// A new day moves Today along, unless an earlier day was being looked at.
function rollOver() {
  if (ui.day === ui.lastSeenDay) ui.day = today();
  ui.lastSeenDay = today();
}

function exportData() {
  download(new Blob([JSON.stringify(data(), null, 2)], { type: "application/json" }), `habit-tracker-${today()}.json`);
}

async function importData(file) {
  const result = $("#importResult");
  result.hidden = false;
  let incoming;
  try {
    incoming = importFile(file.name, await file.text(), data(), { uid, today: today() });
  } catch (err) {
    result.textContent = err.code === "errImport" ? t("errImport") : describe(err);
    return;
  }
  const known = new Set(data().habits.map((h) => h.id));
  const { log } = data();
  const daysAdded = Object.entries(incoming.log).filter(([date, day]) => Object.keys(day).some((id) => !log[date]?.[id])).length;
  store.commit({ t: "import", data: incoming });
  // Synced, or folded into the device copy, right away: the edit holds the whole file until then.
  store.sync();
  const habitsAdded = t("importedHabits", { count: incoming.habits.filter((h) => !known.has(h.id)).length });
  result.textContent = `${habitsAdded} ${t("importedDays", { count: daysAdded })}`;
}

let googleReady = null;

function loadGoogle() {
  googleReady ??= new Promise((resolve, reject) => {
    document.head.append(el("script", { src: "https://accounts.google.com/gsi/client", async: true, onload: resolve, onerror: reject }));
  }).then(() => window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: onCredential }));
  googleReady.catch(() => {
    googleReady = null;
  });
  return googleReady;
}

async function renderGoogleButton() {
  const box = $("#googleButton");
  try {
    await loadGoogle();
  } catch {
    return showStatus("error", { code: "errNetwork" });
  }
  box.replaceChildren();
  window.google.accounts.id.renderButton(box, { theme: "outline", size: "large", text: "signin_with", width: 260, locale: getLanguage() });
}

// Read here only to name the account on the device; the server checks the token itself.
const claims = (credential) => JSON.parse(new TextDecoder().decode(fromB64url(credential.split(".")[1])));

let accountInfo = null;
// Another device may publish a link or add a passkey meanwhile, so the list is asked for again after this long.
const ACCOUNT_INFO_TTL = 120_000;

function forgetAccountInfo() {
  accountInfo = null;
  Object.assign(ui, { links: null, passkeys: null, sent: {} });
}

function loadAccountInfo() {
  if (accountInfo && Date.now() - accountInfo.at < ACCOUNT_INFO_TTL) return accountInfo.promise;
  const token = secret(SESSION_KEY);
  const promise = Promise.all([publishedLinks(token), passkeyCount(token)]).then(([links, passkeys]) => Object.assign(ui, { links, passkeys }));
  promise.catch(() => {
    if (accountInfo?.promise === promise) accountInfo = null;
  });
  accountInfo = { at: Date.now(), promise };
  return promise;
}

// However it is opened, an account is known on the device by the server's ID for it. Before the server sent
// that ID, a device knew a Google account by its Google ID.
function startAccount({ token, userId, googleSub, email }) {
  const sub = userId ? `id:${userId}` : googleSub;
  if (settings.sub && settings.sub !== sub) {
    if (googleSub && settings.sub === googleSub) store.rename(`account:${googleSub}`, `account:${sub}`);
    else {
      // Another person's passphrase must not seal this account's data.
      saveSecret(PASS_KEY, "");
      $("#passphrase").value = "";
    }
  }
  settings.sub = sub;
  saveSettings();
  saveSecret(SESSION_KEY, token);
  saveSecret(EMAIL_KEY, email);
  forgetAccountInfo();
  paintSettings();
  if (!secret(PASS_KEY)) $("#passphrase").focus();
  store.sync();
}

async function onCredential({ credential }) {
  try {
    const { sub, email = "" } = claims(credential);
    startAccount({ googleSub: sub, ...(await signIn(credential)), email });
  } catch (err) {
    showStatus("error", { code: "errSignIn", message: describe(err) });
  }
}

// Closing the browser's passkey sheet is not an error.
const dismissed = (err) => err.name === "NotAllowedError" || err.name === "AbortError";

async function passkeyAccount(ceremony) {
  try {
    startAccount({ ...(await ceremony()), email: "" });
  } catch (err) {
    if (!dismissed(err)) showStatus("error", { code: "errSignIn", message: describe(err) });
  }
}

const inAccount = () => settings.mode === "account" && Boolean(secret(SESSION_KEY));
const sharing = () => data().share ?? null;
const shareUrl = () => `${new URL("share.html", location.href).href}#${ui.links.share}.${sharing().key}`;
// The time stamp is left out, so an unchanged feed reads the same.
const feedSource = () => toIcs(data(), new Date(0));
const feedBody = () => new TextEncoder().encode(toIcs(data()));
const remindTimes = () => reminderTimes(activeHabits(), new Date(), { tasks: data().tasks, nudge: settings.nudge });
const remindSource = () => JSON.stringify(remindTimes());

function shareText({ ids, name }) {
  return rememberAll("share", JSON.stringify([ids, name]), () => {
    const shown = activeHabits().filter((h) => ids.includes(h.id));
    const factsFor = (hs) => factsOf().filter((f) => hs.some((h) => h.id === f.habit.id));
    return JSON.stringify(sharedProgress(data(), shown, today(), name ?? "", (h) => rateOf(h, 30), (hs) => monthlyRates(data(), factsFor(hs), today())));
  });
}

// A link is brought up to date only while it is still published: a 404 means another device took it down.
async function refreshLink(kind, body) {
  try {
    await updateLink(kind, secret(SESSION_KEY), await body);
    return true;
  } catch (err) {
    if (err.status !== 404) throw err;
    delete ui.links[kind];
    return false;
  }
}

async function sendChanged(kind, source, send) {
  if (ui.sent[kind] === source) return;
  await send();
  ui.sent[kind] = source;
}

// After each sync what is published follows the data, sent only when what it is made from changed.
async function refreshPublished() {
  if (!inAccount()) return;
  try {
    await loadAccountInfo();
    const share = ui.links.share && sharing();
    const text = share && shareText(share);
    const steps = [
      ui.links.feed && sendChanged("feed", feedSource(), () => refreshLink("feed", feedBody())),
      share && sendChanged("share", `${share.key}:${text}`, () => refreshLink("share", sealWithKey(text, share.key))),
      settings.remind && canRemind() && sendChanged("remind", remindSource(), () => setDeviceReminders(secret(SESSION_KEY), remindTimes())),
    ];
    const failed = (await Promise.allSettled(steps)).find((step) => step.status === "rejected");
    if (failed) throw failed.reason;
  } catch (err) {
    ui.accountNote = describe(err);
  }
  if (!$("#settings").hidden) paintAccountOptions();
}

// Runs something from the account options, then repaints with what it said or how it failed.
async function accountAction(action) {
  ui.accountNote = "";
  try {
    ui.accountNote = (await action()) ?? "";
  } catch (err) {
    if (!dismissed(err)) ui.accountNote = err.name === "OperationError" ? t("errRecovery") : describe(err);
  }
  paintSettings();
}

// Only turning sharing on publishes a link; a change updates one still published, so a device behind cannot
// bring back a link taken down elsewhere.
async function setShare(share, { create = false } = {}) {
  const text = shareText(share);
  const body = await sealWithKey(text, share.key);
  if (create) ui.links.share = (await publishLink("share", secret(SESSION_KEY), body)).token;
  else if (!(await refreshLink("share", body))) return;
  ui.sent.share = `${share.key}:${text}`;
  store.commit({ t: "share", share });
}

const TOGGLES = {
  feed: async (on) => {
    if (on) {
      ui.links.feed = (await publishLink("feed", secret(SESSION_KEY), feedBody())).token;
      ui.sent.feed = feedSource();
    } else {
      await removeLink("feed", secret(SESSION_KEY));
      delete ui.links.feed;
    }
  },
  share: async (on) => {
    if (on) return setShare(sharing() ?? { key: newKey(), ids: activeHabits().map((h) => h.id), name: "" }, { create: true });
    await removeLink("share", secret(SESSION_KEY));
    delete ui.links.share;
    store.commit({ t: "share", share: null });
  },
  remind: async (on) => {
    if (on) await setDeviceReminders(secret(SESSION_KEY), remindTimes());
    else await stopDeviceReminders(secret(SESSION_KEY));
    ui.sent.remind = on ? remindSource() : undefined;
    settings.remind = on;
    saveSettings();
    tellWorker();
  },
};

// A sync with nothing new never decrypts, so the passphrase is checked against the data before it gets a key:
// a mistyped one would replace the good key.
async function makeRecovery() {
  await store.sync();
  if (ui.status.state !== "synced") return t("recoveryNeedsSync");
  if (!(await store.opens())) return t("errPassphrase");
  const code = newRecoveryCode();
  await saveRecovery(secret(SESSION_KEY), await wrap(secret(PASS_KEY), code));
  return t("recoveryMade", { code: formatCode(code) });
}

async function useRecovery(code) {
  let sealed;
  try {
    sealed = await readRecovery(secret(SESSION_KEY));
  } catch (err) {
    if (err.status === 404) return t("noRecovery");
    throw err;
  }
  const passphrase = await unwrap(sealed, cleanCode(code));
  $("#passphrase").value = passphrase;
  saveSecret(PASS_KEY, passphrase);
  ui.recovering = false;
  store.sync();
  return t("recovered");
}

async function addPasskey() {
  await createPasskey(secret(SESSION_KEY));
  ui.passkeys = { ...ui.passkeys, count: ui.passkeys.count + 1 };
  return t("passkeyAdded");
}

async function dropPasskeys() {
  const before = ui.passkeys.count;
  ui.passkeys = { ...ui.passkeys, ...(await removePasskeys(secret(SESSION_KEY))) };
  return t("passkeysRemoved", { count: before - ui.passkeys.count });
}

function paintPasskeyButtons() {
  $("#passkeyButtons").hidden = inAccount() || settings.mode !== "account" || !window.PublicKeyCredential;
  $("#passkeyButtons").replaceChildren(
    textButton(t("passkeySignIn"), () => passkeyAccount(usePasskey), { small: true }),
    textButton(t("passkeyNew"), () => passkeyAccount(createPasskey), { small: true }),
  );
}

function paintAccountOptions() {
  const box = $("#accountOptions");
  if (!inAccount()) return box.replaceChildren();
  if (!ui.links) {
    loadAccountInfo().then(paintAccountOptions, () => {});
    return box.replaceChildren();
  }
  const toggle = (label, checked, onchange) => el("label", { class: "check" }, [el("input", { type: "checkbox", checked, onchange }), el("span", { textContent: label })]);
  const address = (url) => el("input", { readOnly: true, value: url, "aria-label": t("linkAddress"), onfocus: (e) => e.target.select() });
  const hint = (text) => el("p", { class: "hint", textContent: text });
  const publish = (kind) => (e) => accountAction(() => TOGGLES[kind](e.target.checked));
  // A passkey-only account keeps the passkey it is signed in with.
  const { count, google } = ui.passkeys;
  const share = ui.links.share && sharing();
  const rows = [
    el("div", { class: "row" }, [
      window.PublicKeyCredential ? textButton(t("addPasskey"), () => accountAction(addPasskey), { small: true }) : null,
      count > (google ? 0 : 1) ? textButton(t(google ? "removePasskeys" : "removeOtherPasskeys"), () => accountAction(dropPasskeys), { small: true }) : null,
      textButton(t("newRecovery"), () => accountAction(makeRecovery), { small: true }),
    ]),
    toggle(t("feedToggle"), Boolean(ui.links.feed), publish("feed")),
    ...(ui.links.feed ? [address(feedUrl(ui.links.feed)), hint(t("feedHint"))] : []),
    toggle(t("shareToggle"), Boolean(share), publish("share")),
  ];
  if (share) {
    const name = el("input", {
      value: share.name ?? "",
      maxLength: 60,
      placeholder: t("shareName"),
      "aria-label": t("shareName"),
      onchange: () => accountAction(() => setShare({ ...share, name: name.value.trim() })),
    });
    const pick = (id, shown) => accountAction(() => setShare({ ...share, ids: shown ? [...share.ids, id] : share.ids.filter((x) => x !== id) }));
    rows.push(address(shareUrl()), hint(t("shareHint")), name, el("div", { class: "row" }, activeHabits().map((h) => toggle(habitName(h), share.ids.includes(h.id), (e) => pick(h.id, e.target.checked)))));
  }
  if (canRemind()) rows.push(toggle(t("remindToggle"), Boolean(settings.remind), publish("remind")), hint(t("remindHint")));
  if (canRemind() && settings.remind) {
    const nudge = el("input", {
      type: "time",
      value: settings.nudge ?? "",
      onchange: () => {
        settings.nudge = nudge.value || undefined;
        saveSettings();
        accountAction(() => TOGGLES.remind(true));
      },
    });
    rows.push(labelled(t("nudgeLabel"), nudge), hint(t("nudgeHint")));
  }
  if (ui.accountNote) rows.push(el("p", { class: "hint", role: "status", textContent: ui.accountNote }));
  box.replaceChildren(...rows);
}

function paintRecovery() {
  const code = el("input", { placeholder: t("recoveryCode"), "aria-label": t("recoveryCode"), autocomplete: "off", spellcheck: false });
  $("#recoveryBox").hidden = !inAccount();
  $("#recoveryBox").replaceChildren(
    ...(ui.recovering
      ? [code, el("button", { type: "button", class: "btn", textContent: t("recover"), onclick: () => accountAction(() => useRecovery(code.value)) })]
      : [textButton(t("forgot"), () => {
        ui.recovering = true;
        paintSettings();
      }, { small: true })]),
  );
}

async function signOutAccount() {
  if (store.hasPending() && ui.confirm !== "signOut") {
    await store.sync();
    if (store.hasPending()) return setConfirm("signOut", paintSettings);
  }
  const token = secret(SESSION_KEY);
  // Reminders belong to this browser, so they stop with the session.
  if (token && settings.remind && canRemind()) await stopDeviceReminders(token).catch(() => {});
  clearDevice();
  if (token) signOut(token).catch(() => {});
}

// Leaves nothing of the account on this device: data, passphrase, email and sign-in.
function clearDevice() {
  ui.confirm = null;
  store.reset();
  for (const key of SECRET_KEYS) saveSecret(key, "");
  $("#passphrase").value = "";
  forgetAccountInfo();
  ui.accountNote = "";
  settings.remind = false;
  settings.sub = "";
  saveSettings();
  paintSettings();
  store.sync();
}

async function removeAccount() {
  try {
    await deleteAccount(secret(SESSION_KEY));
  } catch (err) {
    return showStatus("error", err);
  }
  clearDevice();
}

// Synced like any edit, so the account and other devices are emptied too; settings and sign-in stay.
function eraseData() {
  const before = structuredClone(data());
  undoable(t("dataErased"), [{ t: "erase" }], () => store.commit({ t: "import", data: before }));
  paintSettings();
}

// Typing the passphrase, or a word when there is none, arms the button.
function guardedConfirm(label, run) {
  const passphrase = secret(PASS_KEY);
  const word = t("confirmWord");
  const matches = () => (passphrase ? input.value === passphrase : input.value.trim().toLowerCase() === word);
  const [go, cancel] = confirmButtons(label, run, paintSettings);
  go.disabled = true;
  const prompt = passphrase ? t("typePassphrase") : t("typeWord", { word });
  const input = el("input", {
    type: passphrase ? "password" : "text",
    class: "unit-input confirm-input",
    // Password managers ignore "off" and could fill the passphrase in, skipping the point of typing it.
    autocomplete: "new-password",
    spellcheck: false,
    oninput: () => {
      go.disabled = !matches();
    },
    onkeydown: (e) => {
      if (e.key === "Escape") cancel.click();
      if (e.key === "Enter" && matches()) go.click();
    },
  });
  queueMicrotask(() => input.focus());
  return [el("label", { class: "confirm-label" }, [el("span", { class: "hint", textContent: prompt }), input]), go, cancel];
}

function paintDangerZone(signedIn) {
  const action = (key, label, confirmLabel, run) =>
    ui.confirm === key ? guardedConfirm(confirmLabel, run) : [textButton(label, () => setConfirm(key, paintSettings), { danger: true })];
  $("#eraseActions").replaceChildren(...action("erase", t("eraseData"), t("eraseConfirm"), eraseData));
  $("#deleteAccountBlock").hidden = !signedIn;
  $("#deleteAccountActions").replaceChildren(...(signedIn ? action("deleteAccount", t("deleteAccount"), t("deleteAccountConfirm"), removeAccount) : []));
}

function paintSettings() {
  const mode = settings.mode;
  const signedIn = Boolean(secret(SESSION_KEY));
  const email = secret(EMAIL_KEY);
  paintPasskeyButtons();
  paintAccountOptions();
  paintRecovery();
  $("#syncMode").value = mode;
  $("#noneHint").hidden = mode !== "none";
  $("#accountBlock").hidden = mode !== "account";
  $("#passphraseBlock").hidden = mode === "none";
  $("#accountHint").hidden = signedIn;
  $("#googleButton").hidden = signedIn;
  // An account's data stays on the device after its session ends, so Sign out stays reachable.
  $("#signedIn").hidden = !settings.sub;
  $("#signedInAs").textContent = email ? t(signedIn ? "signedInAs" : "sessionEnded", { email }) : t(signedIn ? "signedInPasskey" : "accountOnDevice");
  $("#accountActions").replaceChildren(
    ...(ui.confirm === "signOut"
      ? confirmButtons(t("signOutDiscard"), signOutAccount, paintSettings)
      : [el("button", { type: "button", class: "btn", textContent: t("signOut"), onclick: signOutAccount })]),
  );
  paintDangerZone(signedIn);
  // Google's script loads only once someone looks at the sign-in, not on every visit.
  if (mode === "account" && !signedIn && !$("#settings").hidden) renderGoogleButton();
}

function initSettings() {
  const passphrase = $("#passphrase");
  const remember = $("#remember");
  passphrase.value = secret(PASS_KEY);
  remember.checked = settings.remember;

  $("#syncMode").addEventListener("change", (e) => {
    settings.mode = e.target.value;
    ui.confirm = null;
    saveSettings();
    paintSettings();
    store.sync();
  });
  // Saved once typing ends: a save in the middle could seal new data with half a passphrase.
  passphrase.addEventListener("change", () => saveSecret(PASS_KEY, passphrase.value));
  remember.addEventListener("change", () => {
    settings.remember = remember.checked;
    saveSettings();
    for (const key of SECRET_KEYS) saveSecret(key, secret(key));
  });
  passphrase.addEventListener("change", () => store.sync());
  $("#syncNow").addEventListener("click", () => store.sync());
  $("#forget").addEventListener("click", () => {
    passphrase.value = "";
    saveSecret(PASS_KEY, "");
    store.sync();
  });
  $("#exportData").addEventListener("click", exportData);
  $("#exportMetrics").addEventListener("click", exportMetrics);
  $("#calendarFile").addEventListener("click", () => download(new Blob([toIcs(data())], { type: "text/calendar" }), "habit-tracker.ics"));
  const picker = $("#importFile");
  $("#importData").addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => {
    const [file] = picker.files;
    picker.value = "";
    if (file) importData(file);
  });
  initInstall();

  paintSettings();
  // An account that cannot sync yet opens on its settings, unless the address asked for a view.
  if (settings.mode !== "none" && !config().ready && !location.hash) history.replaceState(null, "", "#settings");
}

// Arrow keys step through the days on Today, unless focus is somewhere they already mean something.
function stepDays(e) {
  if (currentView() !== "today" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  if (e.target.closest?.("input, select, textarea, [contenteditable], [role=group]")) return;
  const now = today();
  if (e.key === "ArrowLeft") ui.day = addDays(ui.day, -1);
  else if (e.key === "ArrowRight" && ui.day < now) ui.day = addDays(ui.day, 1);
  else return;
  e.preventDefault();
  render();
}

// Only browsers that fire beforeinstallprompt can install from a button; the rest use their own menu.
function initInstall() {
  const button = $("#installApp");
  let prompt = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event;
    button.hidden = false;
  });
  window.addEventListener("appinstalled", () => (button.hidden = true));
  button.addEventListener("click", async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice;
    prompt = null;
    button.hidden = true;
  });
}

$("#appVersion").textContent = `v${VERSION}`;
$("#language").value = startLanguage(read(local, LANG_KEY));
tellWorker();
$("#language").addEventListener("change", (e) => changeLanguage(e.target.value));
// theme.js applies it on load, before the first paint.
$("#theme").value = read(local, THEME_KEY) || "";
$("#theme").addEventListener("change", (e) => {
  write(local, THEME_KEY, e.target.value);
  globalThis.setTheme?.(e.target.value);
});
applyTranslations();
initSettings();
document.addEventListener("keydown", stepDays);
window.addEventListener("hashchange", () => {
  ui.confirm = null;
  if (currentView() !== "habits") ui.returnTo = null;
  render();
  window.scrollTo(0, 0);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") {
    if (store.hasPending()) store.sync();
    return;
  }
  rollOver();
  render();
  store.refresh();
});
// A timer started or stopped in another tab.
window.addEventListener("storage", (e) => {
  if (e.key !== TIMER_KEY) return;
  ui.timer = loadTimer();
  render();
});
setInterval(() => {
  if (ui.lastSeenDay !== today()) {
    rollOver();
    render();
  }
  const node = ui.timer && document.querySelector("[data-timer]");
  if (node) node.textContent = timerLabel();
}, 1000);
navigator.serviceWorker?.register("sw.js").catch(() => {});
paintStatus();
await store.ready();
storeReady = true;
render();
store.sync();
