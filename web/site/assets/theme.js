// StyleLift website: light or dark, chosen before the page draws (so it never flashes the wrong colours).
// The visitor's own choice (the sun and moon button) is kept in this browser; without one, the system setting decides
// and is followed when it changes. Loaded in <head> without defer; site.js wires the button.
(() => {
  const root = document.documentElement;
  const KEY = "sl-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const saved = () => { try { const v = localStorage.getItem(KEY); return v === "dark" || v === "light" ? v : null; } catch { return null; } };
  const apply = (theme) => {
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#0a0b0f" : "#f5f6f8";
    document.dispatchEvent(new CustomEvent("sl-theme", { detail: theme }));
  };
  apply(saved() || (system.matches ? "dark" : "light"));
  system.addEventListener("change", (e) => { if (!saved()) apply(e.matches ? "dark" : "light"); });
  window.slTheme = {
    get: () => root.dataset.theme,
    set: (theme) => { try { localStorage.setItem(KEY, theme); } catch {} apply(theme); },
  };
})();
