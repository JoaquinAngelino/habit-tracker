import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, fromCsv, fromJson, importFile } from "../src/importer.js";
import { emptyData } from "../src/lib.js";

let n = 0;
const env = { uid: () => `id${++n}`, today: "2026-12-14" };
const read = (text, more) => fromCsv(text, emptyData(), { ...env, ...more });
const idOf = (out, name) => out.habits.find((h) => h.name === name).id;

test("a quote inside a cell is text, and only one that starts a cell quotes it", () => {
  assert.deepEqual(parseCsv('Date,Note,Count\n2026-12-01,6" nails,2\n2026-12-02,say "hi",3\n'), [["Date", "Note", "Count"], ["2026-12-01", '6" nails', "2"], ["2026-12-02", 'say "hi"', "3"]]);
  assert.deepEqual(parseCsv('a, "b, c" ,d\n"x""y",""\n'), [["a", "b, c", "d"], ['x"y', ""]]);
  const out = read('Date,Habit\n2026-12-01,Hang 6" shelf\n2026-12-02,Run\n');
  assert.deepEqual(out.habits.map((h) => h.name), ['Hang 6" shelf', "Run"]);
});

test("a quoted cell left open is an unreadable file", () => {
  assert.throws(() => parseCsv('Date,Habit\n2026-12-01,"Run\n2026-12-02,Read\n'), { code: "errImport" });
  assert.throws(() => importFile("x.csv", 'Date,Habit\n2026-12-01,"Run', emptyData(), env), { code: "errImport" });
});

test("dates that are not on the calendar are skipped, and counted", () => {
  const out = read("Date,Habit\n2026-02-31,Run\n2026-02-28,Run\n2026-13-01,Run\n20260230,Run\n2024-02-29,Run\n");
  assert.deepEqual(Object.keys(out.log).sort(), ["2024-02-29", "2026-02-28"]);
  assert.equal(out.skipped, 3);
});

test("skipped rows are counted without being saved with the data", () => {
  const out = read("date,habit,value\n2026-12-01,Run,2\nsoon,Run,1\n2026-12-02,,1\n2099-01-01,Run,1\n2026-12-03,Run,lots\n2026-12-04,Run,0\n");
  assert.equal(out.skipped, 4);
  assert.deepEqual(Object.keys(out.log), ["2026-12-01"]);
  assert.equal("skipped" in JSON.parse(JSON.stringify(out)), false);
  assert.equal({ ...out }.skipped, undefined);
  assert.equal(read("Date,Run\n2026-12-01,1\n").skipped, 0);
  assert.equal(fromJson(JSON.stringify(emptyData())).skipped, undefined);
});

test("values that are not finite, or absurd, are not imported", () => {
  const out = read("Date,Steps\n2026-12-01,8000\n2026-12-02,1e999\n2026-12-03,Infinity\n2026-12-04,1000000001\n2026-12-05,1000000000\n2026-12-06,NaN\n");
  assert.deepEqual(Object.values(out.log).map((day) => day[idOf(out, "Steps")]), [8000, 1e9]);
  assert.equal(out.skipped, 4);
});

test("a column of notes is not counted as misread amounts", () => {
  const out = read("Date,Read,Notes\n2026-12-01,1,felt good\n2026-12-02,no,\n2026-12-03,,tired\n");
  assert.deepEqual(out.habits.map((h) => h.name), ["Read"]);
  assert.equal(out.skipped, 0);
});

test("tab-separated files are read", () => {
  const out = read("Date\tRead\tKm\n2026-12-01\t1\t2,5\n2026-12-02\t0\t3\n");
  assert.deepEqual(out.habits.map((h) => h.name), ["Read", "Km"]);
  assert.equal(out.log["2026-12-01"][idOf(out, "Km")], 2.5);
});

test("day-first dates are read, and month-first ones when the file shows that", () => {
  const dayFirst = read("Date,Habit\n25/11/2026,Run\n03/04/2026,Run\n1.2.2026,Run\n31/02/2026,Run\n");
  assert.deepEqual(Object.keys(dayFirst.log).sort(), ["2026-02-01", "2026-04-03", "2026-11-25"]);
  assert.equal(dayFirst.skipped, 1);
  const ambiguous = read("Date,Habit\n03/04/2026,Run\n");
  assert.deepEqual(Object.keys(ambiguous.log), ["2026-04-03"]);
  const monthFirst = read("Date,Habit\n11/25/2026,Run\n03/04/2026,Run\n");
  assert.deepEqual(Object.keys(monthFirst.log).sort(), ["2026-03-04", "2026-11-25"]);
  const mixed = read("Date,Habit\n2026-11-25,Run\n26/11/2026,Run\n");
  assert.deepEqual(Object.keys(mixed.log).sort(), ["2026-11-25", "2026-11-26"]);
});
