import { emptyData, normalize, MIN_DATE } from "./lib.js";

const formatError = () => Object.assign(new Error("Unrecognized file"), { code: "errImport" });

// Spreadsheets in languages that write decimals with a comma separate columns with semicolons; copied tables use tabs.
const delimiterOf = (text) => {
  const head = text.split(/\r?\n/, 1)[0];
  const cells = (delimiter) => head.split(delimiter).length;
  return [",", ";", "\t"].reduce((best, delimiter) => (cells(delimiter) > cells(best) ? delimiter : best));
};

export function parseCsv(text) {
  const src = text.replace(/^﻿/, "");
  const delimiter = delimiterOf(src);
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let opened = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !opened && !cell.trim()) {
      // Only a quote that starts a cell opens one: `6" nails` is text.
      quoted = opened = true;
      cell = "";
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
      opened = false;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      opened = false;
    } else cell += ch;
  }
  if (quoted) throw formatError();
  if (cell || row.length) rows.push([...row, cell]);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const YMD = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/;
const COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const DMY = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?!\d)/;

function isReal(y, m, d) {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

// Reads a file's dates: year first, or day first unless the file shows its months come first. Dates before MIN_DATE
// are typos, and would start a habit decades back.
function dateReader(values) {
  const short = values.map((v) => DMY.exec(v)).filter(Boolean);
  const monthFirst = short.some((m) => +m[2] > 12) && !short.some((m) => +m[1] > 12);
  return (value) => {
    const iso = YMD.exec(value) ?? COMPACT.exec(value);
    const dmy = iso ? null : DMY.exec(value);
    const [y, m, d] = iso ? iso.slice(1) : dmy ? [dmy[3], dmy[monthFirst ? 1 : 2], dmy[monthFirst ? 2 : 1]] : [];
    if (!isReal(+y, +m, +d)) return null;
    const date = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    return date >= MIN_DATE ? date : null;
  };
}

const THOUSANDS = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
const MAX_VALUE = 1e9;

// Where commas separate columns, one inside a number groups thousands; elsewhere it marks decimals. Null for what
// is not an amount.
function amount(value, delimiter) {
  const v = value.toLowerCase();
  if (["yes", "true", "x", "done", "✓"].includes(v)) return 1;
  if (["", "no", "false", "-"].includes(v)) return 0;
  const n = Number(delimiter === "," && THOUSANDS.test(v) ? v.replaceAll(",", "") : v.replace(",", "."));
  return Number.isFinite(n) && Math.abs(n) <= MAX_VALUE ? n : null;
}

const column = (names, wanted) => names.findIndex((n) => wanted.includes(n));

// One row per entry: Habitify's check-in log (Habit, Date) and Streaks' export (title, entry_date, entry_type,
// quantity), where only completed entries count and skipped ones become skips.
function rowEntries(rows, at, delimiter, dateOf) {
  const entries = [];
  rows.forEach((r, row) => {
    const entry = { row, date: dateOf(r[at.date] ?? ""), name: r[at.habit] ?? "" };
    const type = at.type >= 0 ? (r[at.type] ?? "").toLowerCase() : "completed";
    const value = at.value >= 0 ? amount(r[at.value] ?? "", delimiter) : 1;
    if (type.startsWith("completed")) entries.push({ ...entry, value: at.type >= 0 && value === 0 ? 1 : value });
    else if (type.startsWith("skip")) entries.push({ ...entry, value: 0, skipped: true });
  });
  return entries;
}

// Loop Habit Tracker's Checkmarks.csv marks each day 2 (done), 3 (skipped), or 0, 1 and -1 (not done).
const fromLoop = ({ value, ...entry }) => ({ ...entry, value: value === 2 ? 1 : 0, skipped: value === 3 });

// One column per habit.
function columnEntries(head, rows, dateAt, delimiter, dateOf) {
  const entries = [];
  rows.forEach((r, row) => {
    const date = dateOf(r[dateAt] ?? "");
    head.forEach((name, i) => {
      if (i !== dateAt && name) entries.push({ row, date, name, value: amount(r[i] ?? "", delimiter) });
    });
  });
  return entries;
}

// Habits are matched to existing ones by name; the rest are created, once they have something logged.
// `skipped` on the result counts the rows that held something unreadable.
// `loop` says the file is Loop's, whose values are codes: nothing in the values themselves tells them from counts.
export function fromCsv(text, data, { uid, today, loop = false }) {
  const [head, ...rows] = parseCsv(text);
  if (!head || !rows.length) throw formatError();
  const names = head.map((h) => h.toLowerCase());
  const at = {
    date: column(names, ["date", "day", "fecha", "entry_date"]),
    habit: column(names, ["habit", "name", "title", "hábito", "habito"]),
    value: column(names, ["value", "amount", "count", "quantity", "valor"]),
    type: names.indexOf("entry_type"),
  };
  if (at.date < 0) throw formatError();
  const delimiter = delimiterOf(text);
  const dateOf = dateReader(rows.map((r) => r[at.date] ?? ""));
  const columns = () => columnEntries(head, rows, at.date, delimiter, dateOf);
  const byRow = at.habit >= 0;
  const read = byRow ? rowEntries(rows, at, delimiter, dateOf) : loop ? columns().map(fromLoop) : columns();
  const placed = (e) => e.date && e.date <= today && e.name;
  const entries = read.filter((e) => placed(e) && e.value != null);
  if (!entries.length) throw formatError();
  // A column of notes is not a habit, so its text is no misread amount.
  const counted = new Set(entries.filter((e) => e.value > 0 || e.skipped).map((e) => e.name.toLowerCase()));
  const unread = new Set(read.filter((e) => !placed(e) || (e.value == null && (byRow || counted.has(e.name.toLowerCase())))).map((e) => e.row));

  const out = emptyData();
  const known = new Map(data.habits.map((h) => [String(h.name ?? "").trim().toLowerCase(), h]));
  const made = new Map();
  for (const { date, name, value, skipped } of entries) {
    if (!(value > 0) && !skipped) continue;
    const key = name.toLowerCase();
    let habit = known.get(key) ?? made.get(key);
    if (!habit) {
      habit = { id: uid(), name, type: "check", target: 1, unit: "", start: date, archived: false };
      made.set(key, habit);
    }
    if (made.has(key)) {
      if (date < habit.start) habit.start = date;
      if (value > 1) habit.type = "amount";
    }
    if (skipped) (out.skips[date] ??= {})[habit.id] = 1;
    else (out.log[date] ??= {})[habit.id] = value;
  }
  out.habits = [...made.values()];
  // Kept off the data itself, which is saved as it is.
  return Object.defineProperty(out, "skipped", { value: unread.size });
}

// A file saved by Download my data.
export function fromJson(text) {
  let parsed;
  try {
    // A "__proto__" key would reach objects that are later assigned to.
    parsed = JSON.parse(text, (key, value) => (key === "__proto__" ? undefined : value));
  } catch {
    throw formatError();
  }
  if (!parsed || !Array.isArray(parsed.habits) || typeof parsed.log !== "object") throw formatError();
  return normalize(parsed);
}

export function importFile(name, text, data, env) {
  if (name.toLowerCase().endsWith(".json") || text.trimStart().startsWith("{")) return fromJson(text);
  return fromCsv(text, data, { ...env, loop: /checkmarks/i.test(name) });
}
