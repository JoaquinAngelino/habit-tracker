import { $, el, toast, hideToast, confirmDialog } from "./ui.js";
import { uid, reminderTimes, periodOf, reminderPlan } from "./lib.js";
import { sharedProgress } from "./insights.js";
import { rangeFor, measure, pastRanges, metricsCsv, monthlyRates } from "./metrics.js";
import { toIcs } from "./ics.js";
import { importFile } from "./importer.js";
import { fromB64url, wrap, unwrap, newKey, sealWithKey, newRecoveryCode, cleanCode, formatCode } from "./crypto.js";
import { t, getLanguage } from "./i18n.js";
import { GOOGLE_CLIENT_ID, signIn, signOut, deleteAccount, publishedLinks, publishLink, updateLink, removeLink, feedUrl, saveRecovery, readRecovery, passkeyCount, removePasskeys, listHistory, readHistory } from "./server.js";
import { canRemind, setDeviceReminders, stopDeviceReminders, createPasskey, usePasskey } from "./account.js";
import { read, write, local, session } from "./storage.js";
import { PASS_KEY, SESSION_KEY, EMAIL_KEY, HOLDER_KEY, today, ui, settings, saveSettings, reloadSettings, secret, saveSecret, config, store, data, activeHabits, formatter, fmtDay, num, units, habitName, rememberAll, streakOf, rateOf, textButton, commitAll, undoable, download, factsOf, labelled } from "./shared.js";

const SECRET_KEYS = [PASS_KEY, SESSION_KEY, EMAIL_KEY];

function setConfirm(key, repaint) {
  ui.confirm = key;
  repaint();
}

// The danger button that carries out a confirmed action, and the one that backs out.
function confirmButtons(label, action, repaint) {
  return [
    textButton(label, () => {
      ui.confirm = null;
      action();
    }, { danger: true }),
    textButton(t("cancel"), () => setConfirm(null, repaint), { small: true }),
  ];
}

function exportMetrics() {
  const facts = factsOf();
  const ranges = [...pastRanges("month", facts, today()), rangeFor("month", today())];
  const csv = metricsCsv(ranges.map((r) => measure(data(), facts, r)), habitName, (m) => fmtDay(m.from, { month: "long", year: "numeric" }));
  download(new Blob([csv], { type: "text/csv" }), `habit-tracker-metrics-${today()}.csv`);
}

// Worded when shown, so changing the language rewords a standing error.
function describe(err) {
  if (!err) return "";
  if (err.name === "OperationError") return t("errPassphrase");
  if (err.code) return t(err.code, { message: err.message });
  if (err instanceof TypeError) return t("errNetwork");
  return err.message || String(err);
}

export function paintStatus() {
  const { state, err } = ui.status;
  const time = ui.syncedAt ? formatter(Intl.DateTimeFormat, { hour: "numeric", minute: "2-digit" }).format(ui.syncedAt) : "";
  const status = $("#sync");
  status.textContent = t(`status_${state}`, { time });
  status.dataset.tone = state === "error" ? "error" : state === "synced" ? "ok" : "";
  const banner = $("#banner");
  banner.hidden = state !== "error";
  banner.textContent = state === "error" ? describe(err) : "";
}

export function showStatus(state, err = null) {
  if (err?.code === "errSignedOut") endSession();
  ui.status = { state, err };
  if (state === "synced") ui.syncedAt = new Date();
  paintStatus();
  if (state === "synced") refreshPublished();
}

// The server no longer knows this session; the device keeps its data until Sign out.
function endSession() {
  ui.fresh = null;
  saveSecret(SESSION_KEY, "");
  stopReminding();
  paintSettings();
}

const pushAllowed = () => globalThis.Notification?.permission === "granted";

// Ends this browser's push subscription, whether or not the server could be told.
async function dropPush() {
  if (!canRemind()) return;
  try {
    const current = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await current?.unsubscribe();
  } catch {
    /* nothing left to end */
  }
}

// With no switch left on show the pushes would keep arriving, so they end with it.
function stopReminding() {
  if (!settings.remind) return;
  const token = secret(SESSION_KEY);
  settings.remind = false;
  ui.sent.remind = undefined;
  saveSettings();
  tellWorker();
  Promise.resolve(token && canRemind() && stopDeviceReminders(token)).catch(() => {}).finally(dropPush);
}

const listed = (names) => formatter(Intl.ListFormat, { style: "short", type: "unit" }).format(names);
const taskTitle = (task) => task.title.trim() || t("untitledTask");

function reminderText(item) {
  if (item.kind === "habit") return t("remindHabits", { names: listed(item.habits.map(habitName)) });
  if (item.kind === "task") return t("remindTasks", { names: listed(item.tasks.map(taskTitle)) });
  const risk = item.atRisk.map((x) => `${habitName(x.habit)} (${units(x.streak, periodOf(x.habit))})`);
  const safe = item.habits.filter((h) => !item.atRisk.some((x) => x.habit === h)).map(habitName);
  return [
    risk.length ? t("remindStreak", { names: listed(risk) }) : "",
    safe.length ? t("remindOpen", { names: listed(safe) }) : "",
    item.tasks.length ? t("remindTasks", { names: listed(item.tasks.map(taskTitle)) }) : "",
  ].filter(Boolean).join("\n");
}

// The service worker words reminders, and can read neither the data nor these strings, so each reminder of the
// coming days is left written out for it. Past those days it falls back to `body`.
export function tellWorker() {
  const told = { title: t("title"), body: t("remindBody"), allDone: t("remindAllDone"), offset: new Date().getTimezoneOffset() };
  if (settings.remind) {
    // Before the data has loaded there is nothing to plan from, and the last plan still holds.
    if (!ui.storeReady) return;
    const plan = reminderPlan(data(), today(), { nudge: settings.nudge, streakOf: (h) => streakOf(h).current });
    Object.assign(told, { until: plan.until, items: plan.items.map((x) => ({ date: x.date, time: x.time, text: reminderText(x) })) });
  }
  const text = JSON.stringify(told);
  if (text === toldWorker) return;
  toldWorker = text;
  globalThis.caches?.open("habit-tracker-settings").then((cache) => cache.put("notification", new Response(text, { headers: { "Content-Type": "application/json" } }))).catch(() => {});
}

let toldWorker = "";
let tellTimer = 0;
const TELL_AFTER = 1500;
// What is still open changes with every edit; the worker hears once they pause.
export function tellWorkerSoon() {
  clearTimeout(tellTimer);
  tellTimer = setTimeout(tellWorker, TELL_AFTER);
}

function exportData() {
  download(new Blob([JSON.stringify(data(), null, 2)], { type: "application/json" }), `habit-tracker-${today()}.json`);
}

async function importData(file) {
  const result = $("#importResult");
  result.hidden = false;
  let incoming;
  try {
    incoming = importFile(file.name, await file.text(), data(), { uid, today: today() });
  } catch (err) {
    result.textContent = err.code === "errImport" ? t("errImport") : describe(err);
    return;
  }
  const known = new Set(data().habits.map((h) => h.id));
  const { log } = data();
  const daysAdded = Object.entries(incoming.log).filter(([date, day]) => Object.keys(day).some((id) => !log[date]?.[id])).length;
  const before = structuredClone(data());
  store.commit({ t: "import", data: incoming });
  // Synced, or folded into the device copy, right away: the edit holds the whole file until then.
  store.sync();
  const habitsAdded = t("importedHabits", { count: incoming.habits.filter((h) => !known.has(h.id)).length });
  const skipped = incoming.skipped ? ` ${t("importSkipped", { count: incoming.skipped })}` : "";
  result.textContent = `${habitsAdded} ${t("importedDays", { count: daysAdded })}${skipped}`;
  // An import only adds, so undoing it empties the data and brings back what was there.
  toast(result.textContent, {
    action: t("undo"),
    onAction: () => {
      commitAll([{ t: "erase" }, { t: "import", data: before }]);
      store.sync();
      result.textContent = t("importUndone");
    },
  });
}

let googleReady = null;

function loadGoogle() {
  googleReady ??= new Promise((resolve, reject) => {
    document.head.append(el("script", { src: "https://accounts.google.com/gsi/client", async: true, onload: resolve, onerror: reject }));
  }).then(() => window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: onCredential }));
  googleReady.catch(() => {
    googleReady = null;
  });
  return googleReady;
}

async function renderGoogleButton() {
  const box = $("#googleButton");
  try {
    await loadGoogle();
  } catch {
    return showStatus("error", { code: "errNetwork" });
  }
  box.replaceChildren();
  window.google.accounts.id.renderButton(box, { theme: "outline", size: "large", text: "signin_with", width: 260, locale: getLanguage() });
}

// Read here only to name the account on the device; the server checks the token itself.
const claims = (credential) => JSON.parse(new TextDecoder().decode(fromB64url(credential.split(".")[1])));

let accountInfo = null;
// Another device may publish a link or add a passkey meanwhile, so the list is asked for again after this long.
const ACCOUNT_INFO_TTL = 120_000;

function forgetAccountInfo() {
  accountInfo = null;
  Object.assign(ui, { links: null, passkeys: null, sent: {} });
}

function loadAccountInfo() {
  if (accountInfo && Date.now() - accountInfo.at < ACCOUNT_INFO_TTL) return accountInfo.promise;
  const token = secret(SESSION_KEY);
  const same = sameHolder();
  const promise = Promise.all([publishedLinks(token), passkeyCount(token)]).then(([links, passkeys]) => same() && Object.assign(ui, { links, passkeys }));
  promise.catch(() => {
    if (accountInfo?.promise === promise) accountInfo = null;
  });
  accountInfo = { at: Date.now(), promise };
  return promise;
}

// The same account signed in again, for something only a fresh session may do: the new session takes the old
// one's place and what was asked for goes on. Another account's sign-in is closed and nothing changes.
function freshSession({ token, userId, googleSub }) {
  const { next, sub, at } = ui.fresh;
  ui.fresh = null;
  if (settings.sub !== `id:${userId}` && settings.sub !== googleSub) {
    signOut(token).catch(() => {});
    ui.accountNote = t("errFreshOther");
    return paintSettings();
  }
  signOut(secret(SESSION_KEY)).catch(() => {});
  saveSecret(SESSION_KEY, token);
  paintSettings();
  // One asked for long ago, or in another account, may no longer be what the person means.
  if (sub === settings.sub && Date.now() - at < FRESH_WAIT) next();
}

const FRESH_WAIT = 5 * 60_000;

// Shows the ways to sign in beside the open account; `next` runs once one of them is used.
function askFresh(next) {
  ui.fresh = { next, sub: settings.sub, at: Date.now() };
  paintSettings();
  $("#freshHint").scrollIntoView({ block: "center" });
}

// However it is opened, an account is known on the device by the server's ID for it. Before the server sent
// that ID, a device knew a Google account by its Google ID.
async function startAccount(account) {
  if (ui.fresh && inAccount()) return freshSession(account);
  const { userId, googleSub } = account;
  const sub = userId ? `id:${userId}` : googleSub;
  const other = settings.sub && settings.sub !== sub && !(googleSub && settings.sub === googleSub);
  // Another account takes the device's copy over: edits its own account never got are asked about first.
  if (other && store.hasPending()) {
    await store.sync();
    if (store.hasPending()) {
      return confirmDialog({
        title: t("switchAccountTitle"),
        body: t("switchAccountBody"),
        confirmLabel: t("switchAccount"),
        cancelLabel: t("stayInAccount"),
        onConfirm: () => openAccount(account, sub),
        // The session the server just made for the other account is not left open.
        onCancel: () => signOut(account.token).catch(() => {}),
      });
    }
  }
  openAccount(account, sub);
}

function openAccount({ token, googleSub, email }, sub) {
  ui.fresh = null;
  let switched = false;
  if (settings.sub && settings.sub !== sub) {
    if (googleSub && settings.sub === googleSub) store.rename(`account:${googleSub}`, `account:${sub}`);
    else {
      switched = true;
      forgetHolder();
      // Another person's passphrase must not seal this account's data.
      saveSecret(PASS_KEY, "");
    }
  }
  settings.sub = sub;
  saveSettings();
  saveSecret(SESSION_KEY, token);
  saveSecret(EMAIL_KEY, email);
  if (switched) tellTabs();
  forgetAccountInfo();
  paintSettings();
  if (!secret(PASS_KEY)) $("#passphrase").focus();
  store.sync();
}

async function onCredential({ credential }) {
  try {
    const { sub, email = "" } = claims(credential);
    await startAccount({ googleSub: sub, ...(await signIn(credential)), email });
  } catch (err) {
    showStatus("error", { code: "errSignIn", message: describe(err) });
  }
}

// Closing the browser's passkey sheet is not an error.
const dismissed = (err) => err.name === "NotAllowedError" || err.name === "AbortError";

async function passkeyAccount(ceremony) {
  try {
    await startAccount({ ...(await ceremony()), email: "" });
  } catch (err) {
    if (!dismissed(err)) showStatus("error", { code: "errSignIn", message: describe(err) });
  }
}

const inAccount = () => settings.mode === "account" && Boolean(secret(SESSION_KEY));
const sharing = () => data().share ?? null;
const shareUrl = () => `${new URL("share.html", location.href).href}#${ui.links.share}.${sharing().key}`;
// The time stamp is left out, so an unchanged feed reads the same.
const feedSource = () => toIcs(data(), new Date(0));
const feedBody = () => new TextEncoder().encode(toIcs(data()));
const remindTimes = () => reminderTimes(activeHabits(), { tasks: data().tasks, nudge: settings.nudge });
// The zone is sent with the times, so a device that moved to another one sends them again.
const remindSource = () => JSON.stringify([remindTimes(), Intl.DateTimeFormat().resolvedOptions().timeZone]);

function shareText({ ids, name }) {
  return rememberAll("share", JSON.stringify([ids, name]), () => {
    const shown = activeHabits().filter((h) => ids.includes(h.id));
    const factsFor = (hs) => factsOf().filter((f) => hs.some((h) => h.id === f.habit.id));
    return JSON.stringify(sharedProgress(data(), shown, today(), name ?? "", (h) => rateOf(h, 30), (hs) => monthlyRates(data(), factsFor(hs), today())));
  });
}

// A link is brought up to date only while it is still published: a 404 means another device took it down.
async function refreshLink(kind, body, same) {
  try {
    await updateLink(kind, secret(SESSION_KEY), await body);
    return true;
  } catch (err) {
    if (err.status !== 404) throw err;
    if (same()) delete ui.links[kind];
    return false;
  }
}

async function sendChanged(kind, source, send, same) {
  if (ui.sent[kind] === source) return;
  await send();
  if (same()) ui.sent[kind] = source;
}

// Turning reminders on may subscribe this browser after a sign-out elsewhere already ended its pushes.
async function sendReminders(same) {
  await setDeviceReminders(secret(SESSION_KEY), remindTimes());
  if (!same() && !settings.remind) await dropPush();
}

// After each sync what is published follows the data, sent only when what it is made from changed.
async function refreshPublished() {
  if (!inAccount()) return;
  const same = sameHolder();
  try {
    await loadAccountInfo();
    if (!same()) return;
    const share = ui.links.share && sharing();
    const text = share && shareText(share);
    const steps = [
      ui.links.feed && sendChanged("feed", feedSource(), () => refreshLink("feed", feedBody(), same), same),
      share && sendChanged("share", `${share.key}:${text}`, () => refreshLink("share", sealWithKey(text, share.key), same), same),
      settings.remind && canRemind() && pushAllowed() && sendChanged("remind", remindSource(), () => sendReminders(same), same),
    ];
    const failed = (await Promise.allSettled(steps)).find((step) => step.status === "rejected");
    if (failed) throw failed.reason;
  } catch (err) {
    if (!same()) return;
    if (err.code === "errSignedOut") return endSession();
    ui.accountNote = describe(err);
  }
  repaintAccountOptions();
}

// A repaint would drop what is being typed in the options, so it waits until focus leaves them.
let optionsStale = false;
function repaintAccountOptions() {
  if ($("#settings").hidden) return;
  if ($("#accountOptions").contains(document.activeElement)) optionsStale = true;
  else paintAccountOptions();
}

const lockAccountOptions = () => document.querySelectorAll("#accountActions button, #accountOptions :is(input, button), #recoveryBox :is(input, button), #deleteAccountActions :is(input, button)").forEach((node) => (node.disabled = true));

// Counts the times the device changed hands. What an action learned before one must not be kept after it.
let holders = 0;
function sameHolder() {
  const at = holders;
  const mark = read(local, HOLDER_KEY);
  return () => at === holders && mark === read(local, HOLDER_KEY);
}

// Written last, so a tab that hears of it finds everything else already changed.
const tellTabs = () => write(local, HOLDER_KEY, crypto.randomUUID());

// Drops what this tab shows or still offers of the account the device had.
function forgetHolder() {
  holders++;
  // An Undo still on offer would put that account's data back.
  hideToast();
  Object.assign(ui, { confirm: null, fresh: null, accountNote: "", history: null, rekeying: false, recovering: false, recoveryCode: "" });
  $("#passphrase").value = "";
  forgetAccountInfo();
}

// Another tab signed out or opened another account, so this one lets go of the old one too.
function followHolder() {
  forgetHolder();
  for (const key of SECRET_KEYS) write(session, key, null);
  reloadSettings();
  $("#remember").checked = settings.remember;
  $("#passphrase").value = secret(PASS_KEY);
  paintSettings();
  store.sync();
}

// Runs something from the account options, then repaints with what it said or how it failed.
// Its controls wait meanwhile: a second change would be built on what the first has not saved yet.
async function accountAction(action) {
  if (ui.busy) return;
  const same = sameHolder();
  ui.busy = true;
  ui.accountNote = "";
  lockAccountOptions();
  try {
    const said = (await action(same)) ?? "";
    if (same()) ui.accountNote = said;
  } catch (err) {
    if (same() && err.code === "errSignedOut") endSession();
    if (same() && err.code === "errFreshSignIn") {
      ui.busy = false;
      return askFresh(() => accountAction(action));
    }
    if (same() && !dismissed(err)) ui.accountNote = err.name === "OperationError" ? t("errRecovery") : describe(err);
  }
  ui.busy = false;
  paintSettings();
}

// Only turning sharing on publishes a link; a change updates one still published, so a device behind cannot
// bring back a link taken down elsewhere.
async function setShare(share, same, { create = false } = {}) {
  const text = shareText(share);
  const body = await sealWithKey(text, share.key);
  if (!same()) return;
  if (create) {
    const { token } = await publishLink("share", secret(SESSION_KEY), body);
    if (!same()) return;
    ui.links.share = token;
  } else if (!(await refreshLink("share", body, same)) || !same()) return;
  ui.sent.share = `${share.key}:${text}`;
  store.commit({ t: "share", share });
}

const onIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// Where reminders stand on this device: "on", "off", or what is in their way.
export function remindState() {
  if (!canRemind()) return onIos() && navigator.standalone !== true ? "install" : "unsupported";
  if (!inAccount()) return "account";
  if (globalThis.Notification?.permission === "denied") return "blocked";
  return settings.remind ? "on" : "off";
}

// Both give what there is to say about it, such as why it failed.
export async function setRemind(on) {
  await accountAction((same) => TOGGLES.remind(on, same));
  return ui.accountNote;
}

export function setNudge(time) {
  settings.nudge = time || undefined;
  saveSettings();
  return setRemind(true);
}

const TOGGLES = {
  feed: async (on, same) => {
    if (on) {
      const { token } = await publishLink("feed", secret(SESSION_KEY), feedBody());
      if (!same()) return;
      ui.links.feed = token;
      ui.sent.feed = feedSource();
    } else {
      await removeLink("feed", secret(SESSION_KEY));
      if (!same()) return;
      delete ui.links.feed;
    }
  },
  share: async (on, same) => {
    if (on) return setShare(sharing() ?? { key: newKey(), ids: activeHabits().map((h) => h.id), name: "" }, same, { create: true });
    await removeLink("share", secret(SESSION_KEY));
    if (!same()) return;
    delete ui.links.share;
    store.commit({ t: "share", share: null });
  },
  remind: async (on, same) => {
    if (on) await sendReminders(same);
    else await stopDeviceReminders(secret(SESSION_KEY));
    if (!same()) return;
    ui.sent.remind = on ? remindSource() : undefined;
    settings.remind = on;
    saveSettings();
    tellWorker();
  },
};

// A sync with nothing new never decrypts, so the passphrase is checked against the data before it gets a key:
// a mistyped one would replace the good key.
async function makeRecovery(same) {
  await store.sync();
  if (ui.status.state !== "synced") return t("recoveryNeedsSync");
  if (!store.hasFile()) return t("recoveryNeedsSync");
  if (!(await store.opens())) return t("errPassphrase");
  if (!same()) return;
  const code = newRecoveryCode();
  await saveRecovery(secret(SESSION_KEY), await wrap(secret(PASS_KEY), code));
  if (same()) ui.recoveryCode = formatCode(code);
}

// The server cannot say whether a key exists, so making one always asks.
function askRecovery() {
  confirmDialog({
    title: t("recoveryReplaceTitle"),
    body: t("recoveryReplaceBody"),
    confirmLabel: t("newRecovery"),
    cancelLabel: t("cancel"),
    danger: false,
    onConfirm: () => accountAction(makeRecovery),
  });
}

// The key is shown once, so it stays up until dismissed, whatever the account options go on to say.
function paintRecoveryCode() {
  const box = $("#recoveryCode");
  const code = ui.recoveryCode;
  box.hidden = !code;
  if (!code) return box.replaceChildren();
  const dismiss = () => {
    ui.recoveryCode = "";
    paintRecoveryCode();
  };
  box.replaceChildren(
    el("p", { class: "hint", role: "status", textContent: t("recoveryMade", { code }) }),
    el("div", { class: "row" }, [
      navigator.clipboard ? textButton(t("copy"), () => navigator.clipboard.writeText(code).then(() => toast(t("copied")), () => {}), { small: true }) : null,
      textButton(t("dismiss"), dismiss, { small: true }),
    ]),
  );
}

async function useRecovery(code, same) {
  let sealed;
  try {
    sealed = await readRecovery(secret(SESSION_KEY));
  } catch (err) {
    if (err.status === 404) return t("noRecovery");
    throw err;
  }
  const passphrase = await unwrap(sealed, cleanCode(code));
  if (!same()) return;
  $("#passphrase").value = passphrase;
  saveSecret(PASS_KEY, passphrase);
  ui.recovering = false;
  store.sync();
  return t("recovered");
}

async function addPasskey(same) {
  await createPasskey(secret(SESSION_KEY));
  if (!same()) return;
  ui.passkeys = { ...ui.passkeys, count: ui.passkeys.count + 1 };
  return t("passkeyAdded");
}

async function dropPasskeys(same) {
  const before = ui.passkeys.count;
  const left = await removePasskeys(secret(SESSION_KEY));
  if (!same()) return;
  ui.passkeys = { ...ui.passkeys, ...left };
  return t("passkeysRemoved", { count: before - ui.passkeys.count });
}

function paintPasskeyButtons() {
  const fresh = Boolean(ui.fresh) && inAccount();
  $("#passkeyButtons").hidden = (inAccount() && !fresh) || settings.mode !== "account" || (!fresh && !window.PublicKeyCredential);
  const cancel = () => {
    ui.fresh = null;
    paintSettings();
  };
  $("#passkeyButtons").replaceChildren(
    ...(window.PublicKeyCredential ? [textButton(t("passkeySignIn"), () => passkeyAccount(usePasskey), { small: true })] : []),
    fresh ? textButton(t("cancel"), cancel, { small: true }) : textButton(t("passkeyNew"), () => passkeyAccount(createPasskey), { small: true }),
  );
}

function paintAccountOptions() {
  const box = $("#accountOptions");
  optionsStale = false;
  if (!inAccount()) return box.replaceChildren();
  const hint = (text) => el("p", { class: "hint", textContent: text });
  if (!ui.links) {
    const same = sameHolder();
    loadAccountInfo().then(() => same() && paintAccountOptions(), (err) => {
      if (!same()) return;
      if (err.code === "errSignedOut") return endSession();
      if (inAccount() && !ui.links) box.replaceChildren(hint(describe(err)), textButton(t("retry"), paintAccountOptions, { small: true }));
    });
    return box.replaceChildren();
  }
  const toggle = (label, checked, onchange) => el("label", { class: "check" }, [el("input", { type: "checkbox", checked, onchange }), el("span", { textContent: label })]);
  const address = (url) => el("input", { readOnly: true, value: url, "aria-label": t("linkAddress"), onfocus: (e) => e.target.select() });
  const publish = (kind) => (e) => accountAction((same) => TOGGLES[kind](e.target.checked, same));
  // A passkey-only account keeps the passkey it is signed in with.
  const { count, google } = ui.passkeys;
  const share = ui.links.share && sharing();
  const rows = [
    el("div", { class: "row" }, [
      window.PublicKeyCredential ? textButton(t("addPasskey"), () => accountAction(addPasskey), { small: true }) : null,
      count > (google ? 0 : 1) ? textButton(t(google ? "removePasskeys" : "removeOtherPasskeys"), () => accountAction(dropPasskeys), { small: true }) : null,
      textButton(t("newRecovery"), askRecovery, { small: true }),
      textButton(t("changePassphrase"), () => {
        ui.rekeying = !ui.rekeying;
        paintAccountOptions();
      }, { small: true }),
      textButton(t("earlierCopies"), () => (ui.history ? ((ui.history = null), paintAccountOptions()) : accountAction(loadHistory)), { small: true }),
    ]),
    ...(ui.rekeying ? [passphraseChange()] : []),
    ...(ui.history ? historyRows() : []),
    toggle(t("feedToggle"), Boolean(ui.links.feed), publish("feed")),
    ...(ui.links.feed ? [address(feedUrl(ui.links.feed)), hint(t("feedHint"))] : []),
    toggle(t("shareToggle"), Boolean(share), publish("share")),
  ];
  if (share) {
    // Built on the share as it is now: the one painted may be a change behind.
    const reshare = (change) => accountAction(async (same) => {
      const now = sharing();
      if (now) await setShare({ ...now, ...change(now) }, same);
    });
    const name = el("input", {
      value: share.name ?? "",
      maxLength: 60,
      placeholder: t("shareName"),
      "aria-label": t("shareName"),
      onchange: () => reshare(() => ({ name: name.value.trim() })),
    });
    const pick = (id, shown) => reshare((now) => ({ ids: shown ? [...now.ids.filter((x) => x !== id), id] : now.ids.filter((x) => x !== id) }));
    rows.push(address(shareUrl()), hint(t("shareHint")), name, el("div", { class: "row" }, activeHabits().map((h) => toggle(habitName(h), share.ids.includes(h.id), (e) => pick(h.id, e.target.checked)))));
  }
  // Blocked in the browser, nothing arrives whatever was chosen here.
  const blocked = globalThis.Notification?.permission === "denied";
  if (canRemind()) rows.push(toggle(t("remindToggle"), Boolean(settings.remind) && !blocked, publish("remind")), hint(t("remindHint")), ...(blocked ? [hint(t("remindBlocked"))] : []));
  if (canRemind() && settings.remind && !blocked) {
    const nudge = el("input", {
      type: "time",
      value: settings.nudge ?? "",
      onchange: () => setNudge(nudge.value),
    });
    rows.push(labelled(t("nudgeLabel"), nudge), hint(t("nudgeHint")));
  }
  if (ui.accountNote) rows.push(el("p", { class: "hint", role: "status", textContent: ui.accountNote }));
  box.replaceChildren(...rows);
  if (ui.busy) lockAccountOptions();
}

function passphraseChange() {
  const input = el("input", { type: "password", autocomplete: "new-password", placeholder: t("newPassphrase"), "aria-label": t("newPassphrase") });
  const change = () =>
    accountAction(async (same) => {
      await store.rekey(input.value);
      if (!same()) return;
      saveSecret(PASS_KEY, input.value);
      $("#passphrase").value = input.value;
      ui.rekeying = false;
      return t("passphraseChanged");
    });
  const weak = el("p", { class: "hint", role: "status", textContent: t("passphraseWeak"), hidden: true });
  input.oninput = () => {
    weak.hidden = !weakPassphrase(input.value);
  };
  return el("div", {}, [el("div", { class: "row" }, [input, el("button", { type: "button", class: "btn", textContent: t("changePassphrase"), onclick: change })]), weak]);
}

async function loadHistory(same) {
  const history = await listHistory(secret(SESSION_KEY));
  if (same()) ui.history = history;
}

// The copies the server kept from before later saves, each a way back from a change that went wrong.
function historyRows() {
  if (!ui.history.length) return [el("p", { class: "hint", textContent: t("noEarlierCopies") })];
  const when = (ms) => formatter(Intl.DateTimeFormat, { dateStyle: "medium", timeStyle: "short" }).format(ms);
  const ask = (copy) =>
    confirmDialog({
      title: t("restoreCopyTitle"),
      body: t("restoreCopyBody", { date: when(copy.savedAt) }),
      confirmLabel: t("restore"),
      cancelLabel: t("cancel"),
      onConfirm: () => accountAction((same) => restoreCopy(copy.version, same)),
    });
  return [
    el("p", { class: "hint", textContent: t("earlierCopiesHint") }),
    el("div", { class: "row" }, ui.history.map((copy) => textButton(`${when(copy.savedAt)} · ${num(Math.ceil(copy.size / 1024))} KB`, () => ask(copy), { small: true }))),
  ];
}

// Like undoing an import: the data is emptied and filled with the copy, as edits that sync and can be undone.
async function restoreCopy(version, same) {
  const { bytes } = await readHistory(secret(SESSION_KEY), version);
  const old = await store.read(bytes).catch((err) => {
    throw err.name === "OperationError" ? Object.assign(new Error("Wrong passphrase"), { code: "errPassphrase" }) : err;
  });
  if (!same()) return;
  const before = structuredClone(data());
  const put = (copy) => {
    commitAll([{ t: "erase" }, { t: "import", data: copy }]);
    store.sync();
  };
  put(old);
  ui.history = null;
  toast(t("copyRestored"), { action: t("undo"), onAction: () => put(before) });
}

function paintRecovery() {
  const code = el("input", { placeholder: t("recoveryCode"), "aria-label": t("recoveryCode"), autocomplete: "off", spellcheck: false });
  $("#recoveryBox").hidden = !inAccount();
  $("#recoveryBox").replaceChildren(
    ...(ui.recovering
      ? [code, el("button", { type: "button", class: "btn", textContent: t("recover"), onclick: () => accountAction((same) => useRecovery(code.value, same)) })]
      : [textButton(t("forgot"), () => {
        ui.recovering = true;
        paintSettings();
      }, { small: true })]),
  );
}

// Keeps the account's controls waiting while a sign-out or a deletion is on its way.
async function whileLocked(run) {
  ui.busy = true;
  lockAccountOptions();
  try {
    return await run();
  } finally {
    ui.busy = false;
    paintSettings();
  }
}

async function signOutAccount({ discard = false } = {}) {
  if (ui.busy) return;
  const same = sameHolder();
  if (store.hasPending() && !discard) {
    await whileLocked(() => store.sync());
    if (!same()) return;
    if (store.hasPending()) return setConfirm("signOut", paintSettings);
  }
  const token = secret(SESSION_KEY);
  // Reminders belong to this browser, so they stop with the session, even when the server cannot be told.
  await whileLocked(async () => {
    try {
      if (token && settings.remind && canRemind()) await stopDeviceReminders(token);
    } catch {
      /* the subscription still ends below */
    }
  });
  // Another tab may have signed out first, and someone else may be in by now.
  if (!same()) return;
  dropPush();
  clearDevice();
  if (token) signOut(token).catch(() => {});
}

// Leaves nothing of the account on this device: data, passphrase, email and sign-in.
function clearDevice() {
  forgetHolder();
  store.reset().then((removed) => removed || toast(t("errWipe")));
  for (const key of SECRET_KEYS) saveSecret(key, "");
  settings.remind = false;
  settings.sub = "";
  saveSettings();
  tellTabs();
  paintSettings();
  store.sync();
}

async function removeAccount() {
  if (ui.busy) return;
  const same = sameHolder();
  try {
    await whileLocked(() => deleteAccount(secret(SESSION_KEY)));
  } catch (err) {
    if (!same()) return;
    return err.code === "errFreshSignIn" ? askFresh(removeAccount) : showStatus("error", err);
  }
  if (!same()) return;
  clearDevice();
}

// Synced like any edit, so the account and other devices are emptied too; settings and sign-in stay.
function eraseData() {
  const before = structuredClone(data());
  undoable(t("dataErased"), [{ t: "erase" }], () => store.commit({ t: "import", data: before }));
  paintSettings();
}

// Typing the passphrase, or a word when there is none, arms the button.
function guardedConfirm(label, run) {
  const passphrase = secret(PASS_KEY);
  const word = t("confirmWord");
  const matches = () => (passphrase ? input.value === passphrase : input.value.trim().toLowerCase() === word);
  const [go, cancel] = confirmButtons(label, run, paintSettings);
  go.disabled = true;
  const prompt = passphrase ? t("typePassphrase") : t("typeWord", { word });
  const input = el("input", {
    type: passphrase ? "password" : "text",
    class: "unit-input confirm-input",
    // Password managers ignore "off" and could fill the passphrase in, skipping the point of typing it.
    autocomplete: "new-password",
    spellcheck: false,
    oninput: () => {
      go.disabled = !matches();
    },
    onkeydown: (e) => {
      if (e.key === "Escape") cancel.click();
      if (e.key === "Enter" && matches()) go.click();
    },
  });
  queueMicrotask(() => input.focus());
  return [el("label", { class: "confirm-label" }, [el("span", { class: "hint", textContent: prompt }), input]), go, cancel];
}

function paintDangerZone(signedIn) {
  const action = (key, label, confirmLabel, run) =>
    ui.confirm === key ? guardedConfirm(confirmLabel, run) : [textButton(label, () => setConfirm(key, paintSettings), { danger: true })];
  $("#eraseActions").replaceChildren(...action("erase", t("eraseData"), t("eraseConfirm"), eraseData));
  $("#deleteAccountBlock").hidden = !signedIn;
  $("#deleteAccountActions").replaceChildren(...(signedIn ? action("deleteAccount", t("deleteAccount"), t("deleteAccountConfirm"), removeAccount) : []));
}

export function paintSettings() {
  const mode = settings.mode;
  const signedIn = Boolean(secret(SESSION_KEY));
  const email = secret(EMAIL_KEY);
  paintPasskeyButtons();
  paintAccountOptions();
  paintRecoveryCode();
  paintRecovery();
  $("#syncMode").value = mode;
  $("#noneHint").hidden = mode !== "none";
  $("#accountBlock").hidden = mode !== "account";
  $("#passphraseBlock").hidden = mode === "none";
  $("#accountHint").hidden = signedIn;
  const fresh = Boolean(ui.fresh) && signedIn;
  $("#freshHint").hidden = !fresh;
  $("#googleButton").hidden = signedIn && !fresh;
  // An account's data stays on the device after its session ends, so Sign out stays reachable.
  $("#signedIn").hidden = !settings.sub;
  $("#signedInAs").textContent = email ? t(signedIn ? "signedInAs" : "sessionEnded", { email }) : t(signedIn ? "signedInPasskey" : "accountOnDevice");
  $("#accountActions").replaceChildren(
    ...(ui.confirm === "signOut"
      ? confirmButtons(t("signOutDiscard"), () => signOutAccount({ discard: true }), paintSettings)
      : [el("button", { type: "button", class: "btn", textContent: t("signOut"), disabled: ui.busy, onclick: () => signOutAccount() })]),
  );
  paintDangerZone(signedIn);
  if (ui.busy) lockAccountOptions();
  // Google's script loads only once someone looks at the sign-in, not on every visit.
  if (mode === "account" && (!signedIn || fresh) && !$("#settings").hidden) renderGoogleButton();
}

// Whoever gets the encrypted file can try passphrases against it without limit, so a short one is warned about.
const STRONG_PASSPHRASE = 16;
const weakPassphrase = (text) => text.length > 0 && (text.length < STRONG_PASSPHRASE || new Set(text).size < 8);

export function initSettings() {
  const passphrase = $("#passphrase");
  const remember = $("#remember");
  passphrase.value = secret(PASS_KEY);
  passphrase.addEventListener("input", () => {
    $("#passphraseWeak").hidden = !weakPassphrase(passphrase.value);
  });
  remember.checked = settings.remember;
  window.addEventListener("storage", (e) => e.key === HOLDER_KEY && followHolder());

  $("#syncMode").addEventListener("change", (e) => {
    settings.mode = e.target.value;
    ui.confirm = null;
    ui.fresh = null;
    if (settings.mode !== "account") stopReminding();
    saveSettings();
    paintSettings();
    store.sync();
  });
  // Saved once typing ends: a save in the middle could seal new data with half a passphrase.
  passphrase.addEventListener("change", () => saveSecret(PASS_KEY, passphrase.value));
  remember.addEventListener("change", () => {
    settings.remember = remember.checked;
    saveSettings();
    for (const key of SECRET_KEYS) saveSecret(key, secret(key));
  });
  passphrase.addEventListener("change", () => store.sync());
  const reveal = $("#showPassphrase");
  reveal.addEventListener("click", () => {
    const show = passphrase.type === "password";
    passphrase.type = show ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(show));
  });
  $("#accountOptions").addEventListener("focusout", (e) => {
    if (optionsStale && !ui.busy && !e.currentTarget.contains(e.relatedTarget)) paintAccountOptions();
  });
  $("#syncNow").addEventListener("click", () => store.sync());
  $("#forget").addEventListener("click", () => {
    passphrase.value = "";
    saveSecret(PASS_KEY, "");
    store.sync();
  });
  $("#exportData").addEventListener("click", exportData);
  $("#exportMetrics").addEventListener("click", exportMetrics);
  $("#calendarFile").addEventListener("click", () => download(new Blob([toIcs(data())], { type: "text/calendar" }), "habit-tracker.ics"));
  const picker = $("#importFile");
  $("#importData").addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => {
    const [file] = picker.files;
    picker.value = "";
    if (file) importData(file);
  });
  initInstall();

  paintSettings();
  // An account that cannot sync yet opens on its settings, unless the address asked for a view.
  if (settings.mode !== "none" && !config().ready && !location.hash) history.replaceState(null, "", "#settings");
}

// Only browsers that fire beforeinstallprompt can install from a button; the rest use their own menu.
function initInstall() {
  const button = $("#installApp");
  let prompt = null;
  // iOS installs from the Share sheet only, and sends reminders to the installed app only.
  $("#installHint").hidden = !onIos() || navigator.standalone === true;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event;
    button.hidden = false;
  });
  window.addEventListener("appinstalled", () => (button.hidden = true));
  button.addEventListener("click", async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice;
    prompt = null;
    button.hidden = true;
  });
}
