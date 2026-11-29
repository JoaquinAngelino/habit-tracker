import { $, el, mark, signedMark, lane, heatmap, heatmapLegend, lineChart } from "./ui.js";
import { t, startLanguage, applyTranslations, streakText, LANG_KEY } from "./i18n.js";
import { openWithKey } from "./crypto.js";
import { readShare } from "./server.js";
import { local, read, write } from "./storage.js";

const FOLLOWING_KEY = "ht.following";
const lang = startLanguage(read(local, LANG_KEY));
applyTranslations();

const percent = (r) => (r == null ? "–" : new Intl.NumberFormat(lang, { style: "percent" }).format(r));

const monthName = (month, opts) => new Intl.DateTimeFormat(lang, opts).format(new Date(+month.slice(0, 4), +month.slice(5, 7) - 1, 1));

// This month so far against the last one at the same day, sent from version 2 on.
function monthMarks(m) {
  if (!m) return [];
  const format = (v) => new Intl.NumberFormat(lang).format(v);
  return [
    mark(t("monthSoFar", { rate: percent(m.now) })),
    m.now != null && m.before != null ? signedMark(Math.round((m.now - m.before) * 100), { wrap: (value) => t("vsLastMonth", { value: t("pts", { value }) }), format }) : null,
  ];
}

function monthsChart(name, m) {
  if (!m?.months || m.months.length < 2) return null;
  const label = t("sharedMonths", { name });
  return lineChart({
    label,
    labels: m.months.map((x) => ({ short: monthName(x.month, { month: "short" }), long: monthName(x.month, { month: "long", year: "numeric" }) })),
    series: [{ name: t("kpi_rate"), tone: "green", values: m.months.map((x) => x.rate) }],
    format: percent,
    min: 0,
    max: 1,
    tableSummary: t("showTable"),
  });
}

function overallRow(shared) {
  if (!shared.overall?.months?.length || shared.habits.length < 2) return null;
  return el("article", { class: "item" }, [
    el("p", { class: "item-title", textContent: t("allHabits") }),
    el("p", { class: "item-marks" }, monthMarks(shared.overall)),
    monthsChart(t("allHabits"), shared.overall),
  ]);
}

function row(habit) {
  const s = habit.streak;
  return el("article", { class: "item" }, [
    el("div", { class: "item-main" }, [
      el("span", { class: `tape item-tape${s.current ? " is-done" : ""}`, textContent: t(`short_${s.unit}`, { count: s.current }) }),
      el("div", { class: "item-body" }, [
        el("p", { class: "item-title", textContent: habit.name.trim() || t("untitled") }),
        el("p", { class: "item-marks" }, [
          mark(streakText(habit.avoid, s), s.current ? "green" : null),
          mark(t("best", { units: t(s.unit, { count: s.best }) })),
          mark(`${t("last30")}: ${percent(habit.rate)}`),
          ...monthMarks(habit.months),
        ]),
      ]),
    ]),
    monthsChart(habit.name.trim() || t("untitled"), habit.months),
    heatmap(habit.cells.map((level) => ({ level })), { label: t("heatmapLabel", { name: habit.name.trim() || t("untitled") }) }),
  ]);
}

const parse = (text) => (text ?? "").split(",").filter((link) => link.includes("."));
const links = () => parse(location.hash.slice(1));

function follow(next) {
  write(local, FOLLOWING_KEY, next.join(","));
  location.hash = next.join(",");
}

// The key after the dot stays in the address's fragment, which servers never receive.
async function sharedLane(link) {
  const [token, key] = link.split(".");
  const remove = el("button", { type: "button", class: "btn-text btn-small", textContent: t("sharedRemove"), onclick: () => follow(links().filter((x) => x !== link)) });
  const tools = links().length > 1 ? [remove] : [];
  try {
    const shared = JSON.parse(await openWithKey(await readShare(token), key));
    const [y, m, d] = shared.updated.split("-").map(Number);
    const date = new Intl.DateTimeFormat(lang, { month: "long", day: "numeric" }).format(new Date(y, m - 1, d));
    const legend = heatmapLegend({ less: t("legendLess"), more: t("legendMore"), slip: t("legendSlip"), off: t("legendOff") });
    return lane("green", shared.name || t("sharedTitle"), { count: t("sharedUpdated", { date }), tools: [legend, ...tools], rows: [overallRow(shared), ...shared.habits.map(row)].filter(Boolean) });
  } catch {
    return lane("muted", t("sharedTitle"), { tools: [remove], rows: [], empty: t("sharedGone") });
  }
}

function followBox() {
  const input = el("input", { placeholder: t("sharedFollow"), "aria-label": t("sharedFollow"), spellcheck: false, autocomplete: "off" });
  const add = () => {
    const [link] = parse(input.value.trim().split("#").pop());
    if (link && !links().includes(link)) follow([...links(), link]);
  };
  return lane("blue", t("sharedFollow"), {
    rows: [el("div", { class: "item" }, [el("p", { class: "hint", textContent: t("sharedFollowHint") }), el("div", { class: "row" }, [input, el("button", { type: "button", class: "btn", textContent: t("sharedAdd"), onclick: add })])])],
  });
}

async function render() {
  $("#view").replaceChildren(...(await Promise.all(links().map(sharedLane))), followBox());
}

// A link just opened joins the ones this browser already follows.
const saved = parse(read(local, FOLLOWING_KEY));
const opened = links();
if (saved.some((link) => !opened.includes(link))) history.replaceState(null, "", `#${[...saved, ...opened.filter((link) => !saved.includes(link))].join(",")}`);
if (opened.some((link) => !saved.includes(link))) write(local, FOLLOWING_KEY, links().join(","));
window.addEventListener("hashchange", render);
await render();
