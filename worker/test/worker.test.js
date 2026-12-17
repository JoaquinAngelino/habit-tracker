import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../src/index.js";
import { fakeD1 } from "./fake-d1.js";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const ORIGIN = "https://joaquinangelino.github.io";

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const google = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const stranger = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", google.publicKey)), kid: "k1", alg: "RS256", use: "sig" };

globalThis.fetch = async (url) => {
  assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
  return Response.json({ keys: [publicJwk] }, { headers: { "Cache-Control": "public, max-age=3600" } });
};

async function idToken(claims = {}, key = google.privateKey) {
  const header = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-user-1",
    exp: Math.floor(Date.now() / 1000) + 3600,
    jti: crypto.randomUUID(),
    ...claims,
  }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(signature))}`;
}

let env;
beforeEach(() => {
  env = { DB: fakeD1(), GOOGLE_CLIENT_ID: CLIENT_ID, ALLOWED_ORIGINS: `${ORIGIN},http://localhost:8765`, PASSKEY_WORK_BITS: "4" };
});

async function call(method, path, { token, body, bytes, origin = ORIGIN, headers: extra = {} } = {}) {
  const headers = { Origin: origin, ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (bytes !== undefined) headers["Content-Type"] = "application/octet-stream";
  const payload = body === undefined ? bytes : JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers, body: payload }), env);
  const version = res.headers.get("X-Version");
  if (res.headers.get("Content-Type") === "application/octet-stream") {
    return { status: res.status, headers: res.headers, version, data: new TextDecoder().decode(await res.arrayBuffer()) };
  }
  const text = await res.text();
  return { status: res.status, headers: res.headers, version, body: text ? JSON.parse(text) : null };
}

const enc = (s) => new TextEncoder().encode(s);
const put = (token, version, data) => call("PUT", "/vault", { token, bytes: enc(data), headers: { "X-Version": String(version) } });
const get = (token, have) => call("GET", "/vault", { token, headers: have ? { "X-Have": have } : {} });

async function signIn(claims) {
  const res = await call("POST", "/session", { body: { credential: await idToken(claims) } });
  assert.equal(res.status, 200);
  return res.body.token;
}

test("a signed-in user saves and reads their encrypted data with version checks", async () => {
  const token = await signIn();
  assert.equal((await call("GET", "/vault", { token })).status, 404);

  const v1 = (await put(token, 0, "one")).version;
  assert.match(v1, /^[0-9a-f]{16}$/);
  const first = await get(token);
  assert.deepEqual([first.version, first.data], [v1, "one"]);
  assert.equal(env.DB.sql.prepare("SELECT typeof(envelope) AS t FROM vaults").get().t, "blob");

  // Another device that read nothing, or an older version, is refused instead of overwriting.
  assert.equal((await put(token, 0, "stale")).status, 409);
  const v2 = (await put(token, v1, "two")).version;
  assert.notEqual(v2, v1);
  assert.equal((await put(token, v1, "stale")).status, 409);
  assert.equal((await get(token)).data, "two");
});

test("signing in twice with the same Google account reaches the same data", async () => {
  const first = await signIn();
  await put(first, 0, "mine");
  const second = await signIn();
  assert.notEqual(first, second);
  assert.equal((await call("GET", "/vault", { token: second })).data, "mine");

  const other = await signIn({ sub: "google-user-2" });
  assert.equal((await call("GET", "/vault", { token: other })).status, 404);
});

test("forged, foreign, expired and malformed sign-ins are rejected", async () => {
  const cases = [
    await idToken({}, stranger.privateKey),
    await idToken({ aud: "someone-else.apps.googleusercontent.com" }),
    await idToken({ iss: "https://evil.example" }),
    await idToken({ exp: Math.floor(Date.now() / 1000) - 3600 }),
    "not.a.token",
    `${(await idToken()).split(".").slice(0, 2).join(".")}.%%%`,
    "",
  ];
  for (const credential of cases) assert.equal((await call("POST", "/session", { body: { credential } })).status, 401);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("requests need a live session", async () => {
  assert.equal((await call("GET", "/vault")).status, 401);
  assert.equal((await call("GET", "/vault", { token: "made-up" })).status, 401);

  const token = await signIn();
  assert.equal((await call("DELETE", "/session", { token })).status, 204);
  assert.equal((await call("GET", "/vault", { token })).status, 401);

  const expired = await signIn();
  env.DB.sql.exec("UPDATE sessions SET expires_at = 0");
  assert.equal((await call("GET", "/vault", { token: expired })).status, 401);
});

test("an active session is extended, at most once every few days", async () => {
  const token = await signIn();
  const expiry = () => env.DB.sql.prepare("SELECT expires_at FROM sessions").get().expires_at;
  const fresh = expiry();
  await call("GET", "/vault", { token });
  assert.equal(expiry(), fresh);

  env.DB.sql.exec(`UPDATE sessions SET expires_at = ${Date.now() + 30 * 86_400_000}`);
  await call("GET", "/vault", { token });
  assert.ok(expiry() >= fresh);
});

test("deleting the account removes the user, sessions and data", async () => {
  const token = await signIn();
  await put(token, 0, "bye");
  assert.equal((await call("DELETE", "/account", { token })).status, 204);
  for (const table of ["users", "sessions", "vaults"]) assert.equal(env.DB.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
  assert.equal((await call("GET", "/vault", { token })).status, 401);
});

test("bad writes are refused", async () => {
  const token = await signIn();
  assert.equal((await put(token, "not a version", "data")).status, 400);
  assert.equal((await call("PUT", "/vault", { token, bytes: enc("data") })).status, 400);
  assert.equal((await put(token, 0, "")).status, 400);
  assert.equal((await put(token, 0, "x".repeat(1_000_001))).status, 413);
  assert.equal((await call("POST", "/vault", { token })).status, 404);
});

test("only the app's own origins get CORS headers", async () => {
  const preflight = await worker.fetch(new Request("https://api.test/vault", { method: "OPTIONS", headers: { Origin: ORIGIN } }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  assert.equal(preflight.headers.get("Access-Control-Expose-Headers"), "X-Version");

  const local = await call("GET", "/vault", { origin: "http://localhost:8765" });
  assert.equal(local.headers.get("Access-Control-Allow-Origin"), "http://localhost:8765");
  const other = await call("GET", "/vault", { origin: "https://evil.example" });
  assert.equal(other.headers.get("Access-Control-Allow-Origin"), null);
});

test("sign-in is refused until a Google client ID is configured", async () => {
  env.GOOGLE_CLIENT_ID = "";
  assert.equal((await call("POST", "/session", { body: { credential: await idToken() } })).status, 503);
});

test("a client that already has the current version gets no data back, and a conflict returns the newer data", async () => {
  const token = await signIn();
  const v1 = (await put(token, 0, "one")).version;
  const same = await get(token, v1);
  assert.deepEqual([same.status, same.version, same.body], [204, v1, null]);
  const v2 = (await put(token, v1, "two")).version;
  const newer = await get(token, v1);
  assert.deepEqual([newer.status, newer.version, newer.data], [200, v2, "two"]);

  const conflict = await put(token, v1, "stale");
  assert.deepEqual([conflict.status, conflict.version, conflict.data], [409, v2, "two"]);
  // Clients from before headers sent the version in the query string.
  assert.equal((await call("GET", `/vault?have=${v2}`, { token })).status, 204);
});

test("a recreated vault never matches a version a device still holds", async () => {
  const token = await signIn();
  const old = (await put(token, 0, "before")).version;
  await call("DELETE", "/account", { token });
  const again = await signIn();
  await put(again, 0, "after");
  assert.equal((await get(again, old)).data, "after");
  assert.equal((await put(again, old, "stale")).status, 409);
});

test("a vault stored as text by an older worker is served as its bytes", async () => {
  const token = await signIn();
  await put(token, 0, "x");
  env.DB.sql.exec(`UPDATE vaults SET envelope = '{"v":2}'`);
  assert.equal((await get(token)).data, '{"v":2}');
});

test("each account keeps at most 20 sessions", async () => {
  for (let i = 0; i < 25; i++) await signIn();
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 20);
});

test("unknown key ids refetch Google's keys at most once a minute", async () => {
  let fetches = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => (fetches++, real(url));
  await signIn();
  const before = fetches;
  const header = b64url(JSON.stringify({ alg: "RS256", kid: "unknown", typ: "JWT" }));
  for (let i = 0; i < 5; i++) await call("POST", "/session", { body: { credential: `${header}.e30.x` } });
  assert.ok(fetches - before <= 1);
  globalThis.fetch = real;
});

// A stand-in authenticator: a P-256 key that signs what a browser would.
const HOST_HASH = async (origin) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc(new URL(origin).hostname)));

async function newPasskey(id = "credential-0123456789") {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { id, pair, publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey))) };
}

const challenge = async () => (await call("POST", "/passkey/challenge")).body.challenge;
const clientJson = (type, value, origin = ORIGIN, more = {}) => b64url(JSON.stringify({ type, challenge: value, origin, ...more }));

// The work a new passkey account costs: a nonce whose hash with the challenge starts with `bits` zero bits.
function solve(value, bits = 4) {
  for (let n = 0; ; n++) {
    const hash = createHash("sha256").update(value + n).digest();
    if (hash.readUInt32BE(0) >>> (32 - bits) === 0) return String(n);
  }
}

function der(raw) {
  const int = (bytes) => {
    let b = [...bytes];
    while (b.length > 1 && b[0] === 0) b.shift();
    if (b[0] & 0x80) b = [0, ...b];
    return [2, b.length, ...b];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

// Flags 5: a person was present and verified. Passkeys that sync report a use count of 0.
async function assertion(passkey, { origin = ORIGIN, flags = 5, count = 0, value } = {}) {
  const clientDataJSON = clientJson("webauthn.get", value ?? (await challenge()), origin);
  const authenticatorData = new Uint8Array([...(await HOST_HASH(origin)), flags, 0, 0, 0, count]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", Buffer.from(clientDataJSON, "base64url")));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, passkey.pair.privateKey, new Uint8Array([...authenticatorData, ...hash])));
  return { credentialId: passkey.id, authenticatorData: b64url(authenticatorData), clientDataJSON, signature: b64url(der(raw)) };
}

async function register(passkey, token, more = {}) {
  const value = await challenge();
  const body = { credentialId: passkey.id, publicKey: passkey.publicKey, clientDataJSON: clientJson("webauthn.create", value), work: solve(value), ...more };
  return call("POST", "/passkey/register", { token, body });
}

test("a passkey makes an account and signs back in to it", async () => {
  const passkey = await newPasskey();
  const made = await register(passkey);
  assert.equal(made.status, 200);
  await put(made.body.token, 0, "mine");
  const back = await call("POST", "/passkey/session", { body: await assertion(passkey) });
  assert.deepEqual([back.status, back.body.userId], [200, made.body.userId]);
  assert.equal((await get(back.body.token)).data, "mine");
  assert.equal((await register(passkey)).status, 409);
});

test("a passkey that cannot be stored leaves no account behind", async (t) => {
  t.mock.method(console, "error", () => {});
  env.DB.sql.exec("CREATE TRIGGER no_passkeys BEFORE INSERT ON passkeys BEGIN SELECT RAISE(ABORT, 'no'); END");
  assert.equal((await register(await newPasskey())).status, 500);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("a passkey added while signed in opens that same account", async () => {
  const token = await signIn();
  await put(token, 0, "google data");
  const elsewhere = await signIn();
  const passkey = await newPasskey();
  const added = await register(passkey, token);
  assert.deepEqual([added.status, added.body.token], [200, undefined]);
  // Adding a way in ends the account's other sessions.
  assert.equal((await get(elsewhere)).status, 401);
  const back = await call("POST", "/passkey/session", { body: await assertion(passkey) });
  // Both ways in name the account the same, so a device does not take it for someone else's.
  const google = await call("POST", "/session", { body: { credential: await idToken() } });
  assert.equal(back.body.userId, google.body.userId);
  assert.deepEqual([back.body.googleSub, google.body.googleSub], ["google-user-1", "google-user-1"]);
  assert.equal((await get(back.body.token)).data, "google data");
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.deepEqual((await call("GET", "/passkeys", { token: back.body.token })).body, { count: 1, google: true });
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now() - 11 * 60_000);
  assert.equal((await call("DELETE", "/passkeys", { token: back.body.token })).status, 403);
  assert.equal((await call("GET", "/passkeys", { token: back.body.token })).body.count, 1);
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now());
  const removed = await call("DELETE", "/passkeys", { token: back.body.token });
  assert.deepEqual([removed.status, removed.body], [200, { count: 0 }]);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey) })).status, 401);
});

test("a session that is not fresh cannot add a passkey, and a passkey-only account keeps the passkey it signed in with", async () => {
  const token = await signIn();
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now() - 11 * 60_000);
  assert.equal((await register(await newPasskey(), token)).status, 403);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM passkeys").get().n, 0);

  const first = await newPasskey("credential-only-000000");
  const second = await newPasskey("credential-only-111111");
  const made = await register(first);
  assert.equal(made.body.googleSub, null);
  await register(second, made.body.token);
  const back = await call("POST", "/passkey/session", { body: await assertion(second) });
  assert.equal(back.body.googleSub, null);
  assert.deepEqual((await call("GET", "/passkeys", { token: back.body.token })).body, { count: 2, google: false });
  const removed = await call("DELETE", "/passkeys", { token: back.body.token });
  assert.deepEqual([removed.status, removed.body], [200, { count: 1 }]);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(first) })).status, 401);
  const kept = await call("POST", "/passkey/session", { body: await assertion(second) });
  assert.equal(kept.status, 200);
  // Sessions from before sessions recorded their passkey cannot tell which one to keep.
  env.DB.sql.exec("UPDATE sessions SET passkey_id = NULL");
  assert.equal((await call("DELETE", "/passkeys", { token: kept.body.token })).status, 409);
});

test("passkey sign-in refuses a reused challenge, another site, a missing person, a wrong key and an unknown credential", async () => {
  const passkey = await newPasskey();
  await register(passkey);
  const once = await assertion(passkey);
  assert.equal((await call("POST", "/passkey/session", { body: once })).status, 200);
  assert.equal((await call("POST", "/passkey/session", { body: once })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { origin: "https://evil.example" }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { flags: 0 }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { flags: 1 }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { value: "made-up" }) })).status, 401);
  const other = await newPasskey();
  assert.equal((await call("POST", "/passkey/session", { body: await assertion({ ...passkey, pair: other.pair }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion({ ...other, id: "credential-unknown-000" }) })).status, 401);
  env.DB.sql.prepare("UPDATE challenges SET expires_at = 0").run();
  const stale = await challenge();
  env.DB.sql.prepare("UPDATE challenges SET expires_at = 1").run();
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { value: stale }) })).status, 401);
});

test("a published link is readable by anyone with its address, keeps the address when republished, and can be taken down", async () => {
  const token = await signIn();
  assert.equal((await call("POST", "/link/feed", { bytes: enc("x") })).status, 401);
  assert.equal((await call("PUT", "/link/feed", { token, bytes: enc("x") })).status, 404);
  const first = await call("POST", "/link/feed", { token, bytes: enc("BEGIN:VCALENDAR") });
  assert.match(first.body.token, /^[\w-]{32}$/);
  const read = await worker.fetch(new Request(`https://api.test/feed/${first.body.token}.ics`), env);
  assert.deepEqual([read.status, read.headers.get("Content-Type"), await read.text()], [200, "text/calendar; charset=utf-8", "BEGIN:VCALENDAR"]);
  assert.equal(read.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal((await call("PUT", "/link/feed", { token, bytes: enc("again") })).body.token, first.body.token);
  const share = await call("POST", "/link/share", { token, bytes: enc("sealed") });
  assert.notEqual(share.body.token, first.body.token);
  assert.deepEqual((await call("GET", "/links", { token })).body, { feed: first.body.token, share: share.body.token });
  assert.equal((await call("GET", `/share/${share.body.token}`)).data, "sealed");
  assert.equal((await call("GET", `/share/${first.body.token}`)).status, 404);
  assert.equal((await call("PUT", "/link/share", { token, bytes: new Uint8Array(300_001) })).status, 413);
  assert.equal((await call("DELETE", "/link/feed", { token })).status, 204);
  assert.equal((await call("GET", `/feed/${first.body.token}.ics`)).status, 404);
  // Another device bringing its copy up to date does not publish it again.
  assert.equal((await call("PUT", "/link/feed", { token, bytes: enc("stale device") })).status, 404);
  assert.deepEqual((await call("GET", "/links", { token })).body, { share: share.body.token });
});

test("the recovery blob is kept per account and goes with it", async () => {
  const token = await signIn();
  assert.equal((await call("GET", "/recovery", { token })).status, 404);
  assert.equal((await call("PUT", "/recovery", { token, bytes: enc("wrapped") })).status, 204);
  assert.equal((await call("PUT", "/recovery", { token, bytes: enc("wrapped again") })).status, 204);
  assert.equal((await call("GET", "/recovery", { token })).data, "wrapped again");
  assert.equal((await call("GET", "/recovery", { token: await signIn({ sub: "someone-else" }) })).status, 404);
  await call("POST", "/link/feed", { token, bytes: enc("x") });
  await register(await newPasskey(), token);
  await call("PUT", "/reminders", { token, body: { endpoint: "https://fcm.googleapis.com/fcm/send/a", minutes: [1] } });
  assert.equal((await call("DELETE", "/account", { token })).status, 204);
  for (const table of ["recovery", "links", "passkeys", "reminders"]) {
    assert.equal(env.DB.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
});

test("reminders push, with no body, to the devices due that minute and forget the ones that are gone", async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.privateKey);
  env.VAPID_PUBLIC_KEY = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  env.VAPID_PRIVATE_KEY = jwk.d;
  env.VAPID_SUBJECT = "https://example.test/";
  const token = await signIn();
  const phone = "https://fcm.googleapis.com/fcm/send/phone";
  const gone = "https://updates.push.services.mozilla.com/wpush/v2/gone";
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: "https://evil.example/x", minutes: [1] } })).status, 400);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: phone, minutes: [1440] } })).status, 400);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: phone, minutes: [450, 450, 1200] } })).status, 204);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: gone, minutes: [450] } })).status, 204);

  const sent = [];
  const googleFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    return new Response(null, { status: url === gone ? 410 : 201 });
  };
  try {
    await cron("2026-11-24T07:29:00Z");
    assert.equal(sent.length, 0);
    await cron("2026-11-24T07:30:20Z");
  } finally {
    globalThis.fetch = googleFetch;
  }
  assert.deepEqual(sent.map((x) => x.url).sort(), [phone, gone].sort());
  const { init } = sent.find((x) => x.url === phone);
  assert.deepEqual([init.method, init.body, init.headers.TTL, init.headers.Urgency], ["POST", undefined, "3600", "high"]);
  const [, jwt, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(init.headers.Authorization);
  const [head, claims, signature] = jwt.split(".");
  assert.equal(k, env.VAPID_PUBLIC_KEY);
  assert.equal(JSON.parse(Buffer.from(claims, "base64url")).aud, "https://fcm.googleapis.com");
  assert.equal(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, keys.publicKey, Buffer.from(signature, "base64url"), enc(`${head}.${claims}`)), true);
  assert.deepEqual(env.DB.sql.prepare("SELECT endpoint, minute FROM reminders ORDER BY minute").all().map((r) => [r.endpoint, r.minute]), [[phone, 450], [phone, 1200]]);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: phone, minutes: [] } })).status, 204);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM reminders").get().n, 0);
});

test("an account can have reminders on a handful of devices, and a service is signed for once per run", async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  env.VAPID_PUBLIC_KEY = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  env.VAPID_PRIVATE_KEY = (await crypto.subtle.exportKey("jwk", keys.privateKey)).d;
  const token = await signIn();
  const device = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
  for (let n = 0; n < 5; n++) assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: device(n), minutes: [60] } })).status, 204);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: device(5), minutes: [60] } })).status, 400);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: device(0), minutes: [61] } })).status, 204);

  const headers = [];
  const googleFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    headers.push(init.headers.Authorization);
    return new Response(null, { status: 201 });
  };
  try {
    await cron("2026-11-24T01:00:00Z");
  } finally {
    globalThis.fetch = googleFetch;
  }
  assert.equal(headers.length, 4);
  assert.equal(new Set(headers).size, 1);
});

test("a reminder with weekdays is pushed only on those days, and one without on every day", async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  env.VAPID_PUBLIC_KEY = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  env.VAPID_PRIVATE_KEY = (await crypto.subtle.exportKey("jwk", keys.privateKey)).d;
  const token = await signIn();
  const device = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
  const TUESDAY = 1 << 2;
  const WEDNESDAY = 1 << 3;
  for (const minutes of [[[60, 0]], [[60, 128]], [[60, 1.5]], [[60]], [[1440, 1]], [[60, TUESDAY, 1]]]) {
    assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: device("tue"), minutes } })).status, 400);
  }
  await call("PUT", "/reminders", { token, body: { endpoint: device("tue"), minutes: [[60, TUESDAY]] } });
  await call("PUT", "/reminders", { token, body: { endpoint: device("daily"), minutes: [60] } });
  await call("PUT", "/reminders", { token, body: { endpoint: device("both"), minutes: [[60, TUESDAY], [60, WEDNESDAY]] } });
  assert.equal(env.DB.sql.prepare("SELECT days FROM reminders WHERE endpoint = ?").get(device("both")).days, TUESDAY | WEDNESDAY);

  const sent = [];
  const googleFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (sent.push(url), new Response(null, { status: 201 }));
  const tick = async (iso) => {
    await cron(iso);
    return sent.splice(0).sort();
  };
  try {
    assert.deepEqual(await tick("2026-11-24T01:00:00Z"), [device("both"), device("daily"), device("tue")]);
    assert.deepEqual(await tick("2026-11-25T01:00:00Z"), [device("both"), device("daily")]);
    assert.deepEqual(await tick("2026-11-26T01:00:00Z"), [device("daily")]);
  } finally {
    globalThis.fetch = googleFetch;
  }
});

test("the open passkey routes are limited per address", async () => {
  const from = (ip) => ({ headers: { "CF-Connecting-IP": ip } });
  for (let n = 0; n < 30; n++) assert.equal((await call("POST", "/passkey/challenge", from("1.1.1.1"))).status, 200);
  assert.equal((await call("POST", "/passkey/challenge", from("1.1.1.1"))).status, 429);
  assert.equal((await call("POST", "/passkey/challenge", from("2.2.2.2"))).status, 200);
  for (let n = 0; n < 5; n++) await call("POST", "/passkey/register", { ...from("3.3.3.3"), body: {} });
  assert.equal((await call("POST", "/passkey/register", { ...from("3.3.3.3"), body: {} })).status, 429);
  // An IPv6 /64 is one address.
  for (const ip of ["2001:db8:1:2::1", "2001:0db8:1:2:aaaa::5", "2001:db8:1:2:0:0:0:9", "2001:db8:1:2::a:b", "2001:db8:1:2::c"]) {
    await call("POST", "/passkey/register", { ...from(ip), body: {} });
  }
  assert.equal((await call("POST", "/passkey/register", { ...from("2001:db8:1:2:ffff::1"), body: {} })).status, 429);
  assert.notEqual((await call("POST", "/passkey/register", { ...from("2001:db8:1:3::1"), body: {} })).status, 429);
});

test("new passkey accounts are capped across all addresses, and refused requests do not count", async () => {
  const from = (n) => ({ headers: { "CF-Connecting-IP": `10.0.0.${n}` } });
  const signUp = async (n) => {
    const passkey = await newPasskey(`credential-cap-${String(n).padStart(6, "0")}`);
    const value = (await call("POST", "/passkey/challenge", from(n))).body.challenge;
    return call("POST", "/passkey/register", { ...from(n), body: { credentialId: passkey.id, publicKey: passkey.publicKey, clientDataJSON: clientJson("webauthn.create", value), work: solve(value) } });
  };
  for (let n = 100; n < 110; n++) assert.equal((await call("POST", "/passkey/register", { ...from(n), body: {} })).status, 401);
  for (let n = 0; n < 50; n++) assert.equal((await signUp(n)).status, 200);
  assert.equal((await signUp(50)).status, 429);
  assert.notEqual((await register(await newPasskey(), await signIn())).status, 429);
});

test("the hourly sweep removes expired rate limit rows of every address", async () => {
  for (const ip of ["1.1.1.1", "2.2.2.2"]) {
    await call("POST", "/passkey/challenge", { headers: { "CF-Connecting-IP": ip } });
    await call("POST", "/passkey/register", { headers: { "CF-Connecting-IP": ip }, body: {} });
  }
  const rows = () => env.DB.sql.prepare("SELECT COUNT(*) AS n FROM rate_limits").get().n;
  const sweep = async (time) => {
    const waits = [];
    worker.scheduled({ scheduledTime: time }, env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  };
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  await sweep(hour);
  assert.equal(rows(), 4);
  await sweep(hour + 3_600_000 + 60_000);
  assert.equal(rows(), 4);
  await sweep(hour + 3_600_000);
  assert.equal(rows(), 0);
});

test("a passkey whose use count does not move forward is refused", async () => {
  const passkey = await newPasskey();
  await register(passkey);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { count: 7 }) })).status, 200);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { count: 7 }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { count: 0 }) })).status, 401);
  assert.equal((await call("POST", "/passkey/session", { body: await assertion(passkey, { count: 8 }) })).status, 200);
});

const DAY = 86_400_000;
const device = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
const remindAt = (token, endpoint, minutes, zone) => call("PUT", "/reminders", { token, body: { endpoint, minutes, zone } });
const count = (sql, ...args) => env.DB.sql.prepare(sql).get(...args).n;

// Plays a run that cron starts at `start`, on a clock that only moves when the worker waits: `onWait` runs
// during the wait, which ends `early` ms too soon. Returns the time the run ended at.
async function runFrom(start, { scheduledTime = start, onWait = () => {}, early = 0 } = {}) {
  const real = { now: Date.now, setTimeout: globalThis.setTimeout };
  let clock = start;
  Date.now = () => clock;
  globalThis.setTimeout = (done, ms) => {
    Promise.resolve(onWait()).then(() => {
      clock += ms - early;
      done();
    });
  };
  const waits = [];
  try {
    await worker.scheduled({ scheduledTime }, env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  } finally {
    Date.now = real.now;
    globalThis.setTimeout = real.setTimeout;
  }
  return clock;
}

// The run that sends the reminders of the minute `time` is in, started 52 seconds before it.
function cron(time) {
  const at = typeof time === "string" ? Date.parse(time) : time;
  return runFrom(Math.floor(at / 60_000) * 60_000 - 52_000, { scheduledTime: at });
}

// Runs `run` with reminders on and the push services played by `answer`; `tick` returns where a run pushed.
async function withPush(answer, run) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  env.VAPID_PUBLIC_KEY = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  env.VAPID_PRIVATE_KEY = (await crypto.subtle.exportKey("jwk", keys.privateKey)).d;
  const sent = [];
  const googleFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes("googleapis.com/oauth2") ? googleFetch(url) : (sent.push(url), answer(url, init)));
  const tick = async (time) => {
    await cron(time);
    return sent.splice(0).sort();
  };
  try {
    await run(tick);
  } finally {
    globalThis.fetch = googleFetch;
  }
}

const ok = () => new Response(null, { status: 201 });

test("a body that is not a JSON object is refused, not an error", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const token = await signIn();
  for (const body of [null, [], "text", 1, true]) {
    assert.equal((await call("POST", "/session", { body })).status, 400);
    assert.equal((await call("POST", "/passkey/register", { body })).status, 400);
    assert.equal((await call("POST", "/passkey/session", { body })).status, 400);
    assert.equal((await call("PUT", "/reminders", { token, body })).status, 400);
  }
  assert.equal((await call("POST", "/session", { bytes: enc("{") })).status, 400);
  assert.equal(errors.mock.callCount(), 0);
});

// A body with no length, sent `size` bytes at a time for as long as the worker keeps reading.
function endless(size, sizes = []) {
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      const chunk = sizes.length ? sizes.shift() : size;
      if (chunk) controller.enqueue(new Uint8Array(chunk).fill(120));
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { body, cancelled: () => cancelled };
}

const stream = (method, path, token, body, headers = {}) =>
  worker.fetch(new Request(`https://api.test${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body, duplex: "half" }), env);

test("an oversized body is refused by its length, and a chunked one as soon as it passes the cap", async () => {
  const token = await signIn();
  assert.equal((await call("POST", "/session", { body: { credential: "x".repeat(20_000) } })).status, 413);
  assert.equal((await call("PUT", "/reminders", { token, body: { endpoint: device(1), minutes: [], pad: "x".repeat(20_000) } })).status, 413);
  assert.equal((await call("PUT", "/recovery", { token, bytes: new Uint8Array(4097) })).status, 413);

  const json = endless(4096);
  assert.equal((await stream("PUT", "/reminders", token, json.body)).status, 413);
  assert.equal(json.cancelled(), true);
  let pulled = 0;
  const vault = endless(0, Array.from({ length: 100 }, () => 65_536));
  const counted = vault.body.pipeThrough(new TransformStream({ transform: (chunk, controller) => (pulled++, controller.enqueue(chunk)) }));
  assert.equal((await stream("PUT", "/vault", token, counted, { "X-Version": "0" })).status, 413);
  assert.ok(pulled <= 18, `read ${pulled} chunks of 64 KiB for a cap of 1 MB`);
  assert.equal(count("SELECT COUNT(*) AS n FROM vaults"), 0);

  // A chunked body under the cap is stored whole.
  const small = endless(0, [3, 2, 0]);
  assert.equal((await stream("PUT", "/vault", token, small.body, { "X-Version": "0" })).status, 204);
  assert.equal((await get(token)).data, "xxxxx");
});

test("a push is given a time limit, and what the service answers decides whether the device is kept", async (t) => {
  t.mock.method(console, "error", () => {});
  const token = await signIn();
  const other = await signIn({ sub: "google-user-2" });
  const answers = { fine: 201, bad: 400, forbidden: 403, gone: 410, busy: 429, down: 500, silent: 0 };
  const names = Object.keys(answers);
  for (const [i, name] of names.entries()) await remindAt(i < 5 ? token : other, device(name), [60]);
  const failures = () => Object.fromEntries(env.DB.sql.prepare("SELECT endpoint, failures FROM reminders ORDER BY endpoint").all().map((r) => [r.endpoint.split("/").pop(), r.failures]));
  const signals = [];
  const answer = (url, init) => {
    signals.push(init.signal);
    const status = answers[url.split("/").pop()];
    if (!status) throw new DOMException("The operation timed out", "TimeoutError");
    return new Response(null, { status });
  };
  await withPush(answer, async (tick) => {
    assert.equal((await tick("2026-11-24T01:00:00Z")).length, 7);
    assert.ok(signals.every((signal) => signal instanceof AbortSignal));
    assert.deepEqual(failures(), { bad: 1, busy: 1, down: 1, fine: 0, forbidden: 1, silent: 1 });
    for (const day of [25, 26, 27]) await tick(`2026-11-${day}T01:00:00Z`);
    assert.deepEqual(failures(), { bad: 4, busy: 4, down: 4, fine: 0, forbidden: 4, silent: 4 });
    // One that works again starts over; the fifth failure in a row is the last.
    answers.busy = 201;
    await tick("2026-11-28T01:00:00Z");
    assert.deepEqual(failures(), { busy: 0, fine: 0 });
  });
});

test("a run covers the minutes skipped since the last one, up to ten, and a repeated run sends nothing", async () => {
  const token = await signIn();
  await remindAt(token, device("a"), [450]);
  await remindAt(token, device("b"), [452]);
  await remindAt(token, device("c"), [480]);
  await remindAt(token, device("d"), [531, 532]);
  await withPush(ok, async (tick) => {
    assert.deepEqual(await tick("2026-11-24T07:29:00Z"), []);
    assert.deepEqual(await tick("2026-11-24T07:30:00Z"), [device("a")]);
    assert.deepEqual(await tick("2026-11-24T07:30:00Z"), []);
    assert.deepEqual(await tick("2026-11-24T07:30:40Z"), []);
    // 07:31 and 07:32 never ran.
    assert.deepEqual(await tick("2026-11-24T07:33:00Z"), [device("b")]);
    // A run delivered late, for a minute already covered.
    assert.deepEqual(await tick("2026-11-24T07:32:00Z"), []);
    // After a long gap only the last ten minutes are made up for, and a device due twice in them gets one push.
    assert.deepEqual(await tick("2026-11-24T09:00:00Z"), [device("d")]);
    assert.equal(env.DB.sql.prepare("SELECT value FROM meta WHERE key = 'reminded'").get().value, Date.parse("2026-11-24T09:00:00Z") / 60_000);
  });
});

test("a run pushes to no more devices than its cap, which the owner can raise", async () => {
  const token = await signIn();
  await remindAt(token, device(0), [60]);
  const { user_id: userId } = env.DB.sql.prepare("SELECT user_id FROM reminders").get();
  const add = env.DB.sql.prepare("INSERT INTO reminders (endpoint, minute, user_id, updated_at) VALUES (?, 60, ?, ?)");
  for (let n = 1; n < 60; n++) add.run(device(n), userId, Date.now());
  await withPush(ok, async (tick) => {
    // The run a minute before leaves the next one nothing to catch up on, so it has the whole cap.
    await tick("2026-11-24T00:59:00Z");
    const first = await tick("2026-11-24T01:00:00Z");
    assert.equal(first.length, 40);
    // The 20 left out are sent to by the next run, and nobody twice.
    const second = await tick("2026-11-24T01:01:00Z");
    assert.equal(second.length, 20);
    assert.equal(new Set([...first, ...second]).size, 60);
    assert.deepEqual(await tick("2026-11-24T01:02:00Z"), []);
    env.MAX_REMINDED = "55";
    await tick("2026-11-25T00:59:00Z");
    assert.equal((await tick("2026-11-25T01:00:00Z")).length, 55);
    env.MAX_REMINDED = "not a number";
    await tick("2026-11-26T00:59:00Z");
    assert.equal((await tick("2026-11-26T01:00:00Z")).length, 40);
  });
});

test("a run sends the next minute's reminders as it begins, as they stand by then", async () => {
  const token = await signIn();
  const sentAt = [];
  await withPush((url) => (sentAt.push([url, Date.now()]), ok()), async () => {
    await remindAt(token, device("kept"), [697]);
    await remindAt(token, device("dropped"), [697]);
    const next = Date.parse("2026-11-24T11:37:00Z");
    const onWait = () => {
      assert.deepEqual(sentAt, []);
      env.DB.sql.prepare("DELETE FROM reminders WHERE endpoint = ?").run(device("dropped"));
    };
    assert.equal(await runFrom(Date.parse("2026-11-24T11:36:08Z"), { onWait }), next);
    assert.deepEqual(sentAt, [[device("kept"), next]]);
    await runFrom(next + 8000);
    assert.equal(sentAt.length, 1);
  });
});

test("a run that starts late sends what is already due before it waits", async () => {
  const token = await signIn();
  await withPush(ok, async (tick) => {
    await remindAt(token, device("now"), [697]);
    await remindAt(token, device("next"), [698]);
    await tick("2026-11-24T11:36:00Z");
    const sent = [];
    const push = globalThis.fetch;
    globalThis.fetch = async (url, init) => (sent.push(url), push(url, init));
    await runFrom(Date.parse("2026-11-24T11:37:05Z"), {
      scheduledTime: Date.parse("2026-11-24T11:36:00Z"),
      onWait: () => assert.deepEqual(sent, [device("now")]),
    });
    assert.deepEqual(sent, [device("now"), device("next")]);
  });
});

test("a timer that ends early still sends the minute it waited for, once", async () => {
  const token = await signIn();
  const sent = [];
  await withPush((url) => (sent.push(url), ok()), async () => {
    await remindAt(token, device("a"), [697]);
    await runFrom(Date.parse("2026-11-24T11:36:08Z"), { early: 5 });
    assert.deepEqual(sent, [device("a")]);
    await runFrom(Date.parse("2026-11-24T11:37:08Z"));
    assert.equal(sent.length, 1);
  });
});

test("what is sent before and after the wait shares one cap, and what does not fit goes out in the next run", async () => {
  await signIn();
  const sent = [];
  const add = env.DB.sql.prepare("INSERT INTO reminders (endpoint, minute, days, user_id, updated_at) SELECT ?, ?, 127, id, 0 FROM users LIMIT 1");
  await withPush((url) => (sent.push(url), ok()), async () => {
    await runFrom(Date.parse("2026-11-24T11:35:08Z"));
    for (let n = 0; n < 30; n++) add.run(device(`now-${n}`), 697);
    for (let n = 0; n < 10; n++) add.run(device(`next-${n}`), 698);
    await runFrom(Date.parse("2026-11-24T11:37:05Z"));
    assert.equal(sent.length, 35);
    await runFrom(Date.parse("2026-11-24T11:38:05Z"));
    assert.equal(sent.length, 40);
    assert.equal(new Set(sent).size, 40);

    sent.length = 0;
    for (let n = 30; n < 40; n++) add.run(device(`now-${n}`), 697);
    await runFrom(Date.parse("2026-11-25T11:37:05Z"), { onWait: () => assert.fail("no room left, so no wait") });
    assert.equal(sent.length, 40);
    await runFrom(Date.parse("2026-11-25T11:38:05Z"));
    assert.equal(sent.length, 50);
    assert.equal(new Set(sent).size, 50);
  });
});

test("a push endpoint belongs to the account that registered it last", async () => {
  const first = await signIn();
  const second = await signIn({ sub: "google-user-2" });
  await remindAt(first, device("shared"), [60, 120]);
  await remindAt(second, device("shared"), [61]);
  const rows = env.DB.sql.prepare("SELECT minute, user_id FROM reminders").all();
  assert.deepEqual(rows.map((r) => r.minute), [61]);
  assert.equal(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", rows[0].user_id), 1);
  await withPush(ok, async (tick) => {
    assert.deepEqual(await tick("2026-11-24T01:00:00Z"), []);
    assert.deepEqual(await tick("2026-11-24T01:01:00Z"), [device("shared")]);
  });
  // Turning reminders off in one account turns them off for the browser.
  await remindAt(first, device("shared"), []);
  assert.equal(count("SELECT COUNT(*) AS n FROM reminders"), 0);
});

test("reminders with a time zone follow its clock and weekdays through daylight saving", async () => {
  const token = await signIn();
  const MONDAY = 1 << 1;
  for (const zone of ["Mars/Phobos", "", 5, "x".repeat(65)]) assert.equal((await remindAt(token, device("ny"), [480], zone)).status, 400);
  assert.equal((await remindAt(token, device("ny"), [[480, MONDAY]], "America/New_York")).status, 204);
  assert.equal((await remindAt(token, device("tokyo"), [[120, MONDAY]], "Asia/Tokyo")).status, 204);
  assert.equal((await remindAt(token, device("utc"), [[480, MONDAY]])).status, 204);
  assert.deepEqual(env.DB.sql.prepare("SELECT zone FROM reminders ORDER BY endpoint").all().map((r) => r.zone), ["America/New_York", "Asia/Tokyo", null]);
  await withPush(ok, async (tick) => {
    // 02:00 on Monday in Tokyo is still Sunday in UTC.
    assert.deepEqual(await tick("2027-01-10T17:00:00Z"), [device("tokyo")]);
    assert.deepEqual(await tick("2027-01-11T08:00:00Z"), [device("utc")]);
    assert.deepEqual(await tick("2027-01-11T13:00:00Z"), [device("ny")]);
    assert.deepEqual(await tick("2027-01-12T13:00:00Z"), []);
    // In summer New York is an hour closer to UTC; the reminder stays at 08:00 there.
    env.DB.sql.prepare("UPDATE reminders SET updated_at = ?").run(Date.parse("2027-07-12T00:00:00Z"));
    assert.deepEqual(await tick("2027-07-12T12:00:00Z"), [device("ny")]);
    assert.deepEqual(await tick("2027-07-12T13:00:00Z"), []);
  });
});

test("the hourly sweep forgets devices that have not registered in 60 days", async () => {
  const token = await signIn();
  await remindAt(token, device("old"), [60]);
  env.DB.sql.prepare("UPDATE reminders SET updated_at = ?").run(Date.now() - 61 * DAY);
  await remindAt(token, device("new"), [60]);
  await cron(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  assert.deepEqual(env.DB.sql.prepare("SELECT endpoint FROM reminders").all().map((r) => r.endpoint), [device("new")]);
});

test("a limit stops counting once it is reached", async () => {
  const from = { headers: { "CF-Connecting-IP": "1.1.1.1" } };
  for (let n = 0; n < 40; n++) await call("POST", "/passkey/challenge", from);
  assert.equal(env.DB.sql.prepare("SELECT count FROM rate_limits").get().count, 30);
});

test("sign-in is limited per address and writes per account", async () => {
  const from = (ip) => ({ headers: { "CF-Connecting-IP": ip }, body: { credential: "not.a.token" } });
  for (let n = 0; n < 30; n++) assert.equal((await call("POST", "/session", from("1.1.1.1"))).status, 401);
  assert.equal((await call("POST", "/session", from("1.1.1.1"))).status, 429);
  assert.equal((await call("POST", "/session", from("2.2.2.2"))).status, 401);

  const token = await signIn();
  const other = await signIn({ sub: "google-user-2" });
  for (let n = 0; n < 10; n++) assert.equal((await call("PUT", "/recovery", { token, bytes: enc("wrapped") })).status, 204);
  assert.equal((await call("PUT", "/recovery", { token, bytes: enc("wrapped") })).status, 429);
  assert.equal((await call("PUT", "/recovery", { token: other, bytes: enc("wrapped") })).status, 204);
  let version = (await put(token, 0, "v")).version;
  for (let n = 1; n < 60; n++) version = (await put(token, version, "v")).version;
  assert.equal((await put(token, version, "v")).status, 429);
  for (const [method, path] of [["PUT", "/reminders"], ["POST", "/link/feed"], ["PUT", "/link/share"]]) {
    const statuses = [];
    for (let n = 0; n < 61; n++) statuses.push((await call(method, path, { token, bytes: enc("x") })).status);
    assert.equal(statuses.indexOf(429), 60, path);
  }
  assert.equal((await call("GET", "/vault", { token })).status, 200);
});

test("a session ends a year after it began, however often it was renewed", async () => {
  const token = await signIn();
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now() - 364 * DAY);
  assert.equal((await call("GET", "/vault", { token })).status, 404);
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now() - 366 * DAY);
  assert.equal((await call("GET", "/vault", { token })).status, 401);
  await signIn();
  assert.equal(count("SELECT COUNT(*) AS n FROM sessions"), 1);
  // A session with no start on record is not taken for an old one.
  const unknown = await signIn();
  env.DB.sql.exec("UPDATE sessions SET created_at = 0");
  assert.equal((await call("GET", "/vault", { token: unknown })).status, 404);
  await signIn();
  assert.equal(count("SELECT COUNT(*) AS n FROM sessions"), 3);
});

test("deleting the account and replacing the recovery key need a fresh sign-in", async () => {
  const token = await signIn();
  env.DB.sql.prepare("UPDATE sessions SET created_at = ?").run(Date.now() - 11 * 60_000);
  assert.equal((await call("PUT", "/recovery", { token, bytes: enc("wrapped") })).status, 403);
  assert.equal((await call("DELETE", "/account", { token })).status, 403);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM recovery"), 0);
});

test("a new passkey account costs proof of work, checked before the cap on new accounts", async () => {
  delete env.PASSKEY_WORK_BITS;
  const passkey = await newPasskey();
  const attempt = async (work) => {
    const { challenge: value, workBits } = (await call("POST", "/passkey/challenge")).body;
    assert.equal(workBits, 18);
    return call("POST", "/passkey/register", { body: { credentialId: passkey.id, publicKey: passkey.publicKey, clientDataJSON: clientJson("webauthn.create", value), work: work?.(value) } });
  };
  assert.equal((await attempt()).status, 400);
  assert.equal((await attempt(() => 7)).status, 400);
  assert.equal((await attempt((value) => solve(`${value}x`, 18))).status, 400);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'all %'"), 0);
  const made = await attempt((value) => solve(value, 18));
  assert.equal(made.status, 200);
  // Adding a passkey to an account one is signed in to costs nothing.
  const value = await challenge();
  const added = await call("POST", "/passkey/register", {
    token: made.body.token,
    body: { credentialId: "credential-second-0000", publicKey: passkey.publicKey, clientDataJSON: clientJson("webauthn.create", value) },
  });
  assert.equal(added.status, 200);
});

test("the hourly sweep removes passkey-only accounts that never saved anything in a week", async () => {
  const idle = await register(await newPasskey("credential-idle-000000"));
  const used = await register(await newPasskey("credential-used-000000"));
  const fresh = await register(await newPasskey("credential-new-0000000"));
  await put(used.body.token, 0, "mine");
  const google = await signIn();
  env.DB.sql.prepare("UPDATE users SET created_at = ? WHERE id != ?").run(Date.now() - 8 * DAY, fresh.body.userId);
  await cron(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  assert.deepEqual(env.DB.sql.prepare("SELECT credential_id FROM passkeys ORDER BY credential_id").all().map((r) => r.credential_id), ["credential-new-0000000", "credential-used-000000"]);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 3);
  assert.equal((await get(idle.body.token)).status, 401);
  assert.equal((await get(used.body.token)).status, 200);
  assert.equal((await get(fresh.body.token)).status, 404);
  assert.equal((await get(google)).status, 404);
});

test("a Google sign-in token opens one session, and is forgotten once it has expired", async () => {
  const credential = await idToken();
  assert.equal((await call("POST", "/session", { body: { credential } })).status, 200);
  assert.equal((await call("POST", "/session", { body: { credential } })).status, 401);
  // The same token with its signature spelled another way is still the same token.
  const [head, claims, signature] = credential.split(".");
  assert.equal((await call("POST", "/session", { body: { credential: `${head}.${claims}.${signature}=` } })).status, 401);
  const plain = await idToken({ jti: undefined });
  assert.equal((await call("POST", "/session", { body: { credential: plain } })).status, 200);
  assert.equal((await call("POST", "/session", { body: { credential: plain } })).status, 401);
  assert.equal(count("SELECT COUNT(*) AS n FROM sessions"), 2);

  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  await cron(hour);
  assert.equal(count("SELECT COUNT(*) AS n FROM used_tokens"), 2);
  await cron(hour + 3 * 3_600_000);
  assert.equal(count("SELECT COUNT(*) AS n FROM used_tokens"), 0);
});

test("of two requests registering one passkey at once, the second is told it is taken", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const passkey = await newPasskey();
  assert.equal((await register(passkey)).status, 200);
  // The second request checked before the first one stored the passkey.
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql) => (sql.startsWith("SELECT 1 FROM passkeys") ? prepare("SELECT 1 WHERE ? IS NULL") : prepare(sql));
  const second = await register(passkey);
  assert.deepEqual([second.status, errors.mock.callCount()], [409, 0]);
  assert.equal(count("SELECT COUNT(*) AS n FROM users"), 1);
});

test("a passkey ceremony run in another site's frame is refused", async () => {
  const passkey = await newPasskey();
  const value = await challenge();
  const body = { credentialId: passkey.id, publicKey: passkey.publicKey, clientDataJSON: clientJson("webauthn.create", value, ORIGIN, { crossOrigin: true }), work: solve(value) };
  assert.equal((await call("POST", "/passkey/register", { body })).status, 401);
  assert.equal((await call("POST", "/passkey/register", { body: { ...body, clientDataJSON: clientJson("webauthn.create", value, ORIGIN, { crossOrigin: false }) } })).status, 200);
});

test("production answers only the app's own origin; localhost is for the dev environment", () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const [production, dev] = toml.split("[env.dev.vars]");
  assert.match(production, /^ALLOWED_ORIGINS = "https:\/\/joaquinangelino\.github\.io"$/m);
  assert.doesNotMatch(production.replace(/^#.*$/gm, ""), /localhost/);
  assert.match(dev, /^ALLOWED_ORIGINS = ".*http:\/\/localhost:8765.*"$/m);
});

test("a write keeps the envelope it replaced, readable only by its account and gone with it", async () => {
  const token = await signIn();
  const other = await signIn({ sub: "google-user-2" });
  assert.deepEqual((await call("GET", "/vault/history", { token })).body, []);
  const v1 = (await put(token, 0, "one")).version;
  assert.deepEqual((await call("GET", "/vault/history", { token })).body, []);
  const v2 = (await put(token, v1, "two!")).version;
  const v3 = (await put(token, v2, "three")).version;
  // A refused write replaces nothing.
  assert.equal((await put(token, v1, "stale")).status, 409);
  const list = (await call("GET", "/vault/history", { token })).body;
  assert.deepEqual(list.map((x) => [x.version, x.size]).sort(), [[v1, 3], [v2, 4]].sort());
  assert.ok(list.every((x) => Math.abs(x.savedAt - Date.now()) < 60_000));
  const old = await call("GET", `/vault/history/${v1}`, { token });
  assert.deepEqual([old.status, old.version, old.data], [200, v1, "one"]);
  assert.equal((await call("GET", `/vault/history/${v3}`, { token })).status, 404);
  assert.equal((await call("GET", "/vault/history")).status, 401);
  assert.equal((await call("GET", `/vault/history/${v1}`)).status, 401);
  assert.deepEqual((await call("GET", "/vault/history", { token: other })).body, []);
  assert.equal((await call("GET", `/vault/history/${v1}`, { token: other })).status, 404);
  assert.equal((await call("DELETE", "/account", { token })).status, 204);
  assert.equal(count("SELECT COUNT(*) AS n FROM vault_history"), 0);
});

test("history keeps the newest three envelopes and the last of each earlier day, ten at most", async () => {
  const token = await signIn();
  const start = Date.parse("2026-11-01T10:00:00Z");
  const written = env.DB.sql.prepare("UPDATE vaults SET updated_at = ?");
  let version = (await put(token, 0, "0")).version;
  const versions = [];
  // Five writes a day, an hour apart, for eleven days.
  for (let n = 0; n < 55; n++) {
    written.run(start + Math.floor(n / 5) * DAY + (n % 5) * 3_600_000);
    versions.push(version);
    version = (await put(token, version, String(n + 1))).version;
  }
  const kept = (await call("GET", "/vault/history", { token })).body.map((x) => x.version);
  const lastOfDay = (day) => versions[day * 5 + 4];
  assert.deepEqual(kept, [versions[54], versions[53], versions[52], ...[9, 8, 7, 6, 5, 4, 3].map(lastOfDay)]);
  assert.equal((await call("GET", `/vault/history/${lastOfDay(3)}`, { token })).data, "19");
});

test("a challenge asked with a session too old to add a passkey is refused before any passkey is made", async () => {
  const token = await signIn();
  assert.equal((await call("POST", "/passkey/challenge", { token })).status, 200);
  env.DB.sql.exec("UPDATE sessions SET created_at = created_at - 3600000");
  assert.equal((await call("POST", "/passkey/challenge", { token })).status, 403);
  assert.equal((await call("POST", "/passkey/challenge")).status, 200);
});

test("a new passphrase drops what the old one opened, only from a fresh session and only when it is saved", async () => {
  const token = await signIn();
  const other = await signIn();
  let version = "0";
  for (const n of [1, 2]) version = (await call("PUT", "/vault", { token, bytes: new Uint8Array([n]), headers: { "X-Version": version } })).headers.get("X-Version");
  assert.equal((await call("PUT", "/recovery", { token, bytes: new Uint8Array(40) })).status, 204);
  const kept = () => ["vault_history", "recovery", "sessions"].map((table) => count(`SELECT COUNT(*) AS n FROM ${table}`));
  const rekey = (v) => call("POST", "/vault/rekey", { token, bytes: new Uint8Array([9]), headers: { "X-Version": v } });
  assert.equal((await rekey("stale")).status, 409);
  assert.deepEqual(kept(), [1, 1, 2]);
  env.DB.sql.exec("UPDATE sessions SET created_at = created_at - 3600000");
  assert.equal((await rekey(version)).status, 403);
  assert.deepEqual(kept(), [1, 1, 2]);
  env.DB.sql.exec("UPDATE sessions SET created_at = created_at + 3600000");
  const done = await rekey(version);
  assert.equal(done.status, 204);
  assert.deepEqual(kept(), [0, 0, 1]);
  assert.equal((await call("GET", "/vault", { token: other })).status, 401);
  assert.equal((await call("GET", "/vault", { token })).headers.get("X-Version"), done.headers.get("X-Version"));
});
