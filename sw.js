// Kept equal to package.json's version by a test. A release reaches people only when this file's bytes change: raising this is what does it.
const VERSION = "1.2.0";
const PREFIX = "habit-tracker";
const SETTINGS = `${PREFIX}-settings`;
// One cache per release, filled whole at install and served from first, so a page never mixes files of two releases.
const CACHE = `${PREFIX}-${VERSION}`;
const SHELL = [
  "./",
  "index.html",
  "style.css",
  "logo.png",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/maskable-512.png",
  "icons/apple-touch-icon.png",
  "privacy.html",
  "share.html",
  "terms.html",
  "src/account.js",
  "src/alerts.js",
  "src/app.js",
  "src/card.js",
  "src/crypto.js",
  "src/goals.js",
  "src/habits.js",
  "src/http.js",
  "src/i18n.js",
  "src/ics.js",
  "src/idb.js",
  "src/importer.js",
  "src/insights.js",
  "src/lib.js",
  "src/metrics.js",
  "src/progress.js",
  "src/server.js",
  "src/settings.js",
  "src/shared.js",
  "src/storage.js",
  "src/store.js",
  "src/tasks.js",
  "src/theme.js",
  "src/today.js",
  "src/ui.js",
  "src/version.js",
  "src/viewer.js",
  "fonts/barlow-condensed-latin-600-normal.woff2",
  "fonts/barlow-condensed-latin-700-normal.woff2",
  "fonts/barlow-latin-400-normal.woff2",
  "fonts/barlow-latin-500-normal.woff2",
  "fonts/barlow-latin-600-normal.woff2",
];

self.addEventListener("install", (event) => {
  // Past the browser's HTTP cache, or a stale copy could be stored under the new version.
  const fresh = SHELL.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

async function takeOver() {
  // The origin is shared with other sites, so only this app's caches are touched.
  const old = (await caches.keys()).filter((name) => name !== CACHE && name !== SETTINGS && (name === PREFIX || name.startsWith(`${PREFIX}-`)));
  await Promise.all(old.map((name) => caches.delete(name)));
  await self.clients.claim();
}

self.addEventListener("activate", (event) => event.waitUntil(takeOver()));

async function respond(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  // Offline or a failing server: any page of the app opens as the app.
  const shell = async () => (request.mode === "navigate" ? await cache.match("./") : undefined);
  try {
    const response = await fetch(request);
    return response.status >= 500 ? ((await shell()) ?? response) : response;
  } catch {
    return (await shell()) ?? Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  event.respondWith(respond(request));
});

const GENERIC = { title: "Habit Tracker", body: "Time for your habits." };
const ICON = "icons/icon-192.png";
const MINUTE = 60000;
// A push held back by a sleeping phone still says what it came for, up to this late.
const LATE = 120 * MINUTE;
// One sent early, by a clock change or a few seconds before midnight, says what comes next.
const EARLY = 75 * MINUTE;
const DUE_SLACK = 1.5 * MINUTE;
const KEEP_SHOWN = 2 * 24 * 60 * MINUTE;
const MAX_LINES = 6;
const two = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

// The moment a date and a time name on this device's clock; NaN when either is malformed.
function stamp(date, time) {
  const d = typeof date === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = typeof time === "string" && /^(\d{2}):(\d{2})$/.exec(time);
  return d && t ? new Date(+d[1], d[2] - 1, +d[3], +t[1], +t[2]).getTime() : NaN;
}

const keyOf = (item) => `${item.date} ${item.time}`;

const readJson = async (cache, key) => (await (await cache.match(key))?.json().catch(() => null)) ?? null;

// What to say now, from the reminders the app wrote out for the coming days: those whose time has come and that
// were not shown yet, else the next ones when the push came early. Null once the app has not been opened for
// longer than it planned.
async function dueTexts(cache, saved, now) {
  if (!Array.isArray(saved.items) || typeof saved.until !== "string" || !(saved.until >= isoOf(new Date(now - LATE)))) return null;
  // The plan says which clock it was made on; while that still holds, a push is not early.
  const early = saved.offset === new Date(now).getTimezoneOffset() ? DUE_SLACK : EARLY;
  const seen = await readJson(cache, "shown");
  const shown = (Array.isArray(seen?.keys) ? seen.keys : []).filter((key) => typeof key === "string" && stamp(...key.split(" ")) > now - KEEP_SHOWN);
  const open = saved.items
    .filter((x) => x && typeof x.text === "string")
    .map((x) => ({ ...x, at: stamp(x.date, x.time) }))
    .filter((x) => x.at > now - LATE && x.at <= now + early && !shown.includes(keyOf(x)));
  let due = open.filter((x) => x.at <= now + DUE_SLACK);
  if (!due.length && open.length) {
    const next = Math.min(...open.map((x) => x.at));
    due = open.filter((x) => x.at === next);
  }
  const keys = [...new Set([...shown, ...due.map(keyOf)])];
  await cache.put("shown", new Response(JSON.stringify({ keys }))).catch(() => {});
  return due.map((x) => x.text);
}

const linesOf = (notification) => String(notification.body ?? "").split("\n").filter(Boolean);

// A reminder arrives with no text, so the server never holds any. The app leaves the wording where this can read it.
// Browsers want a notification kept on screen for every push, so each path ends in one.
async function remind() {
  let { title, body } = GENERIC;
  let texts = null;
  let allDone = "";
  try {
    const cache = await caches.open(SETTINGS);
    const saved = await readJson(cache, "notification");
    if (saved && typeof saved === "object") {
      if (typeof saved.title === "string" && saved.title) title = saved.title;
      if (typeof saved.body === "string" && saved.body) body = saved.body;
      if (typeof saved.allDone === "string") allDone = saved.allDone;
      texts = await dueTexts(cache, saved, Date.now());
    }
  } catch {
    texts = null;
  }
  const show = (text, options) => self.registration.showNotification(title, { body: text, icon: ICON, ...options });
  if (!texts) return show(body, { tag: "habits", renotify: true });
  // A new reminder replaces the one on screen, so it carries that one's lines along.
  const earlier = (await self.registration.getNotifications({ tag: "habits" }).catch(() => [])).flatMap(linesOf).filter((line) => line !== body);
  const lines = [...new Set([...texts, ...earlier])].slice(0, MAX_LINES);
  if (texts.length) return show(lines.join("\n"), { tag: "habits", renotify: true });
  if (lines.length) return show(lines.join("\n"), { tag: "habits", silent: true });
  return show(allDone || body, { tag: "habits-none", silent: true });
}

self.addEventListener("push", (event) => event.waitUntil(remind()));

const APP_PAGES = ["./", "index.html"].map((page) => new URL(page, location.href).pathname);

async function openApp() {
  const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const app = open.find((client) => APP_PAGES.includes(new URL(client.url).pathname));
  if (!app) return self.clients.openWindow("./#today");
  await app.focus();
  // Only a window this worker controls can be navigated.
  if (app.navigate) await app.navigate("./#today").catch(() => {});
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp());
});
