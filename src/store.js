import { emptyData, normalize, replay, queue, applyOp, asPatch, compact, merge, hasData, sameData, uid } from "./lib.js";
import { deriveKey, seal, unseal, readEnvelope, newSalt, packJson, unpackJson, toB64, fromB64, ITERATIONS, SEALED_FORMAT } from "./crypto.js";
import * as idb from "./idb.js";
import { readFile, writeFile, rekeyFile } from "./server.js";
import { local, read, write } from "./storage.js";

const COPY_KEY = "synced";
// The device copy before IndexedDB, and still where IndexedDB fails.
const LOCAL_COPY_KEY = "ht.cache.v1";
// Unsynced edits stay in localStorage, which saves synchronously on every edit.
const PENDING_KEY = "ht.pending.v1";
// Saves sent and not yet confirmed, as { id, ops }: the app may close after one arrives and before it hears so.
const SENT_KEY = "ht.sent";
// Touched on every save to IndexedDB, which other tabs cannot observe, so they know to reload.
const CHANGED_KEY = "ht.changed";
// Set once IndexedDB has held the copy, so a visit where it cannot be opened knows there is one it cannot see.
const HELD_KEY = "ht.idb";
// Set from sign-out until the copy in IndexedDB is gone, so one that could not be removed is never shown again.
const WIPE_KEY = "ht.wipe";
// Batches quick edits, yet short enough to save before the app is closed.
const SAVE_DELAY = 2_000;
// Phones hide and show the app often; checking on every return would burn server requests.
const REFRESH_AFTER = 120_000;
// Edits made with sync off, after syncing, wait to be replayed onto that target; past this many, those a later
// one overwrites are dropped.
const MAX_DETACHED_EDITS = 2_000;
// The server refuses a larger file.
const MAX_BYTES = 1_000_000;
// IDs of the latest saves, kept in the synced file so a device can tell that one of its own arrived.
const MAX_SAVE_IDS = 100;
const MAX_SENT = 5;
const RETRY_FIRST = 30_000;
const RETRY_MAX = 900_000;
const MIN_PASSPHRASE = 8;
// Copies saved before targets were recorded came from somewhere unknown, so they are never merged into a target.
const UNKNOWN_TARGET = "unknown";

// `target` is where `base`, `version` and `bytes` came from; null means data that never synced.
// `owner` is the account the data belongs to; it survives switching to no sync.
// `partial` marks a copy begun while the one in IndexedDB could not be read: it holds only what came after.
// `seen` is the highest revision the synced file has had, so an older file handed back is noticed.
const emptyCopy = () => ({ target: null, owner: null, merging: false, partial: false, seen: 0, version: null, bytes: null, base: emptyData() });

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function loadPending() {
  const saved = parse(read(local, PENDING_KEY));
  const pending = Array.isArray(saved) ? saved : [];
  // A tab still running a version from before IndexedDB keeps its edits inside the old copy.
  const legacy = parse(read(local, LOCAL_COPY_KEY));
  if (!legacy?.format && Array.isArray(legacy?.pending)) {
    const seen = new Set(pending.map((op) => JSON.stringify(op)));
    pending.push(...legacy.pending.filter((op) => !seen.has(JSON.stringify(op))));
  }
  return pending;
}

function fromSaved(saved, bytes, base) {
  // GitHub sync is gone, so what a repository held now lives only here, like data that never synced.
  if (saved.target?.startsWith("github:")) return { ...emptyCopy(), base: normalize(base) };
  const version = saved.version ?? saved.sha ?? null;
  return {
    target: saved.target ?? (version ? UNKNOWN_TARGET : null),
    owner: saved.owner ?? (saved.target?.startsWith("account:") ? saved.target : null),
    merging: Boolean(saved.merging),
    partial: Boolean(saved.partial),
    seen: Number.isFinite(saved.seen) ? saved.seen : 0,
    version,
    bytes,
    base: normalize(base),
  };
}

// Throws when IndexedDB holds a copy it cannot read and there is no other.
async function loadCopy(usable, wiped) {
  const saved = parse(read(local, LOCAL_COPY_KEY));
  // Written only when IndexedDB failed, so it is newer than anything there.
  const fallback = saved?.format === 2 ? fromSaved(saved, saved.bytes && fromB64(saved.bytes), saved.base) : null;
  if (fallback && !fallback.partial) return { ...fallback, migrate: true };
  let stored;
  try {
    stored = wiped ? null : await idb.get(COPY_KEY);
  } catch (err) {
    if (!fallback) throw err;
    return fallback;
  }
  const main = stored && fromSaved(stored, stored.bytes ?? stored.envelope ?? null, await unpackJson(stored.base));
  if (fallback) {
    // What a visit without IndexedDB added goes on top of the copy that visit could not see.
    if (main) return { ...main, base: merge(main.base, fallback.base), migrate: true };
    return usable ? { ...fallback, partial: false, migrate: true } : fallback;
  }
  if (main) return main;
  if (saved) return { ...fromSaved(saved, saved.envelope ? new TextEncoder().encode(saved.envelope) : null, saved.base), migrate: true };
  return null;
}

function loadSent() {
  const saved = parse(read(local, SENT_KEY));
  return Array.isArray(saved) ? saved : [];
}

// Gives the ID to save `ops` under. A retry of the same edits keeps its ID, as the first try may have arrived.
function noteSent(ops) {
  const sent = loadSent();
  const last = sent.at(-1);
  if (last && JSON.stringify(last.ops) === JSON.stringify(ops)) return last.id;
  const id = uid();
  write(local, SENT_KEY, JSON.stringify([...sent, { id, ops }].slice(-MAX_SENT)));
  return id;
}

function forgetSent(ids) {
  const left = loadSent().filter((save) => !ids.includes(save.id));
  write(local, SENT_KEY, left.length ? JSON.stringify(left) : null);
}

const keyOf = (op) => JSON.stringify(op);
function without(ops, gone) {
  const keys = new Set(gone.map(keyOf));
  return ops.filter((op) => !keys.has(keyOf(op)));
}

// The local copy is the last synced file plus the edits not yet pushed. Every sync replays those edits on
// top of the newest file, so changes made on another device are kept.
export function createStore({ config, onChange, onStatus }) {
  let cache = { ...emptyCopy(), pending: loadPending() };
  let view = replay(cache.base, cache.pending);
  let generation = 0;
  const touched = new Map();
  let useIdb = false;
  let saving = Promise.resolve(true);
  let cachedKey = null;
  let keyId = "";
  let timer = 0;
  let typing = false;
  // Whether an edit was made without a re-render.
  let unpainted = false;
  let running = null;
  let resyncQueued = false;
  let state = "off";
  let resets = 0;
  let checkedAt = 0;
  let stale = false;

  let edits = 0;
  let retryIn = RETRY_FIRST;
  // The list as this tab last read or wrote it; false once a write failed, when memory is all there is.
  let written = read(local, PENDING_KEY);

  // `same` when only this device's own edits were replayed, so each habit's stats still hold.
  function setView(next, { same = false } = {}) {
    view = next;
    edits++;
    if (same) return;
    generation++;
    touched.clear();
  }

  function savePending() {
    const text = JSON.stringify(cache.pending);
    const ok = write(local, PENDING_KEY, text);
    written = ok ? text : false;
    return ok;
  }

  function readPending() {
    cache.pending = loadPending();
    written = read(local, PENDING_KEY);
  }

  // Another tab may have written the list before this one heard of it; its edits must not be written over.
  function catchUp() {
    if (local && written !== false && read(local, PENDING_KEY) !== written) readPending();
  }

  // Takes the edits now saved elsewhere off the list, keeping any made since, in this tab or another.
  function dropPending(gone) {
    catchUp();
    cache.pending = without(cache.pending, gone);
    savePending();
  }

  // Saves run one at a time, in order. Resolves true once the copy is stored where a reload finds it.
  function saveCopy(copy = cache) {
    const { pending, ...fields } = copy;
    saving = saving
      .then(async () => {
        if (useIdb && (await idb.set(COPY_KEY, { ...fields, base: await packJson(fields.base) }))) {
          write(local, HELD_KEY, "1");
          write(local, WIPE_KEY, null);
          write(local, LOCAL_COPY_KEY, null);
          write(local, CHANGED_KEY, String(Math.random()));
          return true;
        }
        useIdb = false;
        // With no storage at all nothing survives a reload, so there is nothing to keep in step.
        if (!local) return true;
        return write(local, LOCAL_COPY_KEY, JSON.stringify({ ...fields, bytes: fields.bytes && toB64(fields.bytes), format: 2 }));
      })
      .catch(() => false);
    return saving;
  }

  async function load(rereadPending) {
    // Cleared first, so a save made while this reads marks the tab stale again.
    stale = false;
    useIdb = await idb.usable();
    const wipe = read(local, WIPE_KEY) === "1";
    if (wipe && (await idb.remove(COPY_KEY))) write(local, WIPE_KEY, null);
    let copy = null;
    let unread = !useIdb && read(local, HELD_KEY) === "1";
    try {
      copy = await loadCopy(useIdb, wipe);
    } catch {
      unread = true;
    }
    // Never overwrite a copy that could not be read; this visit saves to localStorage instead.
    if (unread || copy?.partial) useIdb = false;
    const { migrate, ...fields } = copy ?? {};
    if (rereadPending) readPending();
    cache = { ...emptyCopy(), partial: unread, ...fields, pending: cache.pending };
    setView(replay(cache.base, cache.pending));
    if (migrate && (await saveCopy())) savePending();
  }

  let loading = load(false);

  // Another tab saved: this one reloads before it shows or saves anything stale.
  async function reload() {
    resets++;
    // A sync under way drops its results, so it has to run again.
    if (running) resyncQueued = true;
    loading = load(true);
    await loading;
    onChange();
  }
  globalThis.addEventListener?.("storage", (e) => {
    if (![PENDING_KEY, CHANGED_KEY, LOCAL_COPY_KEY, null].includes(e.key)) return;
    stale = true;
    // Read at once: the next edit here writes this list back, and must not drop the other tab's.
    if (e.key === PENDING_KEY || e.key === null) readPending();
    if (globalThis.document?.visibilityState === "visible") reload();
  });

  async function keyFor(cfg, salt, iterations) {
    const id = `${cfg.passphrase}\n${salt}\n${iterations}`;
    if (keyId !== id) {
      keyId = id;
      cachedKey = deriveKey(cfg.passphrase, salt, iterations).catch((err) => {
        // Not kept, so the next sync tries again.
        if (keyId === id) keyId = "";
        throw err;
      });
    }
    return cachedKey;
  }

  // Deriving the key is slow, so it is done before the first edit needs it: the app may be closed right after one.
  async function warmKey(cfg) {
    const envelope = readEnvelope(cache.bytes);
    await keyFor(cfg, envelope.salt, envelope.iterations);
  }

  function report(next, err) {
    state = next;
    onStatus(next, err);
  }

  function synced() {
    checkedAt = Date.now();
    report(cache.pending.length ? "local" : "synced");
  }

  function scheduleSave() {
    typing = false;
    clearTimeout(timer);
    timer = setTimeout(sync, SAVE_DELAY);
  }

  // Resolves once the local edits made so far have been pushed, or the attempt failed.
  function sync() {
    clearTimeout(timer);
    if (running) {
      resyncQueued = true;
      return running;
    }
    running = (async () => {
      await loading;
      do {
        if (stale) await reload();
        await loading;
        resyncQueued = false;
        await syncPass();
      } while (resyncQueued);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  // With nowhere to sync, edits fold into the device copy so their list stays short. Those waiting for a
  // target stay a list, since folded in they would bring back what that target deleted meanwhile.
  async function idle(cfg) {
    const start = resets;
    if (cache.target === null && cache.pending.length && !stale) {
      const folded = cache.pending;
      const copy = { ...cache, base: replay(cache.base, folded) };
      if ((await saveCopy(copy)) && start === resets) {
        cache = { ...copy, pending: cache.pending };
        dropPending(folded);
      }
    } else if (cache.pending.length > MAX_DETACHED_EDITS && !stale) {
      catchUp();
      const short = compact(cache.pending);
      if (short.length < cache.pending.length) {
        cache.pending = short;
        savePending();
      }
    }
    // The copy this visit could not read is still there, and this one is not all of it.
    if (cache.partial) return report("error", { code: "errRead" });
    report(cfg.mode === "none" || cache.pending.length || hasData(cache.base) ? "local" : "off");
  }

  function switchTarget(cfg) {
    // Another person's account must never receive this device's data.
    if (cache.owner && cache.owner !== cfg.target) {
      cache = { ...emptyCopy(), pending: [] };
      savePending();
      write(local, SENT_KEY, null);
      setView(replay(cache.base, []));
      onChange();
    }
    // Data that never synced is merged into the new target; a copy of another target is not, since that
    // target still holds it, and merging it would bring back whatever was deleted there since.
    Object.assign(cache, {
      target: cfg.target,
      owner: cfg.target,
      merging: cache.target === null && hasData(cache.base),
      seen: 0,
      version: null,
      bytes: null,
    });
    saveCopy();
  }

  async function syncPass() {
    const cfg = config();
    if (cfg.mode !== "account" || !cfg.ready) return idle(cfg);
    const start = resets;
    report("syncing");
    if (cache.target !== cfg.target) switchTarget(cfg);
    try {
      const held = cache.bytes ? { version: cache.version, bytes: cache.bytes } : null;
      // Edits on top of a copy already held go straight to the write; a conflict hands back the newer data.
      if (held) warmKey(cfg).catch(() => {});
      const edited = cache.pending.length > 0 && !sameData(view, cache.base);
      let remote = held && edited ? held : await readFile(cfg, held);
      if (held && remote === held && !cache.pending.length && !cache.merging) return synced();
      let ownCopy = remote === held && !cache.merging;
      for (let attempt = 0; ; attempt++) {
        if (start !== resets) return;
        const envelope = remote && readEnvelope(remote.bytes);
        const salt = envelope?.salt ?? newSalt();
        const iterations = envelope?.iterations ?? ITERATIONS;
        const key = await keyFor(cfg, salt, iterations);
        const remoteData = envelope && normalize(await unseal(envelope, key));
        const rev = remoteData?.rev ?? 0;
        // A file older than one already seen was put back by the server: what this device holds goes on top of
        // it, so nothing saved since is lost.
        const rolledBack = Boolean(remoteData) && rev < cache.seen;
        const arrived = loadSent().filter((save) => remoteData?.saves?.includes(save.id));
        // A save that arrived carried the merge with it.
        const merging = cache.merging && !arrived.length;
        const base = !remoteData ? cache.base : merging || rolledBack ? merge(remoteData, cache.base) : remoteData;
        const sent = cache.pending;
        // Edits that arrived already are not replayed: another device may have changed the same things since.
        const fresh = without(sent, arrived.flatMap((save) => save.ops));
        const done = arrived.map((save) => save.id);
        let next = replay(base, fresh);
        let version = remote?.version ?? null;
        let bytes = remote?.bytes ?? null;
        if ((fresh.length && !sameData(next, base)) || ((merging || rolledBack) && remoteData) || (!remote && hasData(next))) {
          // The first save fixes the passphrase for good, so a weak one is refused before it happens.
          if (!remote && cfg.passphrase.length < MIN_PASSPHRASE) throw Object.assign(new Error("Passphrase too short"), { code: "errWeakPassphrase" });
          const id = noteSent(sent);
          done.push(id);
          next = { ...next, rev: Math.max(rev, cache.seen) + 1, saves: [...(next.saves ?? []).filter((x) => x !== id), id].slice(-MAX_SAVE_IDS) };
          // A file keeps its format, since a device still on an older version of the app has to open it.
          bytes = await seal(next, key, salt, iterations, envelope && envelope.v !== SEALED_FORMAT ? 3 : SEALED_FORMAT);
          if (bytes.length > MAX_BYTES) throw Object.assign(new Error("Data file too large"), { code: "errTooLarge" });
          if (start !== resets) return;
          try {
            version = await writeFile(cfg, bytes, version);
          } catch (err) {
            if (!err.conflict || attempt >= 4) throw err;
            remote = err.current;
            ownCopy = false;
            continue;
          }
        }
        // Results are dropped after a sign-out, or when another tab saved meanwhile; the server has them.
        if (start !== resets) return;
        if (stale) {
          resyncQueued = true;
          return;
        }
        // What came from the server is whole, whatever this device could not read before.
        Object.assign(cache, { base: next, version, bytes, merging: false, partial: cache.partial && !remoteData, seen: Math.max(cache.seen, next.rev ?? 0) });
        setView(replay(next, without(cache.pending, sent)), { same: ownCopy });
        // Pushed edits leave the list only once the copy holding them is saved.
        if ((await saveCopy()) && start === resets) {
          dropPending(sent);
          forgetSent(done);
        }
        // A repaint closes a list being picked from, so a save that brought nothing new does without.
        if (!ownCopy || unpainted) onChange();
        unpainted = false;
        retryIn = RETRY_FIRST;
        return synced();
      }
    } catch (err) {
      if (start !== resets) return;
      // Another tab may have changed the account this failed for, so it is read again before anything is said.
      if (stale) {
        resyncQueued = true;
        return;
      }
      report("error", err);
      // Only what may pass by itself is tried again: no connection, or the server failing.
      if (err instanceof TypeError || err.code === "errServer") {
        clearTimeout(timer);
        timer = setTimeout(sync, retryIn);
        retryIn = Math.min(RETRY_MAX, retryIn * 2);
      }
    }
  }
  globalThis.addEventListener?.("online", () => {
    if (state === "error" || cache.pending.length) sync();
  });

  function touch(op) {
    // Breaks, imports and erasing can change any habit's stats.
    if (op.t === "break" || op.t === "delBreak" || op.t === "import" || op.t === "erase") generation++;
    const id = op.t === "log" || op.t === "skip" || op.t === "session" || op.t === "delHabit" ? op.id : op.t === "habit" ? op.habit?.id ?? op.id : null;
    if (id) touched.set(id, (touched.get(id) ?? 0) + 1);
  }

  return {
    data: () => view,
    // Changes whenever the data may have.
    edits: () => edits,
    // Changes whenever anything that habit's stats read may have changed.
    revision: (habitId) => `${generation}:${touched.get(habitId) ?? 0}`,
    // `quiet` skips the re-render. `typing`, for a field still being typed in, also holds the save until
    // `settle`; with `quiet: false`, for a new item whose name comes next, it only holds the save.
    commit(edit, { typing: unfinished = false, quiet = unfinished } = {}) {
      const op = asPatch(view, edit);
      catchUp();
      cache.pending = queue(cache.pending, op);
      view = applyOp(view, op);
      edits++;
      touch(op);
      // An edit list too big for the browser to keep would be lost on the next reload.
      if (!savePending() && local) onStatus("error", { code: "errStorage" });
      unpainted = quiet;
      if (!quiet) onChange();
      if (state !== "error" && state !== "syncing") report("local");
      if (unfinished) {
        typing = true;
        clearTimeout(timer);
      } else scheduleSave();
    },
    // The field being typed in was left, so what it holds is final.
    settle() {
      if (typing) scheduleSave();
    },
    sync,
    refresh(now = Date.now()) {
      return stale || cache.pending.length || now - checkedAt >= REFRESH_AFTER ? sync() : Promise.resolve();
    },
    ready: () => loading,
    reload,
    // Resolves once every queued save has finished.
    saved: () => saving,
    hasPending: () => cache.pending.length > 0,
    // Whether the account has a data file yet: none is written until there is something to save.
    hasFile: () => Boolean(cache.bytes),
    // The same account under a new name: what the device holds stays.
    async rename(from, to) {
      await loading;
      if (cache.owner === from) cache.owner = to;
      if (cache.target === from) cache.target = to;
      return saveCopy();
    },
    // Whether the passphrase opens the data last synced: a sync that finds nothing new never decrypts it.
    async opens() {
      await loading;
      const envelope = cache.bytes && readEnvelope(cache.bytes);
      if (!envelope) return false;
      try {
        await unseal(envelope, await keyFor(config(), envelope.salt, envelope.iterations));
        return true;
      } catch {
        return false;
      }
    },
    // What a file the server kept holds, opened with the passphrase.
    async read(bytes) {
      const envelope = readEnvelope(bytes);
      return normalize(await unseal(envelope, await keyFor(config(), envelope.salt, envelope.iterations)));
    },
    // Seals the data file again under `passphrase`. Every other device has to be given it afterwards.
    async rekey(passphrase) {
      const { target, session } = config();
      await sync();
      const start = resets;
      const cfg = config();
      // Signed out, or in to another account, meanwhile.
      if (cfg.target !== target || cfg.session !== session) throw Object.assign(new Error("Not synced"), { code: "errNotSynced" });
      if (state !== "synced" || !cache.bytes) throw Object.assign(new Error("Not synced"), { code: "errNotSynced" });
      if (passphrase.length < MIN_PASSPHRASE) throw Object.assign(new Error("Passphrase too short"), { code: "errWeakPassphrase" });
      if (!(await this.opens())) throw Object.assign(new Error("Wrong passphrase"), { code: "errPassphrase" });
      const salt = newSalt();
      const base = { ...cache.base, rev: Math.max(cache.base.rev ?? 0, cache.seen) + 1 };
      const bytes = await seal(base, await deriveKey(passphrase, salt, ITERATIONS), salt, ITERATIONS);
      // Signed out, or another tab saved, meanwhile: this copy is no longer the one to seal.
      if (start !== resets || stale) throw Object.assign(new Error("Not synced"), { code: "errNotSynced" });
      const version = await rekeyFile(cfg, bytes, cache.version);
      if (start !== resets || stale) return;
      Object.assign(cache, { base, bytes, version, seen: base.rev });
      cachedKey = null;
      keyId = "";
      await saveCopy();
    },
    // Drops everything this device holds; a sync still in flight is discarded when it returns. Resolves false
    // when the copy in IndexedDB could not be removed yet.
    reset() {
      clearTimeout(timer);
      typing = false;
      resets++;
      // A reload now would read the copy before it is removed.
      stale = false;
      cache = { ...emptyCopy(), pending: [] };
      setView(replay(cache.base, []));
      cachedKey = null;
      keyId = "";
      write(local, PENDING_KEY, null);
      write(local, SENT_KEY, null);
      written = null;
      const held = useIdb || read(local, HELD_KEY) === "1";
      write(local, HELD_KEY, null);
      write(local, WIPE_KEY, "1");
      saving = saving
        .then(async () => {
          const removed = await idb.remove(COPY_KEY);
          if (removed) write(local, WIPE_KEY, null);
          write(local, LOCAL_COPY_KEY, null);
          write(local, CHANGED_KEY, String(Math.random()));
          return removed || !held;
        })
        .catch(() => false);
      onChange();
      return saving;
    },
  };
}
