import { el, iconButton, mark } from "./ui.js";
import { uid, isAmount, goalProgress, GOAL_UNITS, ALL_HABITS } from "./lib.js";
import { periodGoal, shownRate } from "./metrics.js";
import { t } from "./i18n.js";
import { today, ui, store, data, habits, fmtDay, num, percent, habitName, unitOf, rememberAll, textButton, itemRow, undoable, factsOf, longDay, deltaMark, pillSelect, render } from "./shared.js";

function goalUnit(habit, count) {
  if (isAmount(habit)) return unitOf(habit) || t("unit_total");
  return t(habit.type === "avoid" ? "unit_clean" : "unit_times", { count });
}

// Focus goes to the goal listed next to the one removed.
function goalRemove(goal) {
  const remove = () => {
    const all = data().goals;
    const at = all.findIndex((g) => g.id === goal.id);
    const near = all[at + 1] ?? all[at - 1];
    ui.focus = near ? `${near.id}:remove` : "goal:new";
    undoable(t("goalRemoved"), [{ t: "delGoal", id: goal.id }], () => store.commit({ t: "goal", goal }));
  };
  return el("div", { class: "item-x" }, [iconButton("x", t("removeGoal"), remove, { "data-focus-key": `${goal.id}:remove` })]);
}

// `fill` is a percentage; `pace` puts a marker from 0 to 1 along the bar, or none when null.
function progressBar(title, pct, fill, pace, paceTitle) {
  return el("div", { class: "bar", role: "progressbar", "aria-label": title, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct }, [
    el("span", { class: "bar-fill", style: `width:${fill}%` }),
    pace == null ? null : el("span", { class: "bar-pace", style: `left:${pace * 100}%`, title: paceTitle }),
  ]);
}

export function goalRow(goal, habit) {
  const p = rememberAll(`goal:${goal.id}`, JSON.stringify([goal]), () => goalProgress(data(), goal, habit, today()));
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
    unit: goalUnit(habit, goal.target),
    date: fmtDay(goal.deadline, { month: "short", day: "numeric", year: "numeric" }),
  });
  const open = p.status === "ahead" || p.status === "behind";
  const pct = Math.floor(p.pct * 100);
  return itemRow({
    id: goal.id,
    tape: el("span", { class: `tape item-tape${tone}`, textContent: `${pct}%` }),
    body: [
      el("p", { class: "item-title", textContent: title }),
      progressBar(title, pct, p.pct * 100, open ? p.expectedPct : null, t("pace")),
      el("p", { class: "item-marks" }, [
        mark(t("ofTarget", { done: num(p.done), target: num(goal.target) })),
        open ? mark(t("daysLeft", { count: p.daysLeft })) : null,
        status,
        open ? mark(p.eta ? t("etaOn", { date: fmtDay(p.eta, longDay) }) : t("etaNone"), p.eta && p.eta <= goal.deadline ? null : "red") : null,
      ]),
    ],
    side: goalRemove(goal),
  });
}

const GOAL_KINDS = ["total", "rate", "beat"];

export function goalForm(choices) {
  const draft = ui.goalDraft;
  const total = draft.kind === "total";
  const known = choices.some((h) => h.id === draft.habitId) || (!total && draft.habitId === ALL_HABITS);
  if (!known) draft.habitId = choices[0].id;
  const habit = choices.find((h) => h.id === draft.habitId);
  const rerender = (patch) => {
    Object.assign(draft, patch, { error: null });
    render();
  };
  // `draft.error` names the field Add goal turned down; typing in it takes the hint away.
  const invalid = (field) => (draft.error === field ? { "aria-invalid": "true", "aria-describedby": "goal-error" } : {});
  const typed = (field, value) => {
    draft[field] = value;
    if (draft.error === field) rerender({});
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
      ...invalid(field),
      oninput: () => typed(field, input.value),
    });
    return input;
  };
  const deadline = el("input", {
    type: "date",
    value: draft.deadline,
    min: today(),
    "aria-label": t("deadline"),
    "data-focus-key": "goal:deadline",
    ...invalid("deadline"),
    oninput: () => typed("deadline", deadline.value),
  });
  const reject = (field) => {
    draft.error = field;
    ui.focus = `goal:${field}`;
    render();
  };
  const add = () => {
    let goal;
    if (total) {
      const value = Number(draft.target);
      if (!(value > 0)) return reject("target");
      if (!draft.deadline || draft.deadline < today()) return reject("deadline");
      goal = { id: uid(), habitId: draft.habitId, target: value, start: today(), deadline: draft.deadline };
    } else {
      const pct = Number(draft.pct);
      if (draft.kind === "rate" && !(pct > 0 && pct <= 100)) return reject("pct");
      goal = { id: uid(), kind: draft.kind, habitId: draft.habitId, unit: draft.unit, ...(draft.kind === "rate" ? { target: pct / 100 } : {}) };
    }
    ui.goalDraft = null;
    ui.focus = `${goal.id}:remove`;
    store.commit({ t: "goal", goal });
  };
  const cancel = () => {
    ui.goalDraft = null;
    ui.focus = "goal:new";
    render();
  };
  const targetField = () => {
    const input = number("target", t("target"), { min: 1 });
    const after = el("span", { class: "meta-label", textContent: goalUnit(habit, Number(input.value)) });
    input.addEventListener("input", () => {
      after.textContent = goalUnit(habit, Number(input.value));
    });
    return el("span", { class: "meta-group" }, [input, after]);
  };
  const fields = total
    ? [
      targetField(),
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
        el("button", { type: "button", class: "btn", textContent: t("addGoal"), "data-focus-key": "goal:add", onclick: add }),
        textButton(t("cancel"), cancel, { small: true, focusKey: "goal:cancel" }),
      ]),
    ]),
    draft.error ? el("p", { class: "field-error", id: "goal-error", textContent: t(`goalError_${draft.error}`) }) : null,
  ]);
}

const goalScope = (goal) => (goal.habitId === ALL_HABITS ? t("allHabits") : habitName(habits().find((h) => h.id === goal.habitId)));

function goalFacts(goal) {
  const facts = factsOf().filter((f) => !f.habit.archived);
  return goal.habitId === ALL_HABITS ? facts : facts.filter((f) => f.habit.id === goal.habitId);
}

// A rate to keep each week or month, or the last one to beat: the running period so far, where it is heading,
// and how the last whole ones went.
export function periodGoalRow(goal) {
  const g = rememberAll(`goal:${goal.id}`, JSON.stringify([goal]), () => periodGoal(data(), goalFacts(goal), goal, today()));
  const beat = goal.kind === "beat";
  const title = t(beat ? "goalBeatTitle" : "goalRateTitle", { scope: goalScope(goal), rate: percent(goal.target), unit: t(`goalUnit_${goal.unit}`), last: t(`goalLast_${goal.unit}`) });
  const pct = g.rate == null ? 0 : Math.round(shownRate(g.rate) * 100);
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
      progressBar(title, pct, pct, g.bar, t("goalBar")),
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
    side: goalRemove(goal),
  });
}
