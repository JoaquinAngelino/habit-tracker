import { el, icon, iconButton, mark, lane, toast } from "./ui.js";
import { sortTasks, addDays, weekStart, uid, entry, note, isDone, isAmount, periodCount, canSchedule, isSkipped, isOnBreak, isOff, timerMinutes, habitAt, MIN_DATE, isTracked, sessionsOn, sessionItems, sessionValue, measureOf, countSessions, handAdded, doneOn, timesOn, periodTarget, periodOf, overOn, isUpcoming } from "./lib.js";
import { records, newRecords, weekSummary } from "./insights.js";
import { measureDefs } from "./metrics.js";
import { local, read, write } from "./storage.js";
import { t } from "./i18n.js";
import { TIMER_KEY, PROGRESS_TAB_KEY, TEMPLATES, today, ui, loadTimer, store, data, habits, activeHabits, fmtDay, num, percent, units, habitName, unitOf, tagsOf, tagName, groupOf, remember, rememberAll, streakOf, habitStreakText, textButton, itemRow, commitAll, undoable, amountText, limited, measureLabel, measureText, moodText, energyText, factsOf, tenth, spanText, deltaMark, labelled, render } from "./shared.js";
import { dueRow } from "./tasks.js";
import { addHabit, startDraft } from "./habits.js";

const SUMMARY_KEY = "ht.summarySeen";

const QUICK_MINUTES = [15, 30, 45, 60];

const MOODS = [1, 2, 3, 4, 5];

const byTime = (list) => [...list].sort((a, b) => (a.time || "~").localeCompare(b.time || "~"));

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
  const count = (list.length ? countSessions(rule, list.map(sessionValue)) : 0) + handAdded(data(), habit.id, date);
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

function tapeState(habit, value, day) {
  if (habit.type !== "avoid") return isDone(habit, value) ? "done" : "todo";
  return overOn(data(), habit, day) ? "slipped" : "clean";
}

const TAPE_TITLES = { slipped: "undoSlip", clean: "logSlip", done: "markUndone", todo: "markDone" };
const TAPE_TONES = { slipped: " is-slip", done: " is-done", clean: " is-done", todo: "" };
const tapeTone = (state, id) => TAPE_TONES[state] + (state === "done" && ui.popped === id ? " is-popping" : "");

// Takes the habit, not that day's rules, so what it logs is recorded against the whole habit.
function todayTape(habit, day, value) {
  const rule = habitAt(habit, day);
  const state = tapeState(rule, value, day);
  const tone = tapeTone(state, habit.id);
  if (isAmount(rule) || limited(rule)) {
    // A weekly or monthly limit is shown beside the row, as the day's amount is only part of it.
    const of = isAmount(rule) ? rule.target || 1 : periodOf(rule) === "day" ? rule.limit : null;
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
    onclick: () => {
      if (value <= 1) return setLog(habit, day, value ? 0 : 1);
      const log = (v) => ({ t: "log", date: day, id: habit.id, v });
      undoable(t("clearedLog", { name: habitName(habit) }), [log(0)], () => store.commit(log(value)));
    },
  });
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
export const timerLabel = () => t("stopTimer", { time: clock(Date.now() - ui.timer.at) });

function saveTimer(timer) {
  ui.timer = timer;
  write(local, TIMER_KEY, timer ? JSON.stringify(timer) : null);
}

// Logged on the day it started. Read again first: another tab may have stopped or replaced it.
// `next` is the timer to start in its place, so stopping one and starting another repaints once.
function stopTimer(next = null) {
  const timer = loadTimer();
  saveTimer(next);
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
    onclick: () => stopTimer(running ? null : { id: habit.id, at: Date.now(), day: today() }),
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
    oninput: () => save(input.value, { typing: true }),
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

// Open tasks already started, counted per linked habit once for all of Today's rows.
const openTasksByHabit = () => rememberAll("openTasksByHabit", "", () => {
  const counts = new Map();
  for (const x of data().tasks) if (x.habitId && !x.done && !isUpcoming(x, today())) counts.set(x.habitId, (counts.get(x.habitId) ?? 0) + 1);
  return counts;
});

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
  const linkedTasks = openTasksByHabit().get(habit.id);
  if (linkedTasks) marks.push(el("a", { class: "mark", href: "#tasks", textContent: t("linkedTasks", { count: linkedTasks }) }));
  const dayOff = isOff(d, habit, day);
  if (!value && dayOff) marks.push(mark(offMark(d, habit, day)));
  const links = [];
  // Skip and its undo share a key, so focus follows the row to the lane it moves to.
  const skipKey = `${habit.id}:skip`;
  if (isSkipped(d, habit.id, day)) links.push(textButton(t("undoSkip"), () => setSkip(habit, day, false), { small: true, focusKey: skipKey }));
  else if (canSchedule(rule) && !isDone(rule, value) && !dayOff) links.push(textButton(t("skip"), () => setSkip(habit, day, true), { small: true, focusKey: skipKey }));

  const noteInput = noteField(habit, day);
  if (!noteInput) links.push(textButton(t("addNote"), () => openNote(habit, day), { small: true, focusKey: `${habit.id}:addNote` }));

  const actions = [];
  // Times logged without amounts, by an older version or before tracking began, stay countable by hand.
  const countedByHand = isTracked(rule) && value > 0 && !sessionsOn(d, habit.id, day).length;
  const withSessions = isTracked(rule) && !countedByHand;
  if (countedByHand) marks.push(mark(t("loggedUntimed")));
  if (rule.type === "timer") {
    if (day === today()) actions.push(timerButton(habit));
  } else if (!withSessions && (rule.type === "amount" || rule.type === "weekly" || rule.type === "monthly" || limited(rule))) {
    const less = () => {
      // At zero the button goes disabled and could not keep focus.
      if (value <= 1) ui.focus = `${habit.id}:plus`;
      setLog(habit, day, Math.max(0, value - 1));
    };
    actions.push(
      iconButton("minus", t("oneLess"), less, { disabled: !value, "data-focus-key": `${habit.id}:minus` }),
      iconButton("plus", t("oneMore"), () => setLog(habit, day, value + 1), { "data-focus-key": `${habit.id}:plus` }),
    );
  }
  return itemRow({
    id: habit.id,
    tape: withSessions ? sessionTape(habit, rule, day) : todayTape(habit, day, value),
    body: [
      el("p", { class: "item-title", textContent: habitName(habit) }),
      el("p", { class: "item-marks" }, marks),
      withSessions ? el("div", { class: "session-form" }, sessionInput(habit, rule, day)) : null,
      noteInput,
      links.length ? el("p", { class: "item-links" }, links) : null,
    ],
    side: actions.length ? el("div", { class: "item-actions" }, actions) : null,
  });
}

function sessionText(habit, rule, item) {
  const extra = (habit.measures ?? []).filter((m) => measureOf(item, m.id) != null).map((m) => measureText(habit, m, measureOf(item, m.id)));
  return [amountText(rule, item.v), ...extra].join(" · ");
}

// Each session logged that day; a short one shows it did not reach the minimum. With other measures a session
// opens to be edited, else it is removed.
function sessionMarks(habit, rule, day) {
  const editable = Boolean(habit.measures?.length);
  return sessionItems(data(), habit.id, day).map((item, i, all) => {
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
        if (!editable) {
          ui.focus = all.length > 1 ? `${habit.id}:session${Math.min(i, all.length - 2)}` : `${habit.id}:session`;
          return removeSession(habit, day, i);
        }
        ui.sessionEdit = editing ? null : { id: habit.id, date: day, index: i };
        delete ui.sessionDrafts[`${habit.id}:${day}`];
        ui.focus = `${habit.id}:session`;
        render();
      },
    }, [el("span", { textContent: text }), editable ? null : icon("x")]);
  });
}

function sessionTape(habit, rule, day) {
  const count = timesOn(data(), rule, day);
  const state = count ? "done" : "todo";
  return el("span", { class: `tape item-tape${tapeTone(state, habit.id)}`, textContent: t(`tape_${state}`) + (count > 1 ? ` ×${count}` : "") });
}

function sessionInput(habit, rule, day) {
  const edit = ui.sessionEdit?.id === habit.id && ui.sessionEdit.date === day ? ui.sessionEdit : null;
  const item = edit ? sessionItems(data(), habit.id, day)[edit.index] : null;
  if (edit && !item) ui.sessionEdit = null;
  const measures = habit.measures ?? [];
  const slot = `${habit.id}:${day}`;
  const draft = ui.sessionDrafts[slot];
  const field = (key, value, label, placeholder) => {
    const input = el("input", {
      type: "number",
      class: "num-input",
      min: 0,
      step: "any",
      inputMode: "decimal",
      value: draft?.values[key] ?? value ?? "",
      placeholder,
      "aria-label": label,
      "aria-invalid": draft?.invalid === key ? "true" : null,
      "data-focus-key": key,
      oninput: () => {
        const now = (ui.sessionDrafts[slot] ??= { values: {}, invalid: null });
        now.values[key] = input.value;
        if (now.invalid === key) now.invalid = null;
        input.removeAttribute("aria-invalid");
      },
      onkeydown: (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        save();
      },
    });
    return input;
  };
  const mainKey = `${habit.id}:session`;
  const main = field(mainKey, item?.v, t("sessionAmountFor", { name: habitName(habit) }), unitOf(rule) || "0");
  // `list` is read-only as a property.
  if (rule.track === "time") main.setAttribute("list", "quickMinutes");
  const extras = measures.map((m) => {
    const { name, unit } = measureLabel(habit, m);
    return [m, field(`${habit.id}:m:${m.id}`, item && measureOf(item, m.id), t("measureFor", { measure: name, name: habitName(habit) }), unit || name)];
  });
  const values = () => Object.fromEntries(extras.filter(([, input]) => input.value !== "" && Number(input.value) >= 0).map(([m, input]) => [m.id, Number(input.value)]));
  const save = () => {
    const amount = Number(main.value);
    if (!Number.isFinite(amount) || amount <= 0) {
      (ui.sessionDrafts[slot] ??= { values: {}, invalid: null }).invalid = mainKey;
      main.setAttribute("aria-invalid", "true");
      return main.focus();
    }
    delete ui.sessionDrafts[slot];
    ui.focus = mainKey;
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
    delete ui.sessionDrafts[slot];
    ui.focus = `${habit.id}:session${edit.index}`;
    render();
  };
  const labelledField = (name, input) => (measures.length ? labelled(name, input, "", "session-field") : input);
  const inputs = el("div", { class: "session-fields" }, [labelledField(measureLabel(habit, { id: "main" }).name, main), ...extras.map(([m, input]) => labelledField(measureLabel(habit, m).name, input))]);
  if (item) {
    return [inputs, el("div", { class: "row" }, [
      el("button", { type: "button", class: "btn", textContent: t("save"), onclick: save }),
      textButton(t("removeOne"), () => {
        ui.sessionEdit = null;
        delete ui.sessionDrafts[slot];
        ui.focus = mainKey;
        removeSession(habit, day, edit.index);
      }, { small: true, danger: true }),
      textButton(t("cancel"), close, { small: true }),
    ])];
  }
  return [inputs, el("div", { class: "row" }, [
    el("button", { type: "button", class: "btn", "data-focus-key": `${habit.id}:addSession`, onclick: save }, [icon("plus"), el("span", { textContent: t("addSession") })]),
    rule.track === "time" && day === today() ? timerButton(habit) : null,
  ])];
}

function groupLane(name, list, day) {
  const d = data();
  const done = list.filter((h) => doneOn(d, habitAt(h, day), day)).length;
  // A tracked habit is done by a session long enough, which marking it can't give.
  const todo = list.filter((h) => habitAt(h, day).type === "check" && !isTracked(habitAt(h, day)) && !entry(d, h.id, day));
  const log = (v) => todo.map((h) => ({ t: "log", date: day, id: h.id, v }));
  const doAll = () => {
    // The button goes once nothing is left to mark.
    ui.focus = `${todo[0].id}:tape`;
    const record = commitWithRecords(todo, day, () => commitAll(log(1)));
    toast([t("markedDone", { count: todo.length }), record].filter(Boolean).join(" · "), { action: t("undo"), onAction: () => commitAll(log(0)) });
  };
  return completed(lane("green", name, {
    count: t("doneCount", { done, total: list.length }),
    tools: todo.length > 1 ? [textButton(t("doAll"), doAll, { small: true, focusKey: `group:${name}:doAll` })] : [],
    rows: list.map((h) => todayRow(h, day)),
  }), list, done);
}

function completed(section, list, done) {
  if (list.length && done === list.length && list.some((h) => h.id === ui.popped)) section.classList.add("just-completed");
  return section;
}

export function startRow(own, hint = null) {
  return el("div", { class: "item onboarding" }, [
    hint ? el("p", { class: "hint", textContent: hint }) : null,
    el("p", {}, [`${t("startWith")} `, el("button", { type: "button", class: "btn-text btn-inline", textContent: t("createOwn"), onclick: own }), "."]),
    el("div", { class: "chips" }, TEMPLATES.map((x) => el("button", { type: "button", class: "chip", onclick: () => addHabit(x) }, [icon("plus"), el("span", { textContent: t(`tpl_${x.key}`) })]))),
  ]);
}

// A row of toggle buttons, as for weekdays or a 1 to 5 scale.
export function toggleRow(label, items) {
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
    oninput: () => set({ note: text.value }, { typing: true }),
    onkeydown: (e) => e.key === "Enter" && text.blur(),
  });
  const event = el("input", {
    class: "title-input note-input",
    value: current.event ?? "",
    maxLength: 60,
    placeholder: t("eventPlaceholder"),
    "aria-label": t("dayEvent"),
    "data-focus-key": "day:event",
    oninput: () => set({ event: event.value }, { typing: true }),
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

export function newTag(name) {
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
    ui.focus = "day:newTag";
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
    // The field that takes its place carries the same key.
    extra = textButton(t("newTag"), () => {
      ui.tagDraft = "";
      ui.focus = "day:newTag";
      render();
    }, { small: true, plus: true, focusKey: "day:newTag" });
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
    count: t("tasksDoneCount", { done: done.length, total: open.length + done.length }),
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
    min: MIN_DATE,
    max: now,
    tabIndex: -1,
    "aria-hidden": "true",
    onchange: () => picker.value && go(picker.value > now ? now : picker.value < MIN_DATE ? MIN_DATE : picker.value),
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
    ui.focus = "today:pick";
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
      el("div", { class: "row" }, [textButton(t("weekSummaryOpen"), open, { small: true, focusKey: "summary:open" }), textButton(t("dismiss"), close, { small: true, focusKey: "summary:dismiss" })]),
    ])],
  });
}

export function todayView() {
  const day = ui.day;
  const now = today();
  const started = byTime(activeHabits().filter((h) => h.start <= day));
  // A day off still lists the habit, apart, so it can be logged anyway; logging moves it back.
  const offHabits = started.filter((h) => !entry(data(), h.id, day) && !sessionsOn(data(), h.id, day).length && isOff(data(), h, day));
  const due = started.filter((h) => !offHabits.includes(h));
  const done = due.filter((h) => doneOn(data(), habitAt(h, day), day)).length;
  const groups = [...new Set(due.map(groupOf).filter(Boolean))];
  // `focus` names where focus goes when the button pressed will be gone or disabled.
  const go = (to, focus = null) => {
    ui.day = to;
    if (focus) ui.focus = focus;
    render();
  };
  const [before, after] = [addDays(day, -1), addDays(day, 1)];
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
        day !== now ? textButton(t("backToday"), () => go(now, "today:pick"), { small: true, focusKey: "today:back" }) : null,
        iconButton("left", t("prevDay"), () => go(before, before <= MIN_DATE ? "today:next" : null), { disabled: day <= MIN_DATE, "data-focus-key": "today:prev" }),
        iconButton("right", t("nextDay"), () => go(after, after >= now ? "today:prev" : null), { disabled: day >= now, "data-focus-key": "today:next" }),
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
