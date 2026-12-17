import { el, icon, signedMark, toast } from "./ui.js";
import { TYPES, localIso, isAmount, streak, rate, groupsOf, isTracked, periodOf } from "./lib.js";
import { logIndex, LOWER_BETTER, habitFacts, measureDefs, shownRate } from "./metrics.js";
import { createStore } from "./store.js";
import { local, session, read, write } from "./storage.js";
import { t, getLanguage, streakText } from "./i18n.js";

const CONFIG_KEY = "ht.config";
export const PASS_KEY = "ht.passphrase";
export const SESSION_KEY = "ht.session";
export const EMAIL_KEY = "ht.email";
// Changes whenever the device is signed out or given to another account, in any tab.
export const HOLDER_KEY = "ht.holder";

const MODES = ["account", "none"];
const VIEWS = ["today", "tasks", "progress", "habits", "settings"];
export const TIMER_KEY = "ht.timer";
export const PROGRESS_TAB_KEY = "ht.progressTab";

export const PROGRESS_TABS = ["overview", "byHabit", "performance", "journal"];

export const JOURNAL_PAGE = 30;

export const TEMPLATES = [
  { key: "water", type: "amount", target: 8, unit: "glasses" },
  { key: "read", type: "amount", target: 20, unit: "pages" },
  { key: "walk", type: "amount", target: 8000, unit: "steps" },
  { key: "exercise", type: "weekly", target: 3, track: "time" },
  { key: "meditate", type: "timer", target: 10 },
  { key: "journal", type: "check" },
  { key: "sleep", type: "check" },
  { key: "sugar", type: "avoid" },
];

export const today = () => localIso();
export const ui = {
  day: today(),
  lastSeenDay: today(),
  confirm: null,
  allDone: false,
  taskFilter: "all",
  goalDraft: null,
  noteOpen: null,
  openHabit: null,
  openTask: null,
  // Whether the habits list shows the arrows that move them.
  reorder: false,
  // The item just opened, to bring into view once painted.
  reveal: null,
  // Per habit, history shown or hidden by hand; otherwise it depends on how many habits there are.
  statsOpen: {},
  // Records already toasted this session, so redoing a log does not repeat one.
  announced: new Set(),
  // The measure each habit's performance chart shows, by habit id.
  perfMeasure: {},
  // The session being edited on Today: { id, date, index }.
  sessionEdit: null,
  // Session fields typed but not saved, by habit id and date: { values, invalid }, both by field key.
  sessionDrafts: {},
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
  // What a fresh sign-in is being waited for, to go on with once it is done.
  fresh: null,
  // A recovery key just made, shown until dismissed.
  recoveryCode: "",
  // An account action is under way, so its controls wait.
  busy: false,
  recovering: false,
  // What the account has published and its passkeys, as the server lists them; null until asked.
  links: null,
  passkeys: null,
  // What each published thing was last made from, so only a change is sent.
  sent: {},
  focus: null,
  status: { state: "off", err: null },
  syncedAt: null,
  // Set once the store has loaded what this device kept.
  storeReady: false,
};

export function loadTimer() {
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

export const settings = loadSettings();
// Another tab changed the account: its settings replace the ones this tab held.
export function reloadSettings() {
  for (const key of Object.keys(settings)) delete settings[key];
  Object.assign(settings, loadSettings());
}
export const saveSettings = () => write(local, CONFIG_KEY, JSON.stringify(settings));
export const secret = (key) => read(session, key) || read(local, key) || "";

export function saveSecret(key, value) {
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

export function config() {
  const passphrase = secret(PASS_KEY);
  if (settings.mode === "account") {
    const token = secret(SESSION_KEY);
    return { mode: "account", target: `account:${settings.sub}`, session: token, passphrase, ready: Boolean(settings.sub && token && passphrase) };
  }
  return { mode: "none" };
}

// render and showStatus live in modules that import this one, so app.js hands them over once.
let renderer = () => {};
export const render = () => renderer();
export const onRender = (fn) => {
  renderer = fn;
};
let statusShower = () => {};
export const onStatus = (fn) => {
  statusShower = fn;
};

export const store = createStore({ config, onChange: () => render(), onStatus: (state, err) => statusShower(state, err) });
export const data = () => store.data();
// Habit types from a newer version stay in the data but are not shown.
export const habits = () => data().habits.filter((h) => TYPES.includes(h.type));
export const activeHabits = () => habits().filter((h) => !h.archived);

export const formatters = new Map();
export function formatter(Kind, opts) {
  const key = `${Kind.name}:${getLanguage()}:${JSON.stringify(opts)}`;
  if (!formatters.has(key)) formatters.set(key, new Kind(getLanguage(), opts));
  return formatters.get(key);
}

export function fmtDay(iso, opts = { weekday: "short", month: "short", day: "numeric" }) {
  const [y, m, d] = iso.split("-").map(Number);
  return formatter(Intl.DateTimeFormat, opts).format(new Date(y, m - 1, d));
}

export const num = (n) => formatter(Intl.NumberFormat, { maximumFractionDigits: 1 }).format(n);
export const percent = (r) => (r == null ? "–" : formatter(Intl.NumberFormat, { style: "percent" }).format(shownRate(r)));
export const units = (count, unit) => t(unit, { count });
export const habitName = (habit) => habit.name.trim() || t("untitled");
export const unitOf = (habit) => (habit.type === "timer" || (isTracked(habit) && habit.track === "time") ? t("minutes") : (habit.unit ?? "").trim());
export const tagsOf = () => data().tags ?? [];
export const tagName = (tag) => tag.name.trim() || t("untitledTag");
export const groupOf = (habit) => (habit.group ?? "").trim();
// 2024 began on a Monday.
export const weekdayName = (i, weekday) => formatter(Intl.DateTimeFormat, { weekday }).format(new Date(2024, 0, 1 + i));

// Streaks and rates walk a habit's whole history, so they are recomputed only when that habit's data changes.
const memo = new Map();
const MEMO_MAX = 2000;
let memoDay = "";
// Every stamp carries the day, so a new day empties the lot; past the cap the oldest entry goes.
function memoized(key, stamp, compute) {
  if (memoDay !== today()) {
    memo.clear();
    memoDay = today();
  }
  const hit = memo.get(key);
  if (hit?.stamp === stamp) return hit.value;
  const value = compute();
  memo.delete(key);
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
  memo.set(key, { stamp, value });
  return value;
}
export const remember = (habit, name, compute) => memoized(`${name}:${habit.id}`, `${store.revision(habit.id)}:${today()}`, compute);
// For figures that read all the data: recomputed when any of it, the day or `scope` changes.
export const rememberAll = (name, scope, compute) => memoized(name, `${store.edits()}:${today()}:${scope}`, compute);
export const streakOf = (habit) => remember(habit, "streak", () => streak(data(), habit, today()));
export const rateOf = (habit, days) => remember(habit, `rate${days}`, () => rate(data(), habit, today(), days));

export const habitStreakText = (habit, s) => streakText(habit.type === "avoid", s);

export function textButton(label, onclick, { small = false, plus = false, danger = false, focusKey = null } = {}) {
  return el("button", { type: "button", class: `btn-text${small ? " btn-small" : ""}${danger ? " btn-danger" : ""}`, "data-focus-key": focusKey, onclick }, [
    plus ? icon("plus") : null,
    el("span", { textContent: label }),
  ]);
}

export function itemRow({ id, tape, body, side = null, closed = false, after = [] }) {
  return el("article", { class: `item${closed ? " is-closed" : ""}`, "data-id": id }, [
    el("div", { class: "item-main" }, [tape, el("div", { class: "item-body" }, body), side]),
    ...after,
  ]);
}

export const commitAll = (ops) => ops.forEach((op, i) => store.commit(op, { quiet: i < ops.length - 1 }));

export function undoable(text, ops, undo) {
  commitAll(ops);
  toast(text, { action: t("undo"), onAction: undo });
}

export const amountText = (rule, v) => `${num(v)} ${unitOf(rule)}`.trim();
export const limited = (rule) => rule.type === "avoid" && rule.limit > 0;
export const limitText = (habit) => (limited(habit) ? t("atMost", { amount: amountText(habit, habit.limit), per: t(`limitPer_${periodOf(habit)}`) }) : t("noneAllowed"));

// A measure's name and unit; the main one is the session's time or amount, a ratio is one measure per another.
export function measureLabel(habit, def) {
  if (def.id === "main") return { name: t(habit.track === "time" ? "measureTime" : "measureAmount"), unit: unitOf(habit) };
  if (def.id === "ratio") {
    const [a, b] = [def.of, def.per].map((id) => measureLabel(habit, measureDefs(habit).find((x) => x.id === id) ?? { id: "main" }));
    return { name: t("ratioName", { of: a.name, per: b.name }), unit: a.unit && b.unit ? `${a.unit}/${b.unit}` : "" };
  }
  return { name: def.name?.trim() || t("untitledMeasure"), unit: def.unit?.trim() ?? "" };
}

// Small ratios such as 0.15 km a minute need two decimals to show any change.
const measureNum = (v) => formatter(Intl.NumberFormat, { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 1 }).format(v);
export const measureText = (habit, def, v) => (v == null ? "–" : `${measureNum(v)} ${measureLabel(habit, def).unit}`.trim());

export const moodText = (m) => t(`mood_${m}`);
export const energyText = (m) => t("energyLevel", { level: m });

export function download(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

// The log is read once for all the habits whose figures have to be worked out again.
export function factsOf() {
  let index;
  return habits().map((h) => remember(h, "facts", () => habitFacts(data(), h, today(), (index ??= logIndex(data()))))).filter(Boolean);
}

export const shortDay = { month: "short", day: "numeric" };
export const longDay = { month: "short", day: "numeric", year: "numeric" };
export const tenth = (v) => Math.round(v * 10) / 10;

export function spanText(from, to) {
  if (from === to) return fmtDay(from, longDay);
  return `${fmtDay(from, from.slice(0, 4) === to.slice(0, 4) ? shortDay : longDay)} – ${fmtDay(to, longDay)}`;
}

export const PERCENT_KPIS = new Set(["rate", "onTime"]);

export function deltaMark(key, now, before) {
  if (now == null || before == null) return null;
  const diff = PERCENT_KPIS.has(key) ? Math.round((now - before) * 100) : tenth(now - before);
  return signedMark(diff, { wrap: PERCENT_KPIS.has(key) ? (value) => t("pts", { value }) : undefined, higherBetter: !LOWER_BETTER.has(key), format: num });
}

export const allGroups = () => [...new Set(habits().flatMap(groupsOf))].sort();

export function pillSelect(label, key, value, options, onchange) {
  const select = el("select", { class: "pill-select", "aria-label": label, "data-focus-key": key, onchange: () => onchange(select.value) },
    options.map(([v, text]) => el("option", { value: v, textContent: text })));
  select.value = value;
  return select;
}

export function habitKind(habit) {
  let kind = t(`type_${habit.type}`);
  if (habit.type === "weekly") kind += ` · ${t("perWeek", { count: habit.target })}`;
  if (habit.type === "monthly") kind += ` · ${t("perMonth", { count: habit.target })}`;
  if (isAmount(habit)) kind += ` · ${t("perDayUnit", { count: num(habit.target), unit: unitOf(habit) })}`;
  if (limited(habit)) kind += ` · ${limitText(habit)}`;
  if (isTracked(habit)) kind += ` · ${habit.minimum > 0 ? t("atLeastEach", { amount: amountText(habit, habit.minimum) }) : unitOf(habit) || habit.track === "time" ? t(`tracks_${habit.track}`, { unit: unitOf(habit) }) : t("tracks_amountPlain")}`;
  return kind;
}

export const labelled = (label, input, after = "", cls = "meta-group") =>
  el("label", { class: cls }, [el("span", { class: "meta-label", textContent: label }), input, after ? el("span", { class: "meta-label", textContent: after }) : null]);

// A form field: the label above its control, with any unit or wording after it.
export const formField = (label, control, { after = null, wide = false } = {}) =>
  el("label", { class: `form-field${wide ? " is-wide" : ""}` }, [
    el("span", { class: "form-label", textContent: label }),
    el("span", { class: "form-control" }, [control, typeof after === "string" ? el("span", { class: "meta-label", textContent: after }) : after]),
  ]);

// The same for several controls under one label.
export const formGroup = (label, children, cls = "") =>
  el("div", { class: `form-field is-group ${cls}`.trim(), role: "group", "aria-label": label }, [el("span", { class: "form-label", textContent: label }), ...children]);

export function editorSection(id, title, children) {
  return el("div", { class: "editor-section", role: "group", "aria-labelledby": id }, [el("h3", { class: "section-label", id, textContent: title }), ...children]);
}

// The whole row opens and closes its editor. `title` is a node, so it can follow what is typed below it.
export function rowToggle({ title, marks = [], open, controls, focusKey, onclick }) {
  return el("button", {
    type: "button",
    class: "row-toggle",
    "aria-expanded": String(open),
    "aria-controls": open ? controls : null,
    "data-focus-key": focusKey,
    onclick,
  }, [
    el("span", { class: "row-text" }, [title, marks.length ? el("span", { class: "item-marks" }, marks) : null]),
    icon(open ? "up" : "down"),
  ]);
}

// A text field saved as it is typed, without a repaint until it is left.
export function liveInput(props, save) {
  const input = el("input", { ...props, oninput: () => save(input.value), onchange: () => render() });
  return input;
}

// "#progress/journal" opens a view and, for Progress, one of its tabs.
export const route = () => location.hash.slice(1).split("/");
export const currentView = () => (VIEWS.includes(route()[0]) ? route()[0] : "today");
