import { el, iconButton, mark, signedMark, lane, heatmap as heatmapGrid, heatmapLegend, lineChart, columnChart } from "./ui.js";
import { addDays, weekStart, entry, isAmount, recentLevels, habitAt, MIN_DATE, isDatedGoal, isPeriodGoal, groupsOf, daysBetween, isTracked, sessionsOn, isIsoDate, ALL_HABITS, periodOf } from "./lib.js";
import { weekdayPattern, patterns, tagCounts, eventsIn } from "./insights.js";
import { UNITS, AVERAGE_OF, KPIS, GLOBAL_KPIS, RUN_KPIS, amountTotals, comparesFor, kpiValue, rangeFor, compare, measure, rangesWithData, trendRanges, yearEarlier, habitExtremes, distribution, metricsCsv, dailyScores, forecast, comparisonRanges, measureDefs, sessionsIn, measureStats, improvement, rateIn, shownRate } from "./metrics.js";
import { drawCard } from "./card.js";
import { local, write } from "./storage.js";
import { t, getLanguage } from "./i18n.js";
import { PROGRESS_TAB_KEY, PROGRESS_TABS, JOURNAL_PAGE, today, ui, store, data, habits, activeHabits, fmtDay, num, percent, units, habitName, unitOf, tagsOf, tagName, weekdayName, remember, rememberAll, streakOf, rateOf, habitStreakText, textButton, itemRow, commitAll, undoable, amountText, limited, measureLabel, measureText, moodText, energyText, download, factsOf, shortDay, longDay, tenth, spanText, PERCENT_KPIS, deltaMark, allGroups, pillSelect, habitKind, liveInput, render } from "./shared.js";
import { newTag } from "./today.js";
import { goalRow, goalForm, periodGoalRow } from "./goals.js";

const CHART_TONES = ["green", "blue", "purple", "yellow", "red"];

const HEATMAP_WEEKS = 53;
const CARD_WEEKS = 26;

const firstHabitLink = () => [`${t("noHabits")} `, el("a", { href: "#habits", textContent: t("addFirst") }), "."];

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
      el("span", { class: "weekday-track" }, [el("span", { class: "weekday-fill", style: `height:${Math.round(shownRate(r ?? 0) * 100)}%` })]),
      el("span", { class: "weekday-label", textContent: weekdayName(i, "narrow") }),
    ])));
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

// An average can be fractional: `count` picks the plural form and `n` shows it in the language's format.
const countOf = (v) => ({ count: tenth(v), n: num(tenth(v)) });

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

const SCALE_KPIS = new Set(["mood", "energy"]);

function kpiText(key, v) {
  if (v == null) return "–";
  if (PERCENT_KPIS.has(key)) return percent(v);
  if (RUN_KPIS.has(key)) return units(Math.round(v), "day");
  return num(v);
}

function currentRange() {
  const p = ui.period;
  if (p.unit !== "custom") return rangeFor(p.unit, today(), { back: p.back });
  p.to ??= today();
  p.from ??= addDays(p.to, -29);
  return rangeFor("custom", today(), { from: p.from, to: p.to, back: p.back });
}

const factsIn = (facts, group) => (group ? facts.filter((f) => groupsOf(f.habit).includes(group)) : facts);

function compareLabel(unit, mode, ranges) {
  if (mode === "best") return t("bestWas", { period: rangeText(unit, ranges[0]) });
  if (mode === "average") return t("avgOfLabel", { span: periodsText(unit, ranges.length), count: ranges.length });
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

function compareControls(range) {
  const p = ui.period;
  const set = (patch) => {
    Object.assign(p, patch);
    render();
  };
  const controls = [
    pillSelect(t("compareWith"), "period:compare", p.compare, comparesFor(p.unit).map((m) => [m, t(`cmp_${m}`, { span: periodsText(p.unit, AVERAGE_OF[p.unit]), count: AVERAGE_OF[p.unit] })]), (v) => set({ compare: v })),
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
  const title = t("trendOf", { metric: t(`kpi_${kpi}`), span: periodsText(p.unit, ranges.length), count: ranges.length });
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
  const distributionTitle = t("distributionLabel", { span: periodsText(p.unit, ranges.length), count: ranges.length });
  const labels = ranges.map((r) => trendLabel(p.unit, r));
  const perSession = isTracked(rule) && measures.some((m) => m.rows[0]?.perSession != null)
    ? lineChart({
      label: t("trendOf", { metric: `${habitName(habit)} · ${t("avgPerSession")}`, span: periodsText(p.unit, ranges.length), count: ranges.length }),
      labels,
      series: [{ name: t("avgPerSession"), tone: "blue", values: measures.map((m) => m.rows[0]?.perSession ?? null) }],
      format: (v) => amountText(rule, v),
      tableSummary: t("showTable"),
    })
    : null;
  return el("div", { class: "habit-details" }, [
    lineChart({
      label: t("trendOf", { metric: `${habitName(habit)} · ${metric}`, span: periodsText(p.unit, ranges.length), count: ranges.length }),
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
  } else if (row.due) {
    marks.push(mark(t(rule.type === "avoid" ? "cleanOfDue" : "doneOfDue", { done: num(row.done), due: num(row.due) })));
    if (rule.type === "avoid" && row.longestClean) marks.push(mark(`${t("kpi_longestClean")}: ${units(Math.round(row.longestClean), row.cleanUnit ?? "day")}`));
  }
  else if (row.total && !isAmount(rule) && !isTracked(rule)) marks.push(mark(t("loggedTimes", countOf(row.total))));
  if ((isAmount(rule) || (rule.type === "avoid" && rule.limit > 0)) && row.total) marks.push(mark(`${num(row.total)} ${unitOf(rule)}`.trim()));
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
  const title = t("trendOf", { metric: t("kpi_rate"), span: periodsText(p.unit, ranges.length), count: ranges.length });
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

// A pattern with the days behind it, so a strong figure from few days reads as such.
const patternItem = (text, marks) => el("article", { class: "item" }, [el("p", { class: "item-title", textContent: text }), el("p", { class: "item-marks" }, marks)]);

// An avoid habit's worst is worded by how often it slipped.
function tagWorstMark({ habit, avoid, on, off }) {
  const share = (r) => percent(avoid ? 1 - r : r);
  return mark(t(avoid ? "tagWorstSlip" : "tagWorst", { habit: habitName(habit), on: share(on), off: share(off) }), "red");
}

function tagInsight(e) {
  return patternItem(t("tagEffect", { tag: tagName(e.tag), on: percent(e.on), off: percent(e.off) }), [
    mark(t("tagDueDays", { on: num(e.dueOn), off: num(e.dueOff) })),
    e.worst ? tagWorstMark(e.worst) : null,
    e.moodOn != null && e.moodOff != null ? mark(t("tagMood", { on: num(tenth(e.moodOn)), off: num(tenth(e.moodOff)) })) : null,
  ]);
}

// For an avoid habit a done day is a clean one, so `b` reads by its slips and `a` by its clean days.
function pairInsight(c) {
  const share = (r) => percent(c.avoidB ? 1 - r : r);
  const key = c.avoidB ? (c.avoidA ? "corrSlipClean" : "corrSlip") : c.avoidA ? "corrClean" : "corrWith";
  return patternItem(t(key, { a: habitName(c.a), b: habitName(c.b), withA: share(c.withA), withoutA: share(c.withoutA) }), [
    mark(t(c.avoidA ? "corrDaysClean" : "corrDays", { n: num(c.n), a: habitName(c.a), with: num(c.withDays), without: num(c.withoutDays) })),
  ]);
}

function moodInsight(m) {
  return patternItem(t(m.avoid ? "moodLinkClean" : "moodLink", { habit: habitName(m.habit), done: num(m.done), missed: num(m.missed) }), [
    mark(t(m.avoid ? "moodDaysClean" : "moodDays", { done: num(m.doneDays), missed: num(m.missedDays) })),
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
  const { pairs, moods, tags } = rememberAll("patterns", JSON.stringify(opts), () => patterns(data(), active, today(), opts));
  const span = spanText(addDays(opts.to, -(opts.days - 1)), opts.to);
  const found = [...tags.map(tagInsight), ...pairs.map(pairInsight), ...moods.map(moodInsight)];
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
    body: [el("p", { class: "item-title", textContent: habitName(habit) }), el("p", { class: "item-marks" }, [mark(habitKind(habit))]), el("p", { class: "item-links" }, [history, textButton(t("share"), () => streakCard(habit), { small: true })])],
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
      tools: active.length && !ui.goalDraft ? [textButton(t("addGoal"), () => startGoal(active), { plus: true, focusKey: "goal:new" })] : [],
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
  const title = t("trendOf", { metric: `${habitName(habit)} · ${label.name}`, span: periodsText(p.unit, f.ranges.length), count: f.ranges.length });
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

let journalTimer = 0;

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
      clearTimeout(journalTimer);
      journalTimer = setTimeout(render, 200);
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
  const name = liveInput({
    class: "unit-input",
    value: tag.name,
    maxLength: 40,
    "aria-label": t("tagName"),
    "data-focus-key": `${tag.id}:tagName`,
    onkeydown: (e) => e.key === "Enter" && name.blur(),
  }, (value) => store.commit({ t: "tag", tag: { ...tag, name: value } }, { typing: true }));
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

export function progressView() {
  const active = activeHabits();
  const tab = { overview: overviewTab, byHabit: byHabitTab, performance: performanceTab, journal: () => [journalLane(), tagsLane()] }[ui.progressTab];
  return [progressTabs(), ...tab(active)];
}
