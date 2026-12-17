import { el, icon, iconButton, mark, lane, toast, confirmDialog } from "./ui.js";
import { TYPES, addDays, uid, canSchedule, archiveOps, restoreOps, withRules, changesRules, asksRuleChoice, loggedBefore, hasPastRules, rulesSince, groupsOf, isTracked, canTrack, recountOps, validRatio, LIMIT_PERIODS, unitFactor, convertUnitOps } from "./lib.js";
import { t } from "./i18n.js";
import { TEMPLATES, today, ui, store, data, habits, formatter, fmtDay, num, habitName, unitOf, groupOf, weekdayName, textButton, commitAll, undoable, limitText, measureLabel, longDay, allGroups, pillSelect, habitKind, formField, formGroup, editorSection, rowToggle, liveInput, currentView, render } from "./shared.js";
import { startRow, toggleRow } from "./today.js";

const DEFAULT_TARGET = { check: 1, weekly: 3, monthly: 8, amount: 1, timer: 20, avoid: 1 };

function patchHabit(id, patch, opts) {
  const habit = data().habits.find((h) => h.id === id);
  if (habit) store.commit({ t: "habit", habit: { ...habit, ...patch } }, opts);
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
export function addHabit(template) {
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
export function startDraft(returnTo = null) {
  if (promptPending()) return;
  ui.draft = newHabit();
  ui.reorder = false;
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
  const repeats = formField(t("schedule"), select);
  if (mode === "days") return [repeats, formGroup(t("onDays"), [dayPicker(habit, patch)])];
  if (mode === "daily") return [repeats];
  const every = el("input", {
    type: "number",
    class: "num-input",
    min: 2,
    step: 1,
    inputMode: "numeric",
    value: habit.every,
    "data-focus-key": `${habit.id}:every`,
    onchange: () => patch({ every: Math.max(2, Math.round(Number(every.value)) || 2) }),
  });
  return [repeats, formField(t("interval"), every, { after: t("daysWord") })];
}

function trackFields(habit, patchRule) {
  const track = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:track`, onchange: () => patchRule({ track: track.value }) },
    ["", "time", "amount"].map((k) => el("option", { value: k, textContent: t(`track_${k || "none"}`) })),
  );
  track.value = isTracked(habit) ? habit.track : "";
  const fields = [formField(t("trackLabel"), track, { wide: true })];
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
  fields.push(formField(t("minimumLabel"), minimum, { after: `${unitOf(habit)} ${t("minimumAfter")}`.trim(), wide: true }));
  const combine = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:combine`, onchange: () => patchRule({ combine: combine.value }) },
    ["add", "separate"].map((k) => el("option", { value: k, textContent: t(`combine_${k}`) })),
  );
  combine.value = habit.combine === "separate" ? "separate" : "add";
  fields.push(formField(t("combineLabel"), combine, { wide: true }));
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
    const name = liveInput({
      class: "unit-input",
      value: m.name,
      maxLength: 30,
      placeholder: t("measureName"),
      "aria-label": t("measureName"),
      "data-focus-key": `${habit.id}:measure:${m.id}`,
    }, (value) => change(m, "name", value, { typing: true }));
    const unit = liveInput({
      class: "unit-input",
      value: m.unit,
      maxLength: 12,
      placeholder: t("unit"),
      "aria-label": t("measureUnit", { name: measureLabel(habit, m).name }),
      "data-focus-key": `${habit.id}:measureUnit:${m.id}`,
    }, (value) => change(m, "unit", value, { typing: true }));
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
  const offered = MEASURE_PRESETS.filter((x) => x.key === "custom" || !list.some((m) => m.name === t(`preset_${x.key}`)));
  const presets = list.length < MAX_MEASURES
    ? el("div", { class: "chips", role: "group", "aria-label": t("addMeasure") }, offered.map((x) =>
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
    ratio = formGroup(t("ratioLabel"), [
      pillSelect(t("ratioLabel"), `${habit.id}:ratio`, r ? `${r.of}|${r.per}` : "", options, (v) => {
        const [of, per] = v.split("|");
        patch({ ratio: v ? { of, per, better: guess(of) } : undefined });
      }),
      r ? betterSelect(`${habit.id}:ratioBetter`, r.better, t("betterFor", { name: t("ratioLabel") }), (v) => patch({ ratio: { ...r, better: v } })) : null,
    ].filter(Boolean), "ratio-fields");
  }
  return formGroup(t("measuresLabel"), [
    el("p", { class: "hint", textContent: t("measuresHint", { count: MAX_MEASURES }) }),
    ...rows,
    presets,
    ratio,
  ].filter(Boolean), "measures");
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
  // At either end the button just pressed goes disabled, so focus takes the other one.
  const edge = peers.indexOf(other) === (step < 0 ? 0 : peers.length - 1);
  ui.focus = `${habit.id}:${(step < 0) === edge ? "down" : "up"}`;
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
  const add = () => {
    const name = input.value.trim();
    input.value = "";
    if (!name || name === first || extra.includes(name)) return null;
    set([...extra, name]);
    return name;
  };
  const input = el("input", {
    class: "unit-input",
    placeholder: t("newGroup"),
    "aria-label": t("alsoInNew"),
    "data-focus-key": `${habit.id}:alsoNew`,
    onkeydown: (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      ui.focus = `${habit.id}:also:${input.value.trim()}`;
      if (!add()) ui.focus = null;
    },
    // A phone's keyboard may be closed without Enter.
    onchange: add,
  });
  input.setAttribute("list", "groups");
  return formGroup(t("alsoIn"), [el("div", { class: "chips" }, [...chips, input])]);
}

const habitMarks = (habit) => [
  mark(habitKind(habit)),
  canSchedule(habit) ? mark(scheduleText(habit)) : null,
  habit.time ? mark(habit.time) : null,
  ...groupsOf(habit).map((g) => mark(g)),
];

// A rule change still waiting for its scope is answered first, so it is never dropped unseen.
function promptPending() {
  const id = ui.rulePrompt?.id;
  if (!id) return false;
  if (!data().habits.some((h) => h.id === id)) {
    ui.rulePrompt = null;
    return false;
  }
  ui.openHabit = id;
  ui.focus = `${id}:rulesToday`;
  render();
  return true;
}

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
  if (ui.rulePrompt?.id === habit.id) ui.rulePrompt = null;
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
    oninput: () => patch({ unit: unit.value }, { typing: true }),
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
  const group = liveInput({
    class: "unit-input",
    value: habit.group ?? "",
    placeholder: t("groupPlaceholder"),
    "data-focus-key": `${habit.id}:group`,
  }, (value) => patch({ group: value }, { typing: true }));
  // `list` is read-only as a property.
  group.setAttribute("list", "groups");
  const sessions = canTrack(habit) ? trackFields(habit, patchRule) : [];
  if (isTracked(habit) && habit.track === "amount" && habit.type !== "amount") sessions.splice(1, 0, formField(t("unit"), unitInput(habit, patch)));
  if (isTracked(habit)) sessions.push(measureFields(habit, patch, get));
  const set = [
    groupsOf(habit).length ? groupsOf(habit).join(", ") : null,
    isTracked(habit) ? t(`track_${habit.track}`) : null,
    habit.start < today() ? t("sinceDate", { date: fmtDay(habit.start) }) : null,
  ].filter(Boolean);
  const details = el("details", {
    class: "more-options",
    open: Boolean(ui.moreOpen[habit.id]),
    ontoggle: () => {
      ui.moreOpen[habit.id] = details.open;
    },
  }, [
    el("summary", { "data-focus-key": `${habit.id}:more` }, [el("span", { textContent: t("moreOptions") }), set.length ? el("span", { class: "more-set", textContent: set.join(" · ") }) : null]),
    el("div", { class: "editor-fields" }, [
      el("div", { class: "form-grid" }, [formField(t("group"), group), formField(t("since"), start), alsoInField(habit, patch)]),
      sessions.length ? editorSection(`${habit.id}-sessions`, t("editSessions"), [el("div", { class: "form-grid" }, sessions)]) : null,
    ]),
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
    "aria-describedby": `${habit.id}-limit-hint`,
    "data-focus-key": `${habit.id}:limit`,
    onchange: () => {
      const n = Number(limit.value);
      patchRule({ limit: n > 0 ? n : 0 });
    },
  });
  const per = el(
    "select",
    { class: "pill-select", "data-focus-key": `${habit.id}:per`, onchange: () => patchRule({ per: per.value }) },
    LIMIT_PERIODS.map((k) => el("option", { value: k, textContent: t(`limitPer_${k}`) })),
  );
  per.value = LIMIT_PERIODS.includes(habit.per) ? habit.per : "day";
  return [
    el("div", { class: "form-grid" }, [formField(t("limitLabel"), limit), formField(t("unit"), unitInput(habit, patch)), formField(t("limitPeriod"), per)]),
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
      patch({ name: name.value }, { typing: true });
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
      oninput: () => {
        after.textContent = t(TARGET_AFTER[habit.type], { count: Number(target.value) });
      },
      onchange: () => {
        const n = Number(target.value);
        patchRule({ target: n > 0 ? (whole ? Math.max(1, Math.round(n)) : n) : 1 });
      },
    });
    const after = el("span", { class: "meta-label", textContent: t(TARGET_AFTER[habit.type], { count: Number(habit.target) }) });
    goal.push(el("div", { class: "editor-row" }, [target, habit.type === "amount" ? unitInput(habit, patch) : null, after]));
  }
  if (habit.type === "avoid") goal.push(...limitFields(habit, patch, patchRule));

  const time = el("input", {
    type: "time",
    value: habit.time ?? "",
    "data-focus-key": `${habit.id}:time`,
    onchange: () => patch({ time: time.value || undefined }),
  });
  const when = [...(canSchedule(habit) ? scheduleFields(habit, patchRule) : []), formField(t("timeOfDay"), time)];

  return [
    el("div", { class: "field" }, [
      el("label", { class: "section-label", for: `${habit.id}-name`, textContent: t("habitName") }),
      Object.assign(name, { id: `${habit.id}-name` }),
      showError ? el("p", { class: "field-error", id: errorId, textContent: t("nameNeeded") }) : null,
    ]),
    templates,
    editorSection(`${habit.id}-what`, t("editWhat"), [typePicker(habit, patchRule)]),
    goal.length ? editorSection(`${habit.id}-goal`, t("editGoal"), goal) : null,
    editorSection(`${habit.id}-when`, t("editWhen"), [el("div", { class: "form-grid" }, when)]),
    ui.rulePrompt?.id === habit.id ? rulePromptRow(get()) : null,
    moreOptions(habit, { patch, patchRule, get }),
    hasPastRules(habit) ? el("p", { class: "item-marks" }, [mark(t("rulesSinceMark", { date: fmtDay(rulesSince(habit), longDay) }))]) : null,
  ];
}

function closeEditor(habit) {
  if (promptPending()) return;
  ui.openHabit = null;
  ui.focus = `${habit.id}:toggle`;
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
  if (ui.reorder) {
    return el("article", { class: "item", "data-id": habit.id }, [el("div", { class: "edit-row" }, [
      title,
      el("div", { class: "item-actions" }, [
        iconButton("moveUp", t("moveUp"), () => moveHabit(habit, -1), { disabled: at === 0, "data-focus-key": `${habit.id}:up` }),
        iconButton("moveDown", t("moveDown"), () => moveHabit(habit, 1), { disabled: at === peers.length - 1, "data-focus-key": `${habit.id}:down` }),
      ]),
    ])]);
  }
  const toggle = rowToggle({
    title,
    marks: open ? [] : habitMarks(habit).filter(Boolean),
    open,
    controls: editorId,
    focusKey: `${habit.id}:toggle`,
    onclick: () => {
      if (open) return closeEditor(habit);
      if (promptPending()) return;
      ui.openHabit = habit.id;
      ui.reveal = habit.id;
      render();
    },
  });
  const head = el("div", { class: "edit-row" }, [toggle, habit.archived ? textButton(t("restore"), () => restoreHabit(habit), { small: true }) : null]);
  if (!open) return el("article", { class: "item", "data-id": habit.id }, [head]);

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
      el("div", { class: "editor-footer" }, [
        el("button", { type: "button", class: "btn btn-primary", "data-focus-key": `${habit.id}:done`, onclick: () => closeEditor(habit) }, [el("span", { textContent: t("done") })]),
        el("span", { class: "hint", textContent: t("savesAsYouGo") }),
        el("span", { class: "editor-danger" }, [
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
    if (!opts?.typing) render();
  };
  return el("article", { class: "item is-open is-draft", "data-id": habit.id }, [
    el("h3", { class: "item-title", textContent: t("newHabit") }),
    el("div", { class: "habit-editor" }, [
      ...habitEditor(habit, { patch, patchRule: patch, get: () => ui.draft, draft: true }),
      el("div", { class: "editor-footer" }, [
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
    { class: "pill-select", "data-focus-key": `${item.id}:who`, onchange: () => save({ habitId: who.value }) },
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
    return formField(t(labelKey), input);
  };
  return el("article", { class: "item", "data-id": item.id }, [
    item.from <= today() && today() <= item.to ? el("p", { class: "item-marks" }, [mark(t("onBreak"), "yellow")]) : null,
    el("div", { class: "edit-row break-row" }, [
      el("div", { class: "form-grid" }, [formField(t("habit"), who, { wide: true }), date("from", "breakFrom", "breakStarts"), date("to", "breakTo", "breakEnds")]),
      el("div", { class: "item-actions" }, [iconButton("x", t("removeBreak"), () => undoable(t("breakRemoved"), [{ t: "delBreak", id: item.id }], () => store.commit({ t: "break", break: item })))]),
    ]),
  ]);
}

export function habitsView() {
  const current = habits().filter((h) => !h.archived);
  const archived = habits().filter((h) => h.archived);
  const breaks = [...(data().breaks ?? [])].sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0));
  const addBreak = () => store.commit({ t: "break", break: { id: uid(), from: today(), to: addDays(today(), 6), habitId: "" } });
  const add = () => {
    startDraft();
    render();
  };
  if (current.length < 2) ui.reorder = false;
  const reorder = () => {
    if (promptPending()) return;
    ui.reorder = !ui.reorder;
    ui.openHabit = null;
    ui.focus = "habits:reorder";
    render();
  };
  const tools = [
    current.length > 1 ? textButton(t(ui.reorder ? "done" : "reorder"), reorder, { small: !ui.reorder, focusKey: "habits:reorder" }) : null,
    ui.reorder ? null : textButton(t("addHabit"), add, { plus: true }),
  ];
  return [
    el("datalist", { id: "groups" }, allGroups().map((name) => el("option", { value: name }))),
    lane("muted", t("habits"), {
      count: current.length ? t("habits", { count: current.length }) : "",
      tools: ui.draft ? [] : tools.filter(Boolean),
      rows: ui.draft || current.length ? [ui.draft ? draftRow(ui.draft) : null, ...current.map(editRow)].filter(Boolean) : [startRow(add, t("habitsEmpty"))],
    }),
    habits().length ? lane("blue", t("breaks"), { tools: [textButton(t("addBreak"), addBreak, { plus: true })], rows: breaks.map(breakRow), empty: t("breaksEmpty") }) : null,
    archived.length ? lane("muted", t("archived"), { count: t("habits", { count: archived.length }), rows: archived.map(editRow) }) : null,
  ];
}
