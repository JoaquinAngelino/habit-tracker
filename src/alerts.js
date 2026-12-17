import { $, el, icon, iconButton } from "./ui.js";
import { alertsFor, reminderPlan, habitAt, periodCount } from "./lib.js";
import { t } from "./i18n.js";
import { today, ui, settings, data, fmtDay, units, habitName, streakOf, amountText, labelled, textButton, currentView, render } from "./shared.js";
import { remindState, setRemind, setNudge } from "./settings.js";

const MAX_BADGE = 9;
let dialog = null;
// What turning reminders on or off from here had to say.
let said = "";
// The control focus goes back to once it can be used again.
let waiting = null;

const clock = () => new Date().toTimeString().slice(0, 5);
const taskTitle = (task) => task.title.trim() || t("untitledTask");
const pending = () => (ui.storeReady ? alertsFor(data(), today(), clock(), { nudge: settings.nudge, streakOf: (h) => streakOf(h).current }) : []);

function open(view, id, part) {
  dialog.close();
  if (view === "today") ui.day = today();
  else ui.taskFilter = "all";
  ui.reveal = id;
  ui.focus = `${id}:${part}`;
  if (currentView() === view) render();
  else location.hash = `#${view}`;
}

function alertRow({ kind, habit, task, streak }) {
  const row = (title, reason, onclick) =>
    el("button", { type: "button", class: "row-toggle alert-item", "data-focus-key": `alerts:${(habit ?? task).id}`, onclick }, [
      el("span", { class: "row-text" }, [el("span", { class: "item-title", textContent: title }), el("span", { class: "hint", textContent: reason })]),
      icon("right"),
    ]);
  if (kind === "overdue") return row(taskTitle(task), t("overdue", { date: fmtDay(task.due, { month: "short", day: "numeric" }) }), () => open("tasks", task.id, "toggle"));
  const rule = habitAt(habit, today());
  const reason = kind === "streak"
    ? t("alertStreak", { units: units(streak.count, streak.unit) })
    : t("alertLimit", { used: amountText(rule, periodCount(data(), habit, today())), limit: amountText(rule, rule.limit) });
  return row(habitName(habit), reason, () => open("today", habit.id, "tape"));
}

function nextReminder() {
  const now = clock();
  const next = reminderPlan(data(), today(), { nudge: settings.nudge }).items
    .filter((x) => x.date > today() || x.time > now)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))[0];
  if (!next) return t("remindNone");
  const what = next.kind === "nudge" ? t("eveningCheck") : next.kind === "habit" ? next.habits.map(habitName).join(", ") : next.tasks.map(taskTitle).join(", ");
  return t("remindNext", { what, when: next.date === today() ? next.time : `${fmtDay(next.date)}, ${next.time}` });
}

async function change(run) {
  said = "";
  const going = run();
  paintPanel();
  said = (await going) ?? "";
  render();
}

function reminderRows() {
  const hint = (text) => el("p", { class: "hint", textContent: text });
  const state = remindState();
  if (state === "unsupported") return [hint(t("remindUnsupported"))];
  if (state === "install") return [hint(t("installIos"))];
  if (state === "blocked") return [hint(t("remindBlocked"))];
  if (state === "account") {
    const setUp = () => {
      dialog.close();
      location.hash = "#settings";
    };
    return [hint(t("remindNeedsAccount")), textButton(t("setUpAccount"), setUp, { focusKey: "alerts:account" })];
  }
  const on = state === "on";
  const toggle = el("input", { type: "checkbox", checked: on, disabled: ui.busy, "data-focus-key": "alerts:remind", onchange: () => change(() => setRemind(toggle.checked)) });
  const nudge = el("input", { type: "time", value: settings.nudge ?? "", disabled: ui.busy, "data-focus-key": "alerts:nudge", onchange: () => change(() => setNudge(nudge.value)) });
  return [
    on ? el("p", { textContent: nextReminder() }) : null,
    el("label", { class: "check" }, [toggle, el("span", { textContent: t("remindToggle") })]),
    on ? labelled(t("nudgeLabel"), nudge) : null,
    said ? el("p", { class: "hint", role: "status", textContent: said }) : null,
  ].filter(Boolean);
}

function paintPanel(list = pending()) {
  if (!dialog) return;
  const active = document.activeElement;
  // A repaint would drop a time half typed.
  if (active?.type === "time" && dialog.contains(active) && !ui.busy) return;
  const key = active === dialog ? waiting : dialog.contains(active) ? active.dataset.focusKey : null;
  dialog.firstChild.replaceChildren(
    el("div", { class: "alerts-head" }, [
      el("h2", { class: "modal-title", id: "alertsTitle", textContent: t("alerts") }),
      iconButton("x", t("close"), () => dialog.close(), { "data-focus-key": "alerts:close" }),
    ]),
    el("section", { class: "alerts-part" }, list.length ? [el("h3", { class: "section-label", textContent: t("needsYou") }), el("div", {}, list.map(alertRow))] : [el("p", { class: "hint", textContent: t("alertsClear") })]),
    el("section", { class: "alerts-part" }, [el("h3", { class: "section-label", textContent: t("reminders") }), ...reminderRows()]),
  );
  if (!key) return;
  const node = dialog.querySelector(`[data-focus-key="${CSS.escape(key)}"]:not(:disabled)`);
  waiting = node ? null : key;
  (node ?? dialog).focus();
}

export function paintAlerts() {
  const list = pending();
  const bell = $("#bell");
  const label = list.length ? t("alertsCount", { count: list.length }) : t("alerts");
  bell.setAttribute("aria-label", label);
  bell.title = label;
  $("#bellCount").textContent = list.length > MAX_BADGE ? `${MAX_BADGE}+` : list.length || "";
  paintPanel(list);
}

function openAlerts() {
  if (dialog) return;
  said = "";
  waiting = null;
  const root = document.documentElement;
  const onclose = () => {
    dialog.remove();
    dialog = null;
    root.classList.toggle("dialog-open", Boolean($("dialog[open]")));
  };
  dialog = el("dialog", { class: "modal alerts", tabIndex: -1, "aria-labelledby": "alertsTitle", onclose }, [el("div", { class: "alerts-body" })]);
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.style.setProperty("--below", `${$(".topbar").getBoundingClientRect().bottom}px`);
  paintPanel();
  dialog.showModal();
  root.classList.add("dialog-open");
}

export function initAlerts() {
  $("#bell").addEventListener("click", openAlerts);
  window.addEventListener("hashchange", () => dialog?.close());
  // A streak comes to be at risk as the evening begins, with nothing edited.
  let minute = clock();
  setInterval(() => {
    if (minute === clock()) return;
    minute = clock();
    paintAlerts();
  }, 1000);
}
