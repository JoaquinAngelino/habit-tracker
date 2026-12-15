import { test } from "node:test";
import assert from "node:assert/strict";
import { toIcs } from "../src/ics.js";
import { emptyData } from "../src/lib.js";

const habit = { id: "h", name: "Read", type: "daily", target: 1, unit: "", start: "2026-11-01", archived: false };
const eventsOf = (data) => toIcs(data, new Date(Date.UTC(2026, 10, 24, 12))).split("BEGIN:VEVENT").slice(1);
const withTasks = (...tasks) => ({ ...emptyData(), tasks });

test("dates that are not on the calendar are left out", () => {
  const data = { ...emptyData(), habits: [habit, { ...habit, id: "i", name: "Never", start: "2026-02-31" }] };
  data.tasks.push({ id: "t", title: "Bad", due: "2026-13-01", done: "" }, { id: "u", title: "Leap", due: "2028-02-29", done: "" }, { id: "v", title: "Span", from: "2026-11-31", due: "2026-12-02", done: "" });
  const events = eventsOf(data);
  assert.deepEqual(events.map((e) => /SUMMARY:(.*)\r/.exec(e)[1]), ["Read", "Leap", "Span"]);
  assert.match(events[2], /DTSTART;VALUE=DATE:20261202\r\nDTEND;VALUE=DATE:20261203/);
});

test("control characters are dropped from names", () => {
  const [event] = eventsOf({ ...emptyData(), habits: [{ ...habit, name: "Re\u0000a\u001bd\u007f\tnow\u000b" }] });
  assert.match(event, /SUMMARY:Read\tnow\r\n/);
});

test("items without an id are left out", () => {
  const data = { ...emptyData(), habits: [{ ...habit, id: undefined }, { ...habit, id: null }, { ...habit, id: "!!" }, habit] };
  data.tasks.push({ title: "No id", due: "2026-12-01", done: "" });
  const events = eventsOf(data);
  assert.equal(events.length, 1);
  assert.match(events[0], /UID:habit-h@habit-tracker/);
});

test("a task of one day with a time is an event at that time, for half an hour", () => {
  const [timed, allDay, span, badTime] = eventsOf(
    withTasks(
      { id: "a", title: "Call", due: "2026-12-01", time: "09:30", done: "" },
      { id: "b", title: "Rent", due: "2026-12-01", done: "" },
      { id: "c", title: "Trip", from: "2026-12-01", due: "2026-12-03", time: "09:30", done: "" },
      { id: "d", title: "Odd", due: "2026-12-01", time: "25:00", done: "" },
    ),
  );
  assert.match(timed, /DTSTART:20261201T093000\r\nDURATION:PT30M\r\n/);
  assert.match(allDay, /DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261202/);
  assert.match(span, /DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261204/);
  assert.match(badTime, /DTSTART;VALUE=DATE:20261201\r\n/);
});
