import { addDays, canSchedule, isScheduled, everyFrom, currentRules } from "./lib.js";

const BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const compact = (iso) => iso.replaceAll("-", "");
const text = (value) => String(value).replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r\n|\r|\n/g, "\\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

// Imported or synced data is untrusted: every field written outside SUMMARY is checked first.
const onCalendar = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === `${y}-${m}-${d}`;
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && onCalendar(...value.split("-"));
const timeOf = (value) => (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "");
const idOf = (value) => String(value ?? "").replace(/[^\w-]/g, "");
const weekdays = (habit) => (Array.isArray(habit.days) ? habit.days.filter((d) => Number.isInteger(d) && d >= 0 && d < 7) : []);
const interval = (habit) => (Number.isInteger(habit.every) && habit.every > 1 && habit.every < 1000 ? habit.every : 0);

const TASK_MINUTES = 30;
const MAX_LINE_BYTES = 75;
const encoder = new TextEncoder();

// Longer lines continue on the next one after a space.
function fold(line) {
  if (line.length <= MAX_LINE_BYTES && !/[^\x00-\x7f]/.test(line)) return line;
  const out = [];
  let part = "";
  let size = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (size + bytes > MAX_LINE_BYTES) {
      out.push(part);
      part = " ";
      size = 1;
    }
    part += ch;
    size += bytes;
  }
  out.push(part);
  return out.join("\r\n");
}

function rule(habit) {
  if (habit.type === "weekly") return "FREQ=WEEKLY";
  if (habit.type === "monthly") return "FREQ=MONTHLY";
  if (interval(habit)) return `FREQ=DAILY;INTERVAL=${interval(habit)}`;
  if (weekdays(habit).length) return `FREQ=WEEKLY;BYDAY=${weekdays(habit).map((d) => BYDAY[d]).join(",")}`;
  return "FREQ=DAILY";
}

// The first day the rule lands on, which a calendar needs as the event's start.
function firstDay(habit) {
  if (!canSchedule(habit)) return habit.start;
  const checked = { ...currentRules(habit), days: weekdays(habit), every: interval(habit), everyFrom: isDate(everyFrom(habit)) ? everyFrom(habit) : habit.start };
  let d = habit.start;
  while (!isScheduled(checked, d)) d = addDays(d, 1);
  return d;
}

function when(date, time, minutes = 15) {
  time = timeOf(time);
  if (!time) return [`DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`];
  return [`DTSTART:${compact(date)}T${time.replace(":", "")}00`, `DURATION:PT${minutes}M`];
}

// Habits as repeating events and open dated tasks as all-day ones, from their start to their due date; a task of one
// day with a time is an event at that time. Avoid habits have nothing to schedule.
export function toIcs(data, now = new Date()) {
  const stamp = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Habit Tracker//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Habit Tracker"];
  const event = (uid, summary, body) => lines.push("BEGIN:VEVENT", `UID:${uid}@habit-tracker`, `DTSTAMP:${stamp}`, `SUMMARY:${text(summary)}`, ...body, "TRANSP:TRANSPARENT", "END:VEVENT");
  for (const habit of data.habits) {
    if (habit.archived || habit.type === "avoid" || !idOf(habit.id) || !isDate(habit.start) || !habit.name?.trim?.()) continue;
    event(`habit-${idOf(habit.id)}`, habit.name.trim(), [...when(firstDay(habit), habit.time), `RRULE:${rule(habit)}`]);
  }
  for (const task of data.tasks) {
    const first = isDate(task.from) ? task.from : task.due;
    const last = isDate(task.due) && task.due >= first ? task.due : first;
    if (task.done || !idOf(task.id) || !isDate(first) || !task.title?.trim?.()) continue;
    const span = [`DTSTART;VALUE=DATE:${compact(first)}`, `DTEND;VALUE=DATE:${compact(addDays(last, 1))}`];
    event(`task-${idOf(task.id)}`, task.title.trim(), first === last ? when(first, task.time, TASK_MINUTES) : span);
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
