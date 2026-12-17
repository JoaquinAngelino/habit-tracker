const DAY = 86_400_000;
const SESSION_TTL = 180 * DAY;
// Sliding expiry: a session is pushed back at most once every 10 days, to keep writes rare.
const SESSION_RENEW_AFTER = 10 * DAY;
// However often it is renewed, a session ends this long after it began.
const MAX_SESSION_AGE = 365 * DAY;
const MAX_ENVELOPE = 1_000_000;
const GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const CLOCK_SKEW = 60_000;
// An unknown key id refetches Google's keys at most this often, so forged tokens cannot hammer Google.
const CERTS_REFETCH_AFTER = 60_000;
const MAX_SESSIONS_PER_USER = 20;
const MAX_LINK = 300_000;
const MAX_RECOVERY = 4096;
const MAX_JSON = 16_384;
const CHALLENGE_TTL = 5 * 60_000;
// A stolen session must not be able to mint a way in that outlives it.
const FRESH_SIGN_IN = 10 * 60_000;
const MAX_REMINDERS = 48;
const MINUTES_PER_DAY = 1440;
const EVERY_DAY = 127;
const MAX_REMINDER_DEVICES = 5;
// Pushes in one run unless MAX_REMINDED says otherwise: with the run's few queries, under the 50 requests a
// worker on the Free plan may make.
const DEFAULT_MAX_REMINDED = 40;
const REMIND_BATCH = 40;
// The D1 requests of one `remind` that has minutes to cover, which a second one in the same run has to leave room for.
const REMIND_QUERIES = 5;
const PUSH_TIMEOUT = 10_000;
// A run makes up for the minutes missed since the last one, this far back at most.
const REMIND_BACK = 10;
// A device a capped run left out is sent to by a later one, unless the reminder would be this late.
const LATE_FOR = 30 * 60_000;
// Pushes in a row that may fail before a device is forgotten, and how long one stays without registering again.
const MAX_PUSH_FAILURES = 5;
const REMINDER_TTL = 60 * DAY;
// A passkey-only account that never saved data is removed after this long.
const EMPTY_ACCOUNT_TTL = 7 * DAY;
// Leading zero bits asked of SHA-256(challenge + work) to make an account with a passkey.
const WORK_BITS = 18;
const VAULT_HISTORY = 10;
const VAULT_HISTORY_RECENT = 3;
// Most calls allowed per address in each window, on the routes anyone can call.
const RATE_LIMITS = {
  "POST /session": [30, 60_000],
  "POST /passkey/challenge": [30, 60_000],
  "POST /passkey/session": [30, 60_000],
  "POST /passkey/register": [5, 3_600_000],
  // New passkey accounts, from all addresses together.
  "all POST /passkey/register": [50, 3_600_000],
};
// Most writes allowed per account in each window.
const WRITE_LIMITS = {
  "PUT /vault": [60, 60_000],
  "PUT /recovery": [10, 3_600_000],
  "POST /vault/rekey": [10, 3_600_000],
  "PUT /reminders": [60, 60_000],
};
const P256 = { name: "ECDSA", namedCurve: "P-256" };
const ES256 = { name: "ECDSA", hash: "SHA-256" };
// The worker posts to addresses clients hand it, so only the browsers' push services are accepted.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
const LINK_TYPES = { feed: "text/calendar; charset=utf-8", share: "application/octet-stream" };
for (const kind of Object.keys(LINK_TYPES)) WRITE_LIMITS[`POST /link/${kind}`] = WRITE_LIMITS[`PUT /link/${kind}`] = [60, 60_000];
const LIMITS = { ...RATE_LIMITS, ...WRITE_LIMITS };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (body, status = 200) => Response.json(body, { status });

const encoder = new TextEncoder();
const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sha256(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let certs = { keys: [], until: 0, fetchedAt: 0 };

async function googleKey(kid) {
  const find = () => certs.keys.find((k) => k.kid === kid);
  const now = Date.now();
  if (now < certs.until && (find() || now - certs.fetchedAt < CERTS_REFETCH_AFTER)) return find();
  const res = await fetch(GOOGLE_CERTS);
  if (!res.ok) throw new HttpError(502, "Could not reach Google");
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("Cache-Control") ?? "")?.[1] ?? 3600);
  certs = { keys: (await res.json()).keys ?? [], until: now + maxAge * 1000, fetchedAt: now };
  return find();
}

// Checks a Google ID token (the `credential` from Sign in with Google) and returns the account's stable ID,
// with what tells this token from any other and when it stops being valid.
async function verifyGoogle(credential, clientId) {
  const invalid = new HttpError(401, "Invalid sign-in");
  const parts = typeof credential === "string" ? credential.split(".") : [];
  if (parts.length !== 3) throw invalid;
  let header;
  let payload;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    throw invalid;
  }
  if (header.alg !== "RS256") throw invalid;
  const jwk = await googleKey(header.kid);
  if (!jwk) throw invalid;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) throw invalid;
  if (!GOOGLE_ISSUERS.includes(payload.iss) || payload.aud !== clientId || !payload.sub) throw invalid;
  if (!(payload.exp * 1000 + CLOCK_SKEW > Date.now())) throw invalid;
  // The signed part, not the whole token: a signature can be spelled in more than one way.
  return { sub: String(payload.sub), id: await sha256(`${parts[0]}.${parts[1]}`), until: payload.exp * 1000 + CLOCK_SKEW };
}

// Stops at `max` bytes, so a body sent in chunks with no length is never held whole.
async function readBytes(request, max) {
  const tooLarge = () => new HttpError(413, "Data is too large");
  if (Number(request.headers.get("Content-Length")) > max) throw tooLarge();
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

async function readJson(request) {
  const bytes = await readBytes(request, MAX_JSON);
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    value = null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "Expected a JSON body");
  return value;
}

async function signIn(request, env) {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(503, "Sign-in is not configured");
  const { credential } = await readJson(request);
  const { sub, id, until } = await verifyGoogle(credential, env.GOOGLE_CLIENT_ID);
  const now = Date.now();
  // A token opens one session: a copy of it, taken from a log or a proxy, opens none.
  const first = await env.DB.prepare("INSERT INTO used_tokens (id, expires_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").bind(id, until).run();
  if (first.meta.changes !== 1) throw new HttpError(401, "Invalid sign-in");
  await env.DB.prepare("INSERT INTO users (id, google_sub, created_at) VALUES (?, ?, ?) ON CONFLICT (google_sub) DO NOTHING")
    .bind(crypto.randomUUID(), sub, now)
    .run();
  const user = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(sub).first();
  return json({ ...(await startSession(env, user.id)), userId: user.id, googleSub: sub });
}

// Anyone can get a whole IPv6 /64, so it counts as one address.
function addressKey(ip) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

// `key` must end with `name`: the hourly sweep finds expired rows by that suffix.
// At the cap the count stays put and no row comes back, so a refused call writes nothing.
async function limitRate(env, name, key = name) {
  const [max, every] = LIMITS[name];
  const counted = await env.DB.prepare(
    "INSERT INTO rate_limits (key, slot, count) VALUES (?1, ?2, 1) ON CONFLICT (key, slot) DO UPDATE SET count = count + 1 WHERE count < ?3 RETURNING count",
  ).bind(key, Math.floor(Date.now() / every), max).first();
  if (!counted) throw new HttpError(429, "Too many requests");
}

// Every table, but users, that holds rows of an account.
const ACCOUNT_TABLES = ["vaults", "vault_history", "passkeys", "links", "recovery", "reminders", "sessions"];
const EMPTY_ACCOUNTS = "SELECT id FROM users WHERE google_sub LIKE 'passkey:%' AND created_at < ? AND id NOT IN (SELECT user_id FROM vaults)";

async function sweep(env, now) {
  const emptySince = now - EMPTY_ACCOUNT_TTL;
  await env.DB.batch([
    ...Object.entries(LIMITS).map(([name, [, every]]) =>
      env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE '%' || ? AND slot < ?").bind(name, Math.floor(now / every))),
    env.DB.prepare("DELETE FROM used_tokens WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM reminders WHERE updated_at < ?").bind(now - REMINDER_TTL),
    ...ACCOUNT_TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE user_id IN (${EMPTY_ACCOUNTS})`).bind(emptySince)),
    env.DB.prepare(`DELETE FROM users WHERE id IN (${EMPTY_ACCOUNTS})`).bind(emptySince),
  ]);
}

const endOtherSessions = (env, userId, hash = "") => env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(userId, hash);
const googleSub = (sub) => (sub.startsWith("passkey:") ? null : sub);

async function startSession(env, userId, passkeyId = null) {
  const now = Date.now();
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = now + SESSION_TTL;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ? OR (created_at > 0 AND created_at < ?)").bind(now, now - MAX_SESSION_AGE),
    env.DB.prepare(
      "DELETE FROM sessions WHERE user_id = ?1 AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id = ?1 ORDER BY expires_at DESC LIMIT ?2)",
    ).bind(userId, MAX_SESSIONS_PER_USER - 1),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, passkey_id) VALUES (?, ?, ?, ?, ?)").bind(await sha256(token), userId, expiresAt, now, passkeyId),
  ]);
  return { token, expiresAt };
}

const origins = (env) => (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim());
const invalidPasskey = () => new HttpError(401, "Invalid passkey");

function requireFresh(session) {
  if (!(session.createdAt > Date.now() - FRESH_SIGN_IN)) throw new HttpError(403, "Sign in again to do that");
}

const workBits = (env) => Number(env.PASSKEY_WORK_BITS) || WORK_BITS;

function zeroBits(bytes) {
  let bits = 0;
  for (const byte of bytes) {
    if (byte) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

async function hasWork(challenge, work, bits) {
  if (typeof work !== "string" || work.length > 32) return false;
  return zeroBits(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(challenge + work)))) >= bits;
}

// Asked with a session, it is for adding a passkey: a session too old for that is told now, before the
// browser makes a passkey the server would then refuse and the person would be left holding.
async function passkeyChallenge(request, env) {
  if (request.headers.get("Authorization")) requireFresh(await authenticate(request, env));
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM challenges WHERE expires_at < ?").bind(now),
    env.DB.prepare("INSERT INTO challenges (value, expires_at) VALUES (?, ?)").bind(challenge, now + CHALLENGE_TTL),
  ]);
  return json({ challenge, workBits: workBits(env) });
}

// The browser's own record of what it was asked: which ceremony, our challenge, and the page's origin.
// A challenge is spent on its first use.
async function clientData(encoded, type, env) {
  let data;
  try {
    data = b64urlJson(encoded);
  } catch {
    throw invalidPasskey();
  }
  // crossOrigin: the ceremony ran in a frame of another site.
  if (data?.type !== type || !origins(env).includes(data.origin) || data.crossOrigin === true) throw invalidPasskey();
  const spent = await env.DB.prepare("DELETE FROM challenges WHERE value = ? AND expires_at > ?").bind(String(data.challenge), Date.now()).run();
  if (spent.meta.changes !== 1) throw invalidPasskey();
  return data;
}

// No attestation is asked for, so the key is taken as the browser reports it: whoever registers a passkey
// defines the account it opens. Sent with a session that began in the last few minutes, it is added to that
// account instead, and every other session of the account ends. A new account costs the caller some work,
// so filling the cap on new accounts, which would shut everyone else out, is not free.
async function passkeyRegister(request, env) {
  const { credentialId, publicKey, clientDataJSON, work } = await readJson(request);
  const { challenge } = await clientData(clientDataJSON, "webauthn.create", env);
  if (!request.headers.get("Authorization") && !(await hasWork(String(challenge), work, workBits(env)))) throw new HttpError(400, "Expected proof of work");
  if (!/^[\w-]{16,1024}$/.test(credentialId ?? "")) throw new HttpError(400, "Expected a credential");
  let key;
  try {
    key = b64urlBytes(publicKey);
    await crypto.subtle.importKey("spki", key, P256, false, ["verify"]);
  } catch {
    throw new HttpError(400, "Expected a P-256 public key");
  }
  const taken = () => new HttpError(409, "That passkey is already registered");
  if (await env.DB.prepare("SELECT 1 FROM passkeys WHERE credential_id = ?").bind(credentialId).first()) throw taken();
  const now = Date.now();
  const session = request.headers.get("Authorization") ? await authenticate(request, env) : null;
  if (session) requireFresh(session);
  const userId = session?.userId ?? crypto.randomUUID();
  // Counted only once the request has passed every check, so refused ones cannot use up the cap.
  if (!session) await limitRate(env, "all POST /passkey/register");
  try {
    await env.DB.batch([
      ...(session ? [] : [env.DB.prepare("INSERT INTO users (id, google_sub, created_at) VALUES (?, ?, ?)").bind(userId, `passkey:${userId}`, now)]),
      env.DB.prepare("INSERT INTO passkeys (credential_id, user_id, public_key, created_at) VALUES (?, ?, ?, ?)").bind(credentialId, userId, key.buffer, now),
      endOtherSessions(env, userId, session?.hash),
    ]);
  } catch (err) {
    // Another request registered the same passkey between the check above and here.
    if (/UNIQUE constraint failed: passkeys/.test(err?.message)) throw taken();
    throw err;
  }
  if (session) return json({ userId });
  return json({ ...(await startSession(env, userId, credentialId)), userId, googleSub: null });
}

// WebAuthn signs in DER; Web Crypto checks r and s as two 32-byte numbers.
function rawSignature(der) {
  const out = new Uint8Array(64);
  let at = 2;
  if (der[0] !== 0x30) throw new Error("Not a signature");
  for (const offset of [0, 32]) {
    if (der[at] !== 0x02) throw new Error("Not a signature");
    let number = der.slice(at + 2, at + 2 + der[at + 1]);
    at += 2 + der[at + 1];
    while (number.length > 32 && number[0] === 0) number = number.slice(1);
    if (number.length > 32) throw new Error("Not a signature");
    out.set(number, offset + 32 - number.length);
  }
  return out;
}

async function passkeySignIn(request, env) {
  const { credentialId, authenticatorData, clientDataJSON, signature } = await readJson(request);
  const data = await clientData(clientDataJSON, "webauthn.get", env);
  const passkey = await env.DB.prepare(
    "SELECT user_id, public_key, sign_count, google_sub FROM passkeys JOIN users ON users.id = passkeys.user_id WHERE credential_id = ?",
  ).bind(String(credentialId)).first();
  if (!passkey) throw invalidPasskey();
  let valid = false;
  let count = 0;
  try {
    const auth = b64urlBytes(authenticatorData);
    const site = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(new URL(data.origin).hostname)));
    // The first 32 bytes name the site the passkey belongs to; in the next, bits 0 and 2 say a person was
    // present and was verified. Then comes a use counter, which stays 0 on passkeys that sync between devices.
    if (auth.length < 37 || (auth[32] & 5) !== 5 || !site.every((b, i) => b === auth[i])) throw invalidPasskey();
    count = new DataView(auth.buffer, auth.byteOffset).getUint32(33);
    // A counter that does not move forward means a copy of the passkey is in use.
    if ((count || passkey.sign_count) && count <= passkey.sign_count) throw invalidPasskey();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", b64urlBytes(clientDataJSON)));
    const signed = new Uint8Array(auth.length + hash.length);
    signed.set(auth);
    signed.set(hash, auth.length);
    const key = await crypto.subtle.importKey("spki", toBytes(passkey.public_key), P256, false, ["verify"]);
    valid = await crypto.subtle.verify(ES256, key, rawSignature(b64urlBytes(signature)), signed);
  } catch {
    valid = false;
  }
  if (!valid) throw invalidPasskey();
  if (count) await env.DB.prepare("UPDATE passkeys SET sign_count = ? WHERE credential_id = ?").bind(count, String(credentialId)).run();
  return json({ ...(await startSession(env, passkey.user_id, String(credentialId))), userId: passkey.user_id, googleSub: googleSub(passkey.google_sub) });
}

async function authenticate(request, env) {
  const token = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) throw new HttpError(401, "Not signed in");
  const hash = await sha256(token);
  const now = Date.now();
  const session = await env.DB.prepare("SELECT user_id, expires_at, created_at, passkey_id FROM sessions WHERE token_hash = ?").bind(hash).first();
  // A session with no start on record is never taken for one past its lifetime; the migration gives old rows one.
  const tooOld = session?.created_at > 0 && session.created_at <= now - MAX_SESSION_AGE;
  if (!session || session.expires_at <= now || tooOld) throw new HttpError(401, "Not signed in");
  if (session.expires_at < now + SESSION_TTL - SESSION_RENEW_AFTER) {
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").bind(now + SESSION_TTL, hash).run();
  }
  return { userId: session.user_id, hash, createdAt: session.created_at, passkeyId: session.passkey_id };
}

const newVersion = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

// D1 returns a BLOB as an array of numbers; a TEXT value can only be an envelope stored as JSON.
const toBytes = (value) => (typeof value === "string" ? encoder.encode(value) : new Uint8Array(value));

const blob = (envelope, version, status = 200) =>
  new Response(toBytes(envelope), { status, headers: { "Content-Type": "application/octet-stream", "X-Version": version } });

// Versions come in headers; the query string is the form clients used before.
const versionFrom = (request, url, header, param) => request.headers.get(header) ?? url.searchParams.get(param) ?? "";

// A client that already has version `have` gets only the version back while it is still current.
async function readVault(request, url, env, userId) {
  const have = versionFrom(request, url, "X-Have", "have");
  const vault = await env.DB.prepare("SELECT version, CASE WHEN version = ? THEN NULL ELSE envelope END AS envelope FROM vaults WHERE user_id = ?")
    .bind(have, userId)
    .first();
  if (!vault) return json({ error: "No data yet" }, 404);
  if (vault.envelope == null) return new Response(null, { status: 204, headers: { "X-Version": vault.version } });
  return blob(vault.envelope, vault.version);
}

// Keeps the newest few replaced envelopes and, of the older ones, the last of each UTC day.
const HISTORY_PRUNE = `DELETE FROM vault_history WHERE user_id = ?1 AND version NOT IN (
  SELECT version FROM (
    SELECT version, saved_at,
      ROW_NUMBER() OVER (ORDER BY saved_at DESC) AS nth,
      ROW_NUMBER() OVER (PARTITION BY saved_at / ${DAY} ORDER BY saved_at DESC) AS nth_of_day
    FROM vault_history WHERE user_id = ?1)
  WHERE nth <= ?2 OR nth_of_day = 1 ORDER BY saved_at DESC LIMIT ?3)`;

async function listHistory(env, userId) {
  const { results } = await env.DB.prepare("SELECT version, saved_at AS savedAt, length(envelope) AS size FROM vault_history WHERE user_id = ? ORDER BY saved_at DESC")
    .bind(userId)
    .all();
  return json(results);
}

async function readHistory(env, userId, version) {
  const old = await env.DB.prepare("SELECT version, envelope FROM vault_history WHERE user_id = ? AND version = ?").bind(userId, version).first();
  if (!old) throw new HttpError(404, "Not found");
  return blob(old.envelope, old.version);
}

// `version` is the one the client last read ("0" for none); a write over any other version is refused.
// The envelope a write replaces goes to the history.
async function writeVault(request, url, env, userId) {
  const version = versionFrom(request, url, "X-Version", "version");
  if (!/^[\w-]{1,64}$/.test(version)) throw new HttpError(400, "Expected a version");
  const envelope = await readBody(request, MAX_ENVELOPE);
  const now = Date.now();
  const next = newVersion();
  const result = version === "0"
    ? await env.DB.prepare("INSERT INTO vaults (user_id, version, envelope, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING")
      .bind(userId, next, envelope, now)
      .run()
    : (await env.DB.batch([
      env.DB.prepare("INSERT INTO vault_history (user_id, version, envelope, saved_at) SELECT user_id, version, envelope, updated_at FROM vaults WHERE user_id = ? AND version = ?")
        .bind(userId, version),
      env.DB.prepare("UPDATE vaults SET version = ?, envelope = ?, updated_at = ? WHERE user_id = ? AND version = ?").bind(next, envelope, now, userId, version),
      env.DB.prepare(HISTORY_PRUNE).bind(userId, VAULT_HISTORY_RECENT, VAULT_HISTORY),
    ]))[1];
  if (result.meta.changes === 1) return new Response(null, { status: 204, headers: { "X-Version": next } });
  // The newer data comes back with the refusal, so the client can merge without another request.
  const current = await env.DB.prepare("SELECT version, envelope FROM vaults WHERE user_id = ?").bind(userId).first();
  return current ? blob(current.envelope, current.version, 409) : json({ error: "The data changed since it was read" }, 409);
}

// The vault sealed again under another passphrase. Whatever the old one opens goes with it: earlier copies and
// the recovery key; other sessions end too. Nothing is dropped when the write itself is refused.
async function rekeyVault(request, url, env, session) {
  requireFresh(session);
  const { userId, hash } = session;
  const version = versionFrom(request, url, "X-Version", "version");
  const envelope = await readBody(request, MAX_ENVELOPE);
  const next = newVersion();
  const written = "EXISTS (SELECT 1 FROM vaults WHERE user_id = ?1 AND version = ?2)";
  const [result] = await env.DB.batch([
    env.DB.prepare("UPDATE vaults SET version = ?, envelope = ?, updated_at = ? WHERE user_id = ? AND version = ?").bind(next, envelope, Date.now(), userId, version),
    env.DB.prepare(`DELETE FROM vault_history WHERE user_id = ?1 AND ${written}`).bind(userId, next),
    env.DB.prepare(`DELETE FROM recovery WHERE user_id = ?1 AND ${written}`).bind(userId, next),
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1 AND token_hash != ?3 AND ${written}`).bind(userId, next, hash),
  ]);
  if (result.meta.changes !== 1) throw new HttpError(409, "The data changed since it was read");
  return new Response(null, { status: 204, headers: { "X-Version": next } });
}

const countPasskeys = async (env, userId) => (await env.DB.prepare("SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?").bind(userId).first()).count;
const hasGoogle = async (env, userId) => googleSub((await env.DB.prepare("SELECT google_sub FROM users WHERE id = ?").bind(userId).first()).google_sub) !== null;

async function passkeyCount(env, userId) {
  return json({ count: await countPasskeys(env, userId), google: await hasGoogle(env, userId) });
}

// A passkey-only account keeps the passkey this session was opened with, its only way in.
async function removePasskeys(env, session) {
  requireFresh(session);
  const { userId, hash, passkeyId } = session;
  const google = await hasGoogle(env, userId);
  if (!google && !passkeyId) throw new HttpError(409, "Sign in with a passkey to remove the others");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM passkeys WHERE user_id = ? AND credential_id != ?").bind(userId, google ? "" : passkeyId),
    endOtherSessions(env, userId, hash),
  ]);
  return json({ count: await countPasskeys(env, userId) });
}

async function readBody(request, max) {
  const bytes = await readBytes(request, max);
  if (!bytes.byteLength) throw new HttpError(400, "Expected a body");
  return bytes.buffer;
}

// Publishing again keeps the address, so a calendar or a friend's link keeps working. Only `create` may
// publish what is not there: a device bringing a link up to date must not bring back one that was taken down.
async function writeLink(request, env, userId, kind, create) {
  const bytes = await readBody(request, MAX_LINK);
  const now = Date.now();
  const link = create
    ? await env.DB.prepare(
      "INSERT INTO links (token, user_id, kind, body, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, kind) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at RETURNING token",
    ).bind(b64url(crypto.getRandomValues(new Uint8Array(24))), userId, kind, bytes, now).first()
    : await env.DB.prepare("UPDATE links SET body = ?, updated_at = ? WHERE user_id = ? AND kind = ? RETURNING token").bind(bytes, now, userId, kind).first();
  if (!link) throw new HttpError(404, "Not published");
  return json(link);
}

async function listLinks(env, userId) {
  const { results } = await env.DB.prepare("SELECT kind, token FROM links WHERE user_id = ?").bind(userId).all();
  return json(Object.fromEntries(results.map((link) => [link.kind, link.token])));
}

async function deleteLink(env, userId, kind) {
  await env.DB.prepare("DELETE FROM links WHERE user_id = ? AND kind = ?").bind(userId, kind).run();
  return new Response(null, { status: 204 });
}

// Open to anyone who has the address.
async function readLink(env, kind, token) {
  const link = await env.DB.prepare("SELECT body FROM links WHERE token = ? AND kind = ?").bind(token, kind).first();
  if (!link) throw new HttpError(404, "Not found");
  return new Response(toBytes(link.body), { headers: { "Content-Type": LINK_TYPES[kind], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

async function writeRecovery(request, env, userId) {
  const bytes = await readBody(request, MAX_RECOVERY);
  await env.DB.prepare("INSERT INTO recovery (user_id, body, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at")
    .bind(userId, bytes, Date.now())
    .run();
  return new Response(null, { status: 204 });
}

async function readRecovery(env, userId) {
  const row = await env.DB.prepare("SELECT body FROM recovery WHERE user_id = ?").bind(userId).first();
  if (!row) throw new HttpError(404, "No recovery key yet");
  return new Response(toBytes(row.body), { headers: { "Content-Type": "application/octet-stream" } });
}

function pushEndpoint(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && PUSH_HOSTS.test(url.hostname)) return url.href;
  } catch {
    /* refused below */
  }
  throw new HttpError(400, "Expected a push subscription");
}

// The name the runtime knows a time zone by, or null for none.
function timeZone(value) {
  if (value == null) return null;
  try {
    if (typeof value === "string" && value.length <= 64) return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    /* refused below */
  }
  throw new HttpError(400, "Expected a time zone");
}

// Replaces the times a device asked for; none removes it. Each is a minute, for every day, or [minute, days]
// where bit n of days is weekday n (Sunday 0). Both are local to `zone`, an IANA name; clients from before
// zones send none and mean UTC.
async function writeReminders(request, env, userId) {
  const { endpoint, minutes, zone } = await readJson(request);
  const url = pushEndpoint(endpoint);
  const place = timeZone(zone);
  const entries = Array.isArray(minutes) ? minutes : [];
  if (entries.length > MAX_REMINDERS) throw new HttpError(400, "Too many reminders");
  const days = new Map();
  for (const entry of entries) {
    const [minute, mask] = Array.isArray(entry) && entry.length === 2 ? entry : [entry, EVERY_DAY];
    const valid = Number.isInteger(minute) && minute >= 0 && minute < MINUTES_PER_DAY && Number.isInteger(mask) && mask >= 1 && mask <= EVERY_DAY;
    if (!valid) throw new HttpError(400, "Expected minutes of the day");
    days.set(minute, (days.get(minute) ?? 0) | mask);
  }
  const others = await env.DB.prepare("SELECT COUNT(DISTINCT endpoint) AS n FROM reminders WHERE user_id = ? AND endpoint != ?").bind(userId, url).first();
  if (days.size && others.n >= MAX_REMINDER_DEVICES) throw new HttpError(400, "Too many devices have reminders");
  const now = Date.now();
  await env.DB.batch([
    // Not scoped to the account: two accounts on one browser share its endpoint, and the last to register has it.
    env.DB.prepare("DELETE FROM reminders WHERE endpoint = ?").bind(url),
    ...[...days].map(([minute, mask]) =>
      env.DB.prepare("INSERT INTO reminders (endpoint, minute, days, user_id, zone, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(url, minute, mask, userId, place, now)),
  ]);
  return new Response(null, { status: 204 });
}

// Signs the worker's identity for a push service, as VAPID asks. The signature depends only on the service,
// so one is made per service and shared by every push of a run.
async function vapidSigner(env) {
  const point = b64urlBytes(env.VAPID_PUBLIC_KEY);
  const jwk = { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE_KEY, x: b64url(point.slice(1, 33)), y: b64url(point.slice(33)) };
  const key = await crypto.subtle.importKey("jwk", jwk, P256, false, ["sign"]);
  const part = (value) => b64url(encoder.encode(JSON.stringify(value)));
  const signed = new Map();
  const sign = async (origin) => {
    const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })}`;
    const signature = new Uint8Array(await crypto.subtle.sign(ES256, key, encoder.encode(unsigned)));
    return `vapid t=${unsigned}.${b64url(signature)}, k=${env.VAPID_PUBLIC_KEY}`;
  };
  return (endpoint) => {
    const { origin } = new URL(endpoint);
    if (!signed.has(origin)) signed.set(origin, sign(origin));
    return signed.get(origin);
  };
}

const zoneClocks = new Map();

// The minute of the day and the weekday in `zone`, UTC when there is none, at `time`.
function localMinute(zone, time) {
  const name = zone ?? "UTC";
  if (!zoneClocks.has(name)) {
    zoneClocks.set(name, new Intl.DateTimeFormat("en-US", { timeZone: name, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" }));
  }
  const part = Object.fromEntries(zoneClocks.get(name).formatToParts(time).map(({ type, value }) => [type, value]));
  return [Number(part.hour) * 60 + Number(part.minute), WEEKDAYS.indexOf(part.weekday)];
}

// The minutes, as times, that no run has covered yet, up to the one `now` is in; they are marked covered
// before anything is sent, so a run delivered twice sends once and one that was skipped is made up for.
async function claimMinutes(env, now) {
  const current = Math.floor(now / 60_000);
  const last = (await env.DB.prepare("SELECT value FROM meta WHERE key = 'reminded'").first())?.value;
  if (last >= current) return [];
  const claimed = last === undefined
    ? await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('reminded', ?) ON CONFLICT (key) DO NOTHING").bind(current).run()
    : await env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'reminded' AND value = ?").bind(current, last).run();
  if (claimed.meta.changes !== 1) return [];
  const from = Math.max(last === undefined ? current : last + 1, current - REMIND_BACK + 1);
  return Array.from({ length: current - from + 1 }, (_, i) => (from + i) * 60_000);
}

// Every [zone, minute, weekday] that `times` are, in the zones devices registered with.
async function dueTimes(env, times) {
  const { results } = await env.DB.prepare("SELECT DISTINCT zone FROM reminders").all();
  return results.flatMap(({ zone }) => {
    try {
      return times.map((time) => [zone, ...localMinute(zone, time)]);
    } catch (err) {
      console.error(err);
      return [];
    }
  });
}

// The status a push service answered with; 0 when it did not answer in time.
async function push(endpoint, header) {
  try {
    const res = await fetch(endpoint, { method: "POST", headers: { Authorization: await header(endpoint), TTL: "3600", Urgency: "high" }, signal: AbortSignal.timeout(PUSH_TIMEOUT) });
    return res.status;
  } catch (err) {
    console.error(err);
    return 0;
  }
}

// What a push's outcome does to the device's rows. A refusal means the subscription is gone or was never
// good; being told to slow down, a failing service or silence only count against it.
function afterPush(env, { endpoint, failures }, status) {
  if (status >= 200 && status < 300) return failures ? env.DB.prepare("UPDATE reminders SET failures = 0 WHERE endpoint = ?").bind(endpoint) : null;
  // Only these say the subscription is gone; a 401 or 403 can be this server's own key, wrong for a while.
  const gone = status === 404 || status === 410;
  if (gone || failures + 1 >= MAX_PUSH_FAILURES) return env.DB.prepare("DELETE FROM reminders WHERE endpoint = ?").bind(endpoint);
  return env.DB.prepare("UPDATE reminders SET failures = ? WHERE endpoint = ?").bind(failures + 1, endpoint);
}

// A push with no body: the app words the notification itself, so the server never holds its text.
// Returns how much of the run's `max` requests it used.
async function remind(env, now, max) {
  const times = await claimMinutes(env, now);
  if (!times.length) return 0;
  // Those an earlier run left out go first, the longest wait ahead; the rest in random order, so a capped run
  // does not leave out the same devices every day.
  const { results } = await env.DB.prepare(
    `SELECT endpoint, MAX(failures) AS failures, MIN(since) AS since FROM (
        SELECT r.endpoint, r.failures, NULL AS since FROM json_each(?1) AS due
          JOIN reminders AS r ON r.zone IS json_extract(due.value, '$[0]') AND r.minute = json_extract(due.value, '$[1]')
            AND (r.days >> json_extract(due.value, '$[2]')) & 1 = 1
        UNION ALL
        SELECT r.endpoint, r.failures, l.since FROM late_reminders AS l JOIN reminders AS r ON r.endpoint = l.endpoint WHERE l.since > ?2)
      GROUP BY endpoint ORDER BY since IS NULL, since, random()`,
  ).bind(JSON.stringify(await dueTimes(env, times)), now - LATE_FOR).all();
  const left = results.splice(max).filter((device) => device.since === null).map((device) => device.endpoint);
  const sent = results.map((device) => device.endpoint);
  const header = await vapidSigner(env);
  const changes = [env.DB.prepare("DELETE FROM late_reminders WHERE since <= ?1 OR endpoint IN (SELECT value FROM json_each(?2))").bind(now - LATE_FOR, JSON.stringify(sent))];
  if (left.length) {
    console.warn(`Reminders up to ${new Date(now).toISOString()} hit the cap of ${max}: ${left.length} wait for the next run`);
    changes.push(env.DB.prepare("INSERT OR IGNORE INTO late_reminders (endpoint, since) SELECT value, ?1 FROM json_each(?2)").bind(now, JSON.stringify(left)));
  }
  for (let i = 0; i < results.length; i += REMIND_BATCH) {
    await Promise.all(results.slice(i, i + REMIND_BATCH).map(async (device) => {
      const change = afterPush(env, device, await push(device.endpoint, header));
      if (change) changes.push(change);
    }));
  }
  await env.DB.batch(changes);
  return sent.length + REMIND_QUERIES;
}

// Cron starts a run some seconds into its minute, so each run first covers what is already due, then waits
// to send the next minute's reminders as it begins. That minute is claimed and read only after the wait.
async function remindOnTime(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  const max = Math.floor(Number(env.MAX_REMINDED)) > 0 ? Math.floor(Number(env.MAX_REMINDED)) : DEFAULT_MAX_REMINDED;
  const start = Date.now();
  const next = (Math.floor(start / 60_000) + 1) * 60_000;
  const left = max - await remind(env, start, max);
  // With no room left, the next minute stays unclaimed for the next run.
  if (left <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())));
  await remind(env, next, left);
}

async function deleteAccount(env, userId) {
  await env.DB.batch([
    ...ACCOUNT_TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  return new Response(null, { status: 204 });
}

const ROUTES = {
  "DELETE /session": async (request, url, env, { hash }) => {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
    return new Response(null, { status: 204 });
  },
  "GET /vault": (request, url, env, { userId }) => readVault(request, url, env, userId),
  "PUT /vault": (request, url, env, { userId }) => writeVault(request, url, env, userId),
  "POST /vault/rekey": rekeyVault,
  "GET /vault/history": (request, url, env, { userId }) => listHistory(env, userId),
  "DELETE /account": (request, url, env, session) => (requireFresh(session), deleteAccount(env, session.userId)),
  "GET /links": (request, url, env, { userId }) => listLinks(env, userId),
  "GET /passkeys": (request, url, env, { userId }) => passkeyCount(env, userId),
  "DELETE /passkeys": (request, url, env, session) => removePasskeys(env, session),
  "PUT /recovery": (request, url, env, session) => (requireFresh(session), writeRecovery(request, env, session.userId)),
  "GET /recovery": (request, url, env, { userId }) => readRecovery(env, userId),
  "PUT /reminders": (request, url, env, { userId }) => writeReminders(request, env, userId),
};

for (const kind of Object.keys(LINK_TYPES)) {
  ROUTES[`POST /link/${kind}`] = (request, url, env, { userId }) => writeLink(request, env, userId, kind, true);
  ROUTES[`PUT /link/${kind}`] = (request, url, env, { userId }) => writeLink(request, env, userId, kind, false);
  ROUTES[`DELETE /link/${kind}`] = (request, url, env, { userId }) => deleteLink(env, userId, kind);
}

const OPEN_ROUTES = {
  "POST /session": signIn,
  "POST /passkey/challenge": passkeyChallenge,
  "POST /passkey/register": passkeyRegister,
  "POST /passkey/session": passkeySignIn,
};

async function route(request, env) {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname}`;
  if (RATE_LIMITS[key]) await limitRate(env, key, `${addressKey(request.headers.get("CF-Connecting-IP") ?? "unknown")} ${key}`);
  if (OPEN_ROUTES[key]) return OPEN_ROUTES[key](request, env);
  const link = request.method === "GET" && /^\/(feed|share)\/([\w-]{16,64})(\.ics)?$/.exec(url.pathname);
  if (link) return readLink(env, link[1], link[2]);
  const old = request.method === "GET" && /^\/vault\/history\/([\w-]{1,64})$/.exec(url.pathname);
  const handler = old ? (request, url, env, { userId }) => readHistory(env, userId, old[1]) : ROUTES[key];
  if (!handler) throw new HttpError(404, "Not found");
  const session = await authenticate(request, env);
  if (WRITE_LIMITS[key]) await limitRate(env, key, `${session.userId} ${key}`);
  return handler(request, url, env, session);
}

function corsHeaders(origin, env) {
  if (!origin || !origins(env).includes(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Have, X-Version",
    "Access-Control-Expose-Headers": "X-Version",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request.headers.get("Origin"), env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let response;
    try {
      response = await route(request, env);
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      response = err instanceof HttpError ? json({ error: err.message }, err.status) : json({ error: "Server error" }, 500);
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
  async scheduled(event, env, ctx) {
    if (new Date(event.scheduledTime).getUTCMinutes() === 0) ctx.waitUntil(sweep(env, event.scheduledTime));
    await remindOnTime(env);
  },
};
