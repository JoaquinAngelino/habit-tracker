// A classic script in the head, so a theme picked in Settings applies before the first paint.
const THEME_KEY = "ht.theme";
const BARS = { light: "#f6f7f8", dark: "#1d2024" };

function setTheme(theme) {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.dataset.theme = theme;
  else delete root.dataset.theme;
  const [light, dark] = document.querySelectorAll('meta[name="theme-color"]');
  if (light) light.content = BARS[theme === "dark" ? "dark" : "light"];
  if (dark) dark.content = BARS[theme === "light" ? "light" : "dark"];
}

try {
  setTheme(localStorage.getItem(THEME_KEY));
} catch {
  /* storage blocked: the device's theme */
}
