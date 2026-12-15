import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const source = readFileSync(new URL("sw.js", root), "utf8");
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const ORIGIN = "https://app.test";
const SETTINGS = "habit-tracker-settings";
const pathOf = (request) => new URL(typeof request === "string" ? request : request.url, `${ORIGIN}/`).pathname;

// The worker run against caches in memory. `network` answers its requests, `stores` are the caches it finds, `now`
// is its clock and `windows` the open tabs.
function load({ network = async () => new Response("net"), stores = {}, now = Date.now(), windows = [] } = {}) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const kept = new Map(Object.entries(stores).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const cacheOf = (name) => {
    if (!kept.has(name)) kept.set(name, new Map());
    const files = kept.get(name);
    return {
      put: async (request, response) => void files.set(pathOf(request), await response.text()),
      match: async (request) => (files.has(pathOf(request)) ? new Response(files.get(pathOf(request))) : undefined),
      addAll: async (requests) => {
        const responses = await Promise.all(requests.map((request) => network(request)));
        if (responses.some((r) => !r.ok)) throw new TypeError("not all files arrived");
        for (const [i, r] of responses.entries()) files.set(pathOf(requests[i]), await r.text());
      },
    };
  };
  const clock = { now };
  class Clock extends Date {
    static now() {
      return clock.now;
    }
  }
  class Asked {
    constructor(url, init = {}) {
      Object.assign(this, { url: new URL(url, `${ORIGIN}/`).href, method: "GET", ...init });
    }
  }
  const self = {
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: async () => {},
    registration: {
      showNotification: async (title, options) => {
        const at = shown.findIndex((n) => n.tag === options.tag);
        if (at >= 0) shown.splice(at, 1);
        shown.push({ title, ...options });
      },
      getNotifications: async ({ tag }) => shown.filter((n) => n.tag === tag),
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => void opened.push(url) },
  };
  const made = vm.runInNewContext(`${source}\n;({ VERSION, CACHE, SHELL })`, {
    self,
    location: new URL(`${ORIGIN}/sw.js`),
    caches: { open: async (name) => cacheOf(name), keys: async () => [...kept.keys()], delete: async (name) => kept.delete(name) },
    fetch: network,
    Request: Asked,
    Date: Clock,
    URL,
    Response,
  });
  const run = async (type, event = {}) => {
    let done;
    handlers[type]({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  const get = (path, mode = "cors", method = "GET", seen = () => {}) => {
    let answer;
    handlers.fetch({ request: { url: ORIGIN + path, method, mode }, respondWith: (p) => seen((answer = p)) });
    return answer;
  };
  const push = async (at) => {
    if (at != null) clock.now = at;
    await run("push");
    return shown.map((n) => n.body);
  };
  return { ...made, kept, shown, opened, get, push, install: () => run("install"), activate: () => run("activate"), click: () => run("notificationclick", { notification: { close() {} } }) };
}

const text = async (answer) => (await answer).text();
const shell = (files) => ({ [`habit-tracker-${pkg.version}`]: files });

test("the worker's version is the one package.json declares, and names its cache", () => {
  const sw = load();
  assert.equal(sw.VERSION, pkg.version);
  assert.equal(sw.CACHE, `habit-tracker-${pkg.version}`);
});

test("install stores the whole shell past the browser's cache, or none of it", async () => {
  const asked = [];
  const sw = load({ network: async (request) => (asked.push(request), new Response(`new ${pathOf(request)}`)) });
  await sw.install();
  assert.deepEqual([...sw.kept.get(sw.CACHE).keys()].sort(), [...sw.SHELL].map(pathOf).sort());
  assert.ok(asked.every((request) => request.cache === "reload"));

  const broken = load({ network: async (request) => new Response("", { status: pathOf(request) === "/style.css" ? 404 : 200 }) });
  await assert.rejects(broken.install());
  assert.equal(broken.kept.get(broken.CACHE).size, 0);
});

test("activate deletes the caches of other versions, and nothing else", async () => {
  const sw = load({ stores: { "habit-tracker": {}, "habit-tracker-0.9.0": {}, [SETTINGS]: {}, "another-site": {}, ...shell({}) } });
  await sw.activate();
  assert.deepEqual([...sw.kept.keys()].sort(), ["another-site", `habit-tracker-${pkg.version}`, SETTINGS].sort());
});

test("a page and its files come from this version's cache, even with newer ones on the network", async () => {
  const sw = load({ network: async () => new Response("newer"), stores: shell({ "/": "page", "/src/app.js": "app" }) });
  assert.equal(await text(sw.get("/?source=pwa", "navigate")), "page");
  assert.equal(await text(sw.get("/src/app.js")), "app");
});

test("a file outside the shell comes from the network, and is not kept", async () => {
  const sw = load({ network: async () => new Response("fresh"), stores: shell({ "/": "page" }) });
  assert.equal(await text(sw.get("/README.md")), "fresh");
  assert.deepEqual([...sw.kept.get(sw.CACHE).keys()], ["/"]);
});

test("a page the server fails on, or that is offline, opens the cached app", async () => {
  const failing = load({ network: async () => new Response("down", { status: 503 }), stores: shell({ "/": "page" }) });
  assert.equal(await text(failing.get("/somewhere", "navigate")), "page");
  assert.equal((await failing.get("/data.json")).status, 503);
  const offline = load({ network: async () => Promise.reject(new TypeError("offline")), stores: shell({ "/": "page" }) });
  assert.equal(await text(offline.get("/somewhere", "navigate")), "page");
  assert.equal((await offline.get("/data.json")).type, "error");
  const missing = load({ network: async () => new Response("no such page", { status: 404 }), stores: shell({ "/": "page" }) });
  assert.equal(await text(missing.get("/somewhere", "navigate")), "no such page");
});

test("requests that change something are left to the browser", () => {
  let answered = false;
  load({ stores: shell({ "/": "page" }) }).get("/", "navigate", "POST", () => (answered = true));
  assert.equal(answered, false);
});

// Every file a page of the app loads, as the repo holds them.
const NOT_SHELL = [];
const files = (dir, wanted) => readdirSync(new URL(dir, root)).filter((name) => wanted.test(name)).map((name) => dir + name);
const NEEDED = [...files("", /\.html$|^style\.css$|^manifest\.webmanifest$|^logo\.png$/), ...files("src/", /\.js$/), ...files("fonts/", /\.woff2$/), ...files("icons/", /./)];

test("every file the app loads is kept for offline use, and every kept file exists", () => {
  const { SHELL } = load();
  for (const name of NEEDED) assert.ok(SHELL.includes(name) !== NOT_SHELL.includes(name), name);
  for (const name of SHELL) assert.ok(name === "./" || existsSync(new URL(name, root)), name);
  assert.equal(new Set(SHELL).size, SHELL.length);
});

test("the page offers a reload when a new worker takes over, and never reloads by itself", () => {
  const app = readFileSync(new URL("src/app.js", root), "utf8");
  const at = app.indexOf('addEventListener("controllerchange"');
  assert.ok(at > 0);
  const handler = app.slice(at, app.indexOf("\n  });", at));
  assert.match(handler, /toast\(t\("updateReady"\), \{ action: t\("reload"\), onAction: \(\) => location\.reload\(\) \}\)/);
  assert.equal(handler.match(/location\.reload/g).length, 1);
});

const two = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const timeOf = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const at = (...parts) => new Date(...parts).getTime();
const item = (ms, words) => ({ date: isoOf(new Date(ms)), time: timeOf(new Date(ms)), text: words });
const planned = (items, more = {}) => ({ [SETTINGS]: { "/notification": JSON.stringify({ title: "Habits", body: "Plain", allDone: "All done", until: "2099-01-01", items, ...more }) } });
const NOON = at(2026, 5, 10, 12, 0);
const MIN = 60000;

test("a push says what the app planned for that time, once, then that all is done, quietly and kept", async () => {
  const sw = load({ now: NOON, stores: planned([item(NOON, "Time for: Read"), item(NOON - 24 * 60 * MIN, "old"), item(NOON + 90 * MIN, "Time for: Run")]) });
  assert.deepEqual(await sw.push(), ["Time for: Read"]);
  assert.deepEqual({ tag: sw.shown[0].tag, renotify: sw.shown[0].renotify, title: sw.shown[0].title }, { tag: "habits", renotify: true, title: "Habits" });
  sw.shown.length = 0;
  assert.deepEqual(await sw.push(), ["All done"]);
  assert.deepEqual({ tag: sw.shown[0].tag, silent: sw.shown[0].silent }, { tag: "habits-none", silent: true });
  assert.deepEqual(await sw.push(), ["All done"], "replaced, not stacked");
});

test("all done falls back to the plan's plain wording", async () => {
  const sw = load({ now: NOON, stores: planned([], { allDone: undefined }) });
  assert.deepEqual(await sw.push(), ["Plain"]);
  assert.equal(sw.shown[0].tag, "habits-none");
});

test("a push delivered late, past midnight, still says what it came for", async () => {
  const sw = load({ now: at(2026, 5, 11, 0, 5), stores: planned([item(at(2026, 5, 10, 23, 30), "Late one")], { until: "2026-06-10" }) });
  assert.deepEqual(await sw.push(), ["Late one"]);
  const tooLate = load({ now: at(2026, 5, 11, 1, 31), stores: planned([item(at(2026, 5, 10, 23, 30), "Late one")]) });
  assert.deepEqual(await tooLate.push(), ["All done"]);
});

test("a push sent early says what comes next, and only that", async () => {
  const midnight = at(2026, 5, 11, 0, 0);
  const early = load({ now: midnight - 10000, stores: planned([item(midnight, "Midnight one")]) });
  assert.deepEqual(await early.push(), ["Midnight one"]);
  const hour = load({ now: NOON - 60 * MIN, stores: planned([item(NOON, "An hour early"), item(NOON + 10 * MIN, "After it"), item(NOON + 36 * MIN, "Too far")]) });
  assert.deepEqual(await hour.push(), ["An hour early"]);
  assert.deepEqual(await hour.push(NOON - 50 * MIN), ["After it\nAn hour early"]);
  hour.shown.length = 0;
  assert.deepEqual(await hour.push(NOON - 40 * MIN), ["All done"], "76 minutes ahead is not yet due");
});

test("what was shown is remembered by date and time, for two days", async () => {
  const sw = load({ now: NOON, stores: planned([item(NOON, "Today"), item(NOON + 24 * 60 * MIN, "Tomorrow")]) });
  await sw.push();
  sw.shown.length = 0;
  assert.deepEqual(await sw.push(NOON + 24 * 60 * MIN), ["Tomorrow"], "the same time on another day is another reminder");
  const keys = () => JSON.parse(sw.kept.get(SETTINGS).get("/shown")).keys;
  assert.equal(keys().length, 2);
  await sw.push(NOON + 3 * 24 * 60 * MIN);
  assert.deepEqual(keys(), []);
});

test("a later reminder keeps the lines of the one still on screen, without repeats, up to six", async () => {
  const items = Array.from({ length: 8 }, (_, i) => item(NOON + i * 5 * MIN, `Habit ${i}`));
  const sw = load({ now: NOON, stores: planned([...items, item(NOON + 5 * MIN, "Habit 0")]) });
  await sw.push();
  assert.deepEqual(await sw.push(NOON + 5 * MIN), ["Habit 1\nHabit 0"]);
  for (let i = 2; i < 8; i++) await sw.push(NOON + i * 5 * MIN);
  assert.deepEqual(sw.shown.map((n) => n.body), ["Habit 7\nHabit 6\nHabit 5\nHabit 4\nHabit 3\nHabit 2"]);
  assert.deepEqual(await sw.push(), ["Habit 7\nHabit 6\nHabit 5\nHabit 4\nHabit 3\nHabit 2"], "nothing new: the one on screen stays");
  assert.deepEqual({ tag: sw.shown[0].tag, silent: sw.shown[0].silent, renotify: sw.shown[0].renotify }, { tag: "habits", silent: true, renotify: undefined });
});

test("a push falls back to the plain wording without a plan, or past its last day", async () => {
  assert.deepEqual(await load().push(), ["Time for your habits."]);
  const stale = load({ now: NOON, stores: planned([item(NOON, "x")], { until: "2000-01-01" }) });
  assert.deepEqual(await stale.push(), ["Plain"]);
  assert.equal(stale.shown[0].tag, "habits");
});

test("a push always shows something, whatever the cache holds", async () => {
  const cases = ["not json", "null", "[]", '"text"', JSON.stringify({ title: 5, body: null, until: "2099-01-01", items: "none" }), JSON.stringify({ until: 7, items: [] })];
  for (const saved of cases) {
    const sw = load({ now: NOON, stores: { [SETTINGS]: { "/notification": saved } } });
    assert.deepEqual(await sw.push(), ["Time for your habits."], saved);
    assert.equal(sw.shown[0].title, "Habit Tracker", saved);
  }
  const good = item(NOON, "Good");
  const mixed = load({ now: NOON, stores: { [SETTINGS]: { "/shown": '{"keys":"x"}', ...planned([null, 3, { date: good.date }, { ...good, time: 720 }, { ...good, text: null }, { ...good, date: "soon" }, good])[SETTINGS] } } });
  assert.deepEqual(await mixed.push(), ["Good"]);
  const unreadable = load({ now: NOON, stores: planned([good]) });
  unreadable.kept.get(SETTINGS).get = () => {
    throw new Error("broken cache");
  };
  assert.deepEqual(await unreadable.push(), ["Time for your habits."]);
});

const tab = (url, more = {}) => ({ url: ORIGIN + url, focused: 0, went: [], async focus() { this.focused++; }, async navigate(to) { this.went.push(to); }, ...more });

test("a click on a reminder goes to the app's own tab, on Today, or opens one", async () => {
  const share = tab("/share.html#abc.def");
  const privacy = tab("/privacy.html");
  const app = tab("/index.html?x=1#settings");
  const sw = load({ windows: [share, privacy, app] });
  await sw.click();
  assert.deepEqual([share.focused, privacy.focused, app.focused, app.went, sw.opened], [0, 0, 1, ["./#today"], []]);

  const uncontrolled = tab("/", { navigate: async () => Promise.reject(new TypeError("not controlled")) });
  await load({ windows: [uncontrolled] }).click();
  assert.equal(uncontrolled.focused, 1);

  const none = load({ windows: [share, tab("/terms.html")] });
  await none.click();
  assert.deepEqual(none.opened, ["./#today"]);
});
