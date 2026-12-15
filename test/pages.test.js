import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { API } from "../src/server.js";

const policy = (page) => {
  const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
  const content = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
  return Object.fromEntries(content.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
};

for (const page of ["index.html", "share.html"]) {
  test(`${page} runs only its own scripts and calls only the services it uses`, () => {
    const csp = policy(page);
    assert.deepEqual(csp["default-src"], ["'self'"]);
    assert.ok(!csp["script-src"].some((v) => ["'unsafe-inline'", "'unsafe-eval'", "*", "https:"].includes(v)));
    assert.ok(csp["connect-src"].includes(API));
    assert.deepEqual([csp["object-src"], csp["base-uri"]], [["'none'"], ["'none'"]]);
  });
}

const PAGES = ["index.html", "share.html", "privacy.html", "terms.html"];
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

for (const page of PAGES) {
  test(`${page} applies the chosen theme first, under a policy that allows only its own scripts`, () => {
    const html = read(page);
    assert.equal(/<script[^>]*>/.exec(html)[0], '<script src="src/theme.js">');
    assert.ok(html.indexOf('<script src="src/theme.js">') > html.indexOf('href="style.css"'));
    assert.equal(/<script(?![^>]*\ssrc=)/.test(html) || /\son\w+=|\sstyle=/.test(html), false);
    const csp = policy(page);
    assert.deepEqual(csp["default-src"], ["'self'"]);
    assert.ok(csp["script-src"].includes("'self'") && !csp["script-src"].includes("'unsafe-inline'"));
    assert.deepEqual([csp["object-src"], csp["base-uri"]], [["'none'"], ["'none'"]]);
  });
}

function runTheme(framed) {
  const root = { style: {}, dataset: {} };
  const self = { location: { href: "https://app.test/" } };
  const top = framed ? { location: "https://evil.test/" } : self;
  const window = { self, top };
  vm.runInNewContext(read("src/theme.js"), { window, document: { documentElement: root, querySelectorAll: () => [] }, localStorage: { getItem: () => "dark" } });
  return { root, top };
}

test("a page shown inside a frame hides itself and asks for the whole tab", () => {
  const framed = runTheme(true);
  assert.equal(framed.root.style.display, "none");
  assert.equal(framed.top.location, "https://app.test/");
  const alone = runTheme(false);
  assert.equal(alone.root.style.display, undefined);
  assert.equal(alone.root.dataset.scheme, "dark");
});

test("the legal pages carry the same date in both languages", () => {
  for (const page of ["privacy.html", "terms.html"]) {
    const html = read(page);
    assert.match(html, /Last updated December 14, 2026/);
    assert.match(html, /Última actualización: 14 de diciembre de 2026/);
  }
});
