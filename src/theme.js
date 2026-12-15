// A classic script in the head, so a theme picked in Settings applies before the first paint.

// A meta policy cannot forbid framing, so a page shown inside another hides itself and asks for the whole tab.
if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  try {
    window.top.location = window.self.location.href;
  } catch {
    /* a sandboxed frame: stays hidden */
  }
}

const THEME_KEY = "ht.theme";
const BARS = { light: "#f6f7f8", dark: "#1d2024" };

const device = window.matchMedia?.("(prefers-color-scheme: dark)");
let picked = null;

// The stylesheet reads one attribute, so the dark colours are written once.
function setTheme(theme) {
  const root = document.documentElement;
  picked = theme === "light" || theme === "dark" ? theme : null;
  root.dataset.scheme = picked ?? (device?.matches ? "dark" : "light");
  const [light, dark] = document.querySelectorAll('meta[name="theme-color"]');
  if (light) light.content = BARS[theme === "dark" ? "dark" : "light"];
  if (dark) dark.content = BARS[theme === "light" ? "light" : "dark"];
}

device?.addEventListener("change", () => setTheme(picked));

try {
  setTheme(localStorage.getItem(THEME_KEY));
} catch {
  setTheme(null);
}
