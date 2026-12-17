import { $, toast } from "./ui.js";
import { addDays } from "./lib.js";
import { VERSION } from "./version.js";
import { local, read, write } from "./storage.js";
import { t, setLanguage, startLanguage, applyTranslations, LANG_KEY } from "./i18n.js";
import { onRender, onStatus, TIMER_KEY, PROGRESS_TAB_KEY, PROGRESS_TABS, today, ui, loadTimer, store, formatters, fmtDay, route, currentView } from "./shared.js";
import { tasksView } from "./tasks.js";
import { timerLabel, todayView } from "./today.js";
import { progressView } from "./progress.js";
import { habitsView } from "./habits.js";
import { initAlerts, paintAlerts } from "./alerts.js";
import { paintStatus, showStatus, tellWorker, tellWorkerSoon, paintSettings, initSettings } from "./settings.js";

onRender(render);
onStatus(showStatus);

const THEME_KEY = "ht.theme";

// A repaint while a press is under way swaps the pressed control for a new one, and the press is lost.
// Held until released, or for PRESS_MS at most, in case the release never reaches the page.
const PRESS_MS = 3000;
let pressAt = 0;
let repaintWaiting = false;
const pressing = () => pressAt > 0 && performance.now() - pressAt < PRESS_MS;
function flushRepaint() {
  if (!repaintWaiting || pressing()) return;
  repaintWaiting = false;
  render();
}
document.addEventListener("pointerdown", () => {
  pressAt = performance.now();
  setTimeout(flushRepaint, PRESS_MS + 1);
}, true);
const released = () => setTimeout(() => {
  pressAt = 0;
  flushRepaint();
});
document.addEventListener("pointerup", released, true);
document.addEventListener("pointercancel", released, true);
// The field that last saved, and its value then: a repaint it causes keeps the saved value.
let changed = null;
document.addEventListener("change", (e) => {
  changed = [e.target, e.target.value];
  // A pick in a select's list may end the press without a pointerup reaching the page.
  if (e.target.tagName === "SELECT") pressAt = 0;
}, true);

// A repaint can swap the field being typed in, and the new one then fires no change event when left.
for (const type of ["change", "focusout"]) {
  // Focus also leaves the button that adds an item, before its name is typed.
  document.addEventListener(type, (e) => e.target.matches?.("input, textarea, select") && store.settle());
}

const TYPED = new Set(["text", "search", "number", "date", "time", "email", "url", "tel", "password"]);
const typedValue = (node) => (node?.tagName === "TEXTAREA" || (node?.tagName === "INPUT" && TYPED.has(node.type)) ? node.value : null);

function render() {
  if (pressing()) {
    repaintWaiting = true;
    return;
  }
  repaintWaiting = false;
  tellWorkerSoon();
  paintAlerts();
  const view = currentView();
  if (view === "progress" && PROGRESS_TABS.includes(route()[1]) && ui.progressTab !== route()[1]) {
    ui.progressTab = route()[1];
    write(local, PROGRESS_TAB_KEY, ui.progressTab);
  }
  for (const tab of document.querySelectorAll(".tab")) {
    if (tab.getAttribute("href") === `#${view}`) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  $("#today").textContent = fmtDay(today(), { weekday: "long", month: "long", day: "numeric" });

  // Settings are painted on the way in only: repainting while open would drop what is being typed there.
  const inSettings = view === "settings";
  $("#view").hidden = inSettings;
  $("#settings").hidden = !inSettings;
  const entering = inSettings && ui.shown !== "settings";
  ui.shown = view;
  if (inSettings) {
    ui.popped = null;
    if (entering) paintSettings();
    return;
  }

  const active = document.activeElement;
  const jump = Boolean(ui.focus);
  const focus = ui.focus ?? active?.dataset?.focusKey;
  // What is being typed in a field that saves only when left; the repaint would put the saved value back.
  const saved = changed?.[0] === active && changed[1] === active.value;
  const half = active?.value === "" && (active.type === "date" || active.type === "time");
  const typed = jump || saved || half ? null : typedValue(active);
  let selection = null;
  if (!jump && active?.selectionStart != null) selection = [active.selectionStart, active.selectionEnd];
  ui.focus = null;

  const builders = { today: todayView, tasks: tasksView, progress: progressView, habits: habitsView };
  $("#view").replaceChildren(...builders[view]().filter(Boolean));
  $("#view").removeAttribute("aria-busy");
  ui.popped = null;
  for (const wrap of document.querySelectorAll(".heatmap-wrap")) wrap.scrollLeft = wrap.scrollWidth;

  const node = focus && document.querySelector(`[data-focus-key="${CSS.escape(focus)}"]`);
  if (node) {
    if (typed != null && typedValue(node) != null && node.value !== typed) {
      node.value = typed;
      // A value set here fires no change event, so leaving the field saves it.
      node.addEventListener("blur", () => node.dispatchEvent(new Event("change")), { once: true });
    }
    node.focus({ preventScroll: !jump });
    try {
      if (selection) node.setSelectionRange(...selection);
    } catch {
      /* number and date inputs have no selection */
    }
  }
  const opened = ui.reveal && document.querySelector(`[data-id="${CSS.escape(ui.reveal)}"]`);
  ui.reveal = null;
  // "nearest" would leave a form taller than the screen open at its middle.
  const box = opened?.getBoundingClientRect();
  if (box && (box.top < $(".topbar").offsetHeight || box.bottom > innerHeight)) opened.scrollIntoView({ block: "start" });
}

function changeLanguage(lang) {
  write(local, LANG_KEY, setLanguage(lang));
  tellWorker();
  formatters.clear();
  applyTranslations();
  paintSettings();
  render();
  paintStatus();
}

// A new day moves Today along, unless an earlier day was being looked at.
function rollOver() {
  if (ui.day === ui.lastSeenDay) ui.day = today();
  ui.lastSeenDay = today();
}

// Arrow keys step through the days on Today, unless focus is somewhere they already mean something.
function stepDays(e) {
  if (currentView() !== "today" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  if (e.target.closest?.("input, select, textarea, [contenteditable], [role=group]")) return;
  const now = today();
  if (e.key === "ArrowLeft") ui.day = addDays(ui.day, -1);
  else if (e.key === "ArrowRight" && ui.day < now) ui.day = addDays(ui.day, 1);
  else return;
  e.preventDefault();
  render();
}

$("#appVersion").textContent = `v${VERSION}`;
$("#language").value = startLanguage(read(local, LANG_KEY));
tellWorker();
$("#language").addEventListener("change", (e) => changeLanguage(e.target.value));
// theme.js applies it on load, before the first paint.
$("#theme").value = read(local, THEME_KEY) || "";
$("#theme").addEventListener("change", (e) => {
  write(local, THEME_KEY, e.target.value);
  globalThis.setTheme?.(e.target.value);
});
applyTranslations();
initSettings();
initAlerts();
document.addEventListener("keydown", stepDays);
window.addEventListener("hashchange", () => {
  ui.confirm = null;
  if (currentView() !== "habits") {
    ui.returnTo = null;
    ui.reorder = false;
  }
  // An item opened from elsewhere has been brought into view.
  const revealing = ui.reveal;
  render();
  if (!revealing) window.scrollTo(0, 0);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") {
    if (store.hasPending()) store.sync();
    return;
  }
  rollOver();
  render();
  store.refresh();
});
// A timer started or stopped in another tab.
window.addEventListener("storage", (e) => {
  if (e.key !== TIMER_KEY) return;
  ui.timer = loadTimer();
  render();
});
setInterval(() => {
  if (ui.lastSeenDay !== today()) {
    rollOver();
    render();
  }
  const node = ui.timer && document.querySelector("[data-timer]");
  if (node) node.textContent = timerLabel();
}, 1000);
if (navigator.serviceWorker) {
  // The first worker taking a fresh page is not an update.
  const updating = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updating) toast(t("updateReady"), { action: t("reload"), onAction: () => location.reload() });
  });
  navigator.serviceWorker.register("sw.js").catch(() => {});
  // An app left open for days would otherwise not look for a new version.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
}
paintStatus();
await store.ready();
ui.storeReady = true;
render();
store.sync();
