// Network first, so a deploy shows on the next load; the cache answers when offline or when a page is slow to arrive.
const CACHE = "habit-tracker";
const SLOW_AFTER = 3000;
// Pages opened from the cache take their files from it too, so versions never mix.
const fromCache = new Set();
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
  "src/app.js",
  "src/card.js",
  "src/crypto.js",
  "src/http.js",
  "src/i18n.js",
  "src/ics.js",
  "src/idb.js",
  "src/importer.js",
  "src/insights.js",
  "src/lib.js",
  "src/metrics.js",
  "src/server.js",
  "src/storage.js",
  "src/store.js",
  "src/theme.js",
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
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const cachedFor = (request) => caches.match(request, { ignoreSearch: true });

async function fromNetwork(request) {
  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

const offline = async (request) => (await cachedFor(request)) ?? (request.mode === "navigate" ? caches.match("./") : Response.error());

async function openPage(request, id) {
  const network = fromNetwork(request);
  // Once the cache has answered, a late failure has nobody left to tell.
  network.catch(() => {});
  let timer;
  const slow = new Promise((resolve) => (timer = setTimeout(resolve, SLOW_AFTER)));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
    const cached = await cachedFor(request);
    if (!cached) return await network;
    fromCache.add(id);
    return cached;
  } catch {
    fromCache.add(id);
    return offline(request);
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (event) => {
  const { request, clientId, resultingClientId } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  if (request.mode === "navigate") return event.respondWith(openPage(request, resultingClientId));
  event.respondWith(
    (async () => (fromCache.has(clientId) && (await cachedFor(request))) || fromNetwork(request).catch(() => offline(request)))(),
  );
});

const SETTINGS = "habit-tracker-settings";
// A push held back by a sleeping phone still says what it came for, up to this many minutes late.
const LATE_MINUTES = 120;
const minuteOf = (time) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
const two = (n) => String(n).padStart(2, "0");

const readJson = async (cache, key) => (await (await cache.match(key))?.json().catch(() => null)) ?? null;

// What to say now, from the reminders the app wrote out for the coming days: those of today whose time has come
// and that were not shown yet. Null once the app has not been opened for longer than it planned.
async function dueTexts(cache, saved, now) {
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  if (!Array.isArray(saved.items) || !(saved.until >= date)) return null;
  const minute = now.getHours() * 60 + now.getMinutes();
  const seen = await readJson(cache, "shown");
  const shown = seen?.date === date ? seen.times : [];
  const due = saved.items.filter((x) => x.date === date && minuteOf(x.time) <= minute + 1 && minuteOf(x.time) > minute - LATE_MINUTES && !shown.includes(x.time));
  await cache.put("shown", new Response(JSON.stringify({ date, times: [...shown, ...due.map((x) => x.time)] })));
  return due.map((x) => x.text);
}

// A reminder arrives with no text, so the server never holds any. The app leaves the wording where this can read it.
async function remind() {
  const cache = await caches.open(SETTINGS);
  const saved = (await readJson(cache, "notification")) ?? { title: "Habit Tracker", body: "Time for your habits." };
  const texts = await dueTexts(cache, saved, new Date());
  if (texts && !texts.length) {
    // Browsers want a notification for every push; with nothing left to remind of, it is taken back at once.
    await self.registration.showNotification(saved.title, { tag: "habits-none", silent: true });
    for (const shown of await self.registration.getNotifications({ tag: "habits-none" })) shown.close();
    return;
  }
  return self.registration.showNotification(saved.title, {
    body: texts ? texts.join("\n") : saved.body,
    icon: "icons/icon-192.png",
    tag: "habits",
  });
}

self.addEventListener("push", (event) => event.waitUntil(remind()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow("./"))));
});
