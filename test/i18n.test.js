import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { t, setLanguage, STRINGS } from "../src/i18n.js";

test("t picks singular or plural forms and fills placeholders", () => {
  setLanguage("es");
  assert.equal(t("day", { count: 1 }), "1 día");
  assert.equal(t("day", { count: 3 }), "3 días");
  assert.equal(t("daysLeft", { count: 1 }), "Queda 1 día");
  assert.equal(t("streak", { units: t("week", { count: 2 }) }), "Racha de 2 semanas");
  assert.equal(t("unit_times", { count: 1 }), "vez");
  assert.equal(t("trendOf", { metric: "Ánimo", span: t("week", { count: 1 }), count: 1 }), "Ánimo, 1 semana");
  assert.equal(t("trendOf", { metric: "Ánimo", span: t("week", { count: 4 }), count: 4 }), "Ánimo, 4 semanas recientes");
  setLanguage("en");
  assert.equal(t("timesWeek", { count: 1 }), "time a week");
  assert.equal(t("habits", { count: 2 }), "2 habits");
  assert.equal(t("habits"), "Habits");
  assert.equal(t("missingKey"), "missingKey");
});

test("every string exists in both languages with the same placeholders", () => {
  const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(STRINGS.es).sort(), Object.keys(STRINGS.en).sort());
  for (const [key, en] of Object.entries(STRINGS.en)) assert.deepEqual(names(STRINGS.es[key]), names(en), key);
});

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// A repeated key is invisible on the object, so this reads the source.
test("no key is written twice in a table", () => {
  const source = read("../src/i18n.js");
  for (const lang of Object.keys(STRINGS)) {
    const from = source.indexOf(`\n  ${lang}: {\n`);
    assert.notEqual(from, -1, lang);
    const table = source.slice(from, source.indexOf("\n  },\n", from));
    const keys = [...table.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]);
    assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], lang);
    assert.equal(keys.length, Object.keys(STRINGS[lang]).length, lang);
  }
});

// Only keys written out in full; the ones built from a template are not checked.
test("every key the code asks for exists", () => {
  const files = [...readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => `../src/${f}`), "../sw.js"];
  const known = (key) => ["", "_one", "_other"].some((form) => key + form in STRINGS.en);
  const missing = files.flatMap((file) => [...read(file).matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1]).filter((key) => !known(key)).map((key) => `${file}: ${key}`));
  assert.deepEqual(missing, []);
});

test("Spanish speaks in voseo, never tú", () => {
  const tuteo = /(?<![\p{L}])(puedes|tienes|quieres|debes|haces|eliges|sabes|necesitas|usas|sincronizas|permites|pierdes|vuelves|descarga tus|contigo|tú|ti)(?![\p{L}])/iu;
  const found = Object.entries(STRINGS.es).filter(([, text]) => tuteo.test(text)).map(([key]) => key);
  assert.deepEqual(found, []);
});
