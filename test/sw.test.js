import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://app.test";

// The worker run against a cache in memory, with its timers fired at once. `network` answers its requests.
function load(network, cached = {}) {
  const handlers = {};
  const shown = [];
  const store = new Map(Object.entries(cached));
  const key = (request) => (typeof request === "string" ? request : new URL(request.url).pathname);
  const caches = {
    open: async () => ({
      put: async (request, response) => void store.set(key(request), await response.text()),
      match: async (request) => (store.has(key(request)) ? new Response(store.get(key(request))) : undefined),
    }),
    match: async (request) => (store.has(key(request)) ? new Response(store.get(key(request))) : undefined),
  };
  vm.runInNewContext(source, {
    self: {
      addEventListener: (type, fn) => (handlers[type] = fn),
      registration: {
        showNotification: async (title, options) => void shown.push({ title, ...options }),
        getNotifications: async ({ tag }) => shown.filter((n) => n.tag === tag).map((n) => ({ close: () => (n.closed = true) })),
      },
    },
    location: new URL(ORIGIN),
    caches,
    fetch: network,
    setTimeout: (fn) => setImmediate(fn),
    clearTimeout: clearImmediate,
    URL,
    Response,
    Set,
  });
  const get = (path, ids) => {
    let answer;
    handlers.fetch({ request: { url: ORIGIN + path, method: "GET", mode: ids.resultingClientId ? "navigate" : "cors" }, ...ids, respondWith: (p) => (answer = p), waitUntil() {} });
    return answer.then((res) => res.text());
  };
  const push = async () => {
    let done;
    handlers.push({ waitUntil: (p) => (done = p) });
    await done;
    return shown.filter((n) => !n.closed).map((n) => n.body);
  };
  return { get, push };
}

const hangs = () => new Promise(() => {});
const later = (text) => () => new Promise((resolve) => setTimeout(() => resolve(new Response(text)), 20));
const within = (promise) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("still waiting")), 500))]);

test("a page whose network stalls opens from the cache, and so do its files", async () => {
  const sw = load(hangs, { "/": "cached page", "/src/app.js": "cached app" });
  assert.equal(await within(sw.get("/", { resultingClientId: "c1", clientId: "" })), "cached page");
  assert.equal(await within(sw.get("/src/app.js", { clientId: "c1" })), "cached app");
});

test("a page that loaded from the network takes its files from the network, however slow", async () => {
  const sw = load(async (request) => (request.mode === "navigate" ? new Response("new page") : later("new app")()), { "/": "old", "/src/app.js": "old app" });
  assert.equal(await sw.get("/", { resultingClientId: "c1", clientId: "" }), "new page");
  assert.equal(await sw.get("/src/app.js", { clientId: "c1" }), "new app");
});

test("a slow network is waited for when nothing is cached", async () => {
  const sw = load(later("first visit"));
  assert.equal(await sw.get("/", { resultingClientId: "c1", clientId: "" }), "first visit");
});

test("every source file is kept for offline use", () => {
  for (const name of readdirSync(new URL("../src/", import.meta.url))) assert.ok(source.includes(`"src/${name}"`), name);
});

const two = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

test("a push says what the app planned for that time, once, and nothing when nothing is left", async () => {
  const now = new Date();
  const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
  const plan = { title: "Habits", body: "Time for your habits.", until: isoOf(now), items: [{ date: isoOf(now), time, text: "Time for: Read" }, { date: "2000-01-01", time, text: "old" }] };
  const sw = load(hangs, { notification: JSON.stringify(plan) });
  assert.deepEqual(await sw.push(), ["Time for: Read"]);
  assert.deepEqual(await sw.push(), ["Time for: Read"], "the second push adds nothing");
});

test("a push falls back to the plain wording without a plan, or past its last day", async () => {
  assert.deepEqual(await load(hangs).push(), ["Time for your habits."]);
  const stale = { title: "Habits", body: "Plain", until: "2000-01-01", items: [] };
  assert.deepEqual(await load(hangs, { notification: JSON.stringify(stale) }).push(), ["Plain"]);
});
