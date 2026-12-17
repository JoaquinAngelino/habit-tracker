import { el, iconButton, mark, lane, toast } from "./ui.js";
import { KINDS, REPEATS, sortTasks, uid, completeTask, monthlyDates, repeating, weeklyDates, weekday, dayOfMonth, reopenTask, rescheduled, isUpcoming, PRIORITIES, labelsOf, parseLabels } from "./lib.js";
import { t } from "./i18n.js";
import { today, ui, store, data, habits, fmtDay, habitName, weekdayName, textButton, itemRow, commitAll, undoable, labelled, render } from "./shared.js";

const DONE_TASKS_SHOWN = 20;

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
    onclick: () => toggleTask(task.id),
  });
}

// Read at the time: a title typed since the row was painted is in the data, not in the row's task.
function toggleTask(id) {
  const task = data().tasks.find((x) => x.id === id);
  if (!task) return;
  if (!task.done) ui.popped = task.id;
  commitAll(task.done ? reopenTask(task, data().tasks) : completeTask(task, today(), uid, data().tasks));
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
    const remove = () => {
      const near = task.steps[at + 1] ?? task.steps[at - 1];
      ui.focus = near ? `${near.id}:remove` : `${task.id}:addStep`;
      undoable(t("stepRemoved"), [{ t: "delStep", task: task.id, id: step.id }], () => restore(step, at));
    };
    return el("div", { class: `step${step.done ? " is-closed" : ""}` }, [el("label", { class: "step-check" }, [check]), title, iconButton("x", t("removeStep"), remove, { "data-focus-key": `${step.id}:remove` })]);
  });
}

function addStep(task) {
  const id = uid();
  ui.focus = `${id}:title`;
  store.commit({ t: "step", task: task.id, step: { id, title: "", done: false } }, { typing: true, quiet: false });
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

export function dueRow(task) {
  return itemRow({
    id: task.id,
    tape: taskTape(task),
    body: [
      el("p", { class: "item-title", textContent: task.title.trim() || t("untitledTask") }),
      el("p", { class: "item-marks" }, [mark(t(`kind_${task.kind}`)), dueMark(task), task.repeat ? mark(t(`repeat_${task.repeat}`)) : null, stepsMark(task), ...taskMarks(task)]),
    ],
  });
}

// `at` and `list` place the row among those of its lane, as `map` gives them.
function taskRow(task, at = 0, list = [task]) {
  const title = el("input", {
    class: "title-input",
    value: task.title,
    placeholder: t("taskPlaceholder"),
    "aria-label": t("taskName"),
    "data-focus-key": `${task.id}:title`,
    oninput: () => patchTask(task.id, { title: title.value }, { typing: true }),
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
  const remove = () => {
    const near = list[at + 1] ?? list[at - 1];
    ui.focus = near ? `${near.id}:delete` : "tasks:add";
    removeTasks([task.id], t("taskDeleted"));
  };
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
        task.done ? null : textButton(t("addStep"), () => addStep(task), { small: true, plus: true, focusKey: `${task.id}:addStep` }),
      ]),
    ],
    side: el("div", { class: "item-x" }, [iconButton("x", t("deleteTask"), remove, { "data-focus-key": `${task.id}:delete` })]),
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
  store.commit({ t: "task", task }, { typing: true, quiet: false });
}

export function tasksView() {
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
  const clear = textButton(t("clearDone"), () => {
    ui.focus = "tasks:add";
    removeTasks(done.map((x) => x.id), t("tasksCleared", { count: done.length }));
  }, { small: true, focusKey: "tasks:clear" });
  const listed = ui.allDone ? done : done.slice(0, DONE_TASKS_SHOWN);
  const more = done.length > DONE_TASKS_SHOWN
    ? textButton(t(ui.allDone ? "showFewer" : "showAll", { count: done.length }), () => {
      ui.allDone = !ui.allDone;
      render();
    }, { small: true, focusKey: "tasks:more" })
    : null;
  return [
    lane("blue", t("tasks"), {
      count: open.length ? t("open", { count: open.length }) : "",
      tools: [filter, textButton(t("addTask"), addTask, { plus: true, focusKey: "tasks:add" })],
      rows: open.map(taskRow),
      empty: upcoming.length ? t("tasksNoneNow") : ui.taskFilter === "all" ? t("tasksEmpty") : t("filterEmpty"),
    }),
    upcoming.length ? lane("muted", t("upcoming"), { count: String(upcoming.length), rows: upcoming.map(taskRow) }) : null,
    done.length ? lane("muted", t("doneTasks"), { count: String(done.length), tools: [more, clear], rows: listed.map(taskRow) }) : null,
  ];
}
