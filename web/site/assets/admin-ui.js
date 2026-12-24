// StyleLift admin: what every tab shares. Icons from the sprite the server puts in the page, one tooltip for the whole
// screen (anything with data-tip, on hover and on keyboard focus), the "Updated" pill and the refresh button's busy
// state, light and dark (the website's own setting, theme.js), and the phone menu. Loaded before the other admin
// scripts, which use it as window.SLAdmin.
(() => {
  const NS = "http://www.w3.org/2000/svg";
  /** A Lucide icon from the page's sprite (16 px, in the text colour). */
  const icon = (name, cls = "") => {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", `i${cls ? ` ${cls}` : ""}`);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(NS, "use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };

  // ── one tooltip: dark, 12 px, above its element and inside the window; gone on scroll, Escape or when left ──
  const tip = document.createElement("div");
  Object.assign(tip, { className: "tip", id: "sl-tip", hidden: true });
  tip.setAttribute("role", "tooltip");
  let owner = null;
  const place = () => {
    if (!owner?.isConnected) return hide();
    const r = owner.getBoundingClientRect(), t = tip.getBoundingClientRect();
    const x = Math.max(8, Math.min(r.left + r.width / 2 - t.width / 2, innerWidth - t.width - 8));
    const y = r.top - t.height - 8 >= 8 ? r.top - t.height - 8 : r.bottom + 8;
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  const show = (el) => {
    const text = el.getAttribute("data-tip");
    if (!text) return;
    if (owner && owner !== el) owner.removeAttribute("aria-describedby");
    owner = el;
    tip.textContent = text;
    tip.hidden = false;
    el.setAttribute("aria-describedby", "sl-tip");
    place();
  };
  function hide() {
    owner?.removeAttribute("aria-describedby");
    owner = null;
    tip.hidden = true;
  }
  document.addEventListener("pointerover", (e) => {
    const el = e.target instanceof Element ? e.target.closest("[data-tip]") : null;
    if (el) { if (el !== owner) show(el); } else if (owner) hide();
  });
  document.addEventListener("focusin", (e) => { const el = e.target instanceof Element ? e.target.closest("[data-tip]") : null; if (el) show(el); });
  document.addEventListener("focusout", () => hide());
  addEventListener("scroll", () => hide(), true);
  addEventListener("resize", () => hide());

  /** A small (i) button whose tooltip explains the thing beside it: the words live there, not on the screen. */
  const info = (text, label = "What this is") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "info";
    b.setAttribute("data-tip", text);
    b.setAttribute("aria-label", label);
    b.append(icon("info"));
    return b;
  };

  // ── when the numbers on screen last came from the server ──
  let at = 0;
  const ago = (t) => {
    const s = Math.max(0, Math.round((Date.now() - (typeof t === "number" ? t : Date.parse(t))) / 1000));
    return s < 45 ? "just now" : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
  };
  const paint = () => {
    const el = document.getElementById("updated");
    if (el) el.querySelector("span").textContent = at ? `Updated ${ago(at)}` : "Loading";
  };
  setInterval(paint, 30000);
  /** The tab's data is loading (true: the refresh button turns, what's on screen dims) or arrived (false). */
  const busy = (on, failed = false) => {
    document.getElementById("refresh")?.classList.toggle("spin", on);
    document.querySelector(".view:not([hidden])")?.classList.toggle("stale", on && at > 0);
    if (!on && !failed) at = Date.now();
    const note = document.getElementById("page-error");
    if (note) note.hidden = !failed;
    paint();
  };
  /** One note for the whole page when a refresh failed (the last numbers stay on screen under it). */
  const failed = (message) => {
    const note = document.getElementById("page-error");
    if (note) { note.querySelector("span").textContent = message; note.hidden = false; }
    busy(false, true);
  };

  /** Table rows the size of the real ones while the first load is on its way. */
  const skeleton = (tbody, cols, rows = 6) => {
    tbody.replaceChildren(...Array.from({ length: rows }, () => {
      const tr = document.createElement("tr");
      tr.className = "sk-row";
      for (let i = 0; i < cols; i++) { const td = document.createElement("td"); td.append(Object.assign(document.createElement("span"), { className: "sk" })); tr.append(td); }
      return tr;
    }));
  };

  document.addEventListener("DOMContentLoaded", () => {
    document.body.append(tip);
    // light and dark: the website's setting (sl-theme), so both follow one choice
    document.getElementById("theme")?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      window.slTheme?.set(next);
    });
    // phones: the sections open as a grid from the Menu button; closed by a choice, Escape or a tap outside
    const menu = document.getElementById("menu"), nav = document.getElementById("nav");
    const close = () => { nav?.classList.remove("open"); menu?.setAttribute("aria-expanded", "false"); };
    menu?.addEventListener("click", (e) => { e.stopPropagation(); const open = !nav.classList.contains("open"); nav.classList.toggle("open", open); menu.setAttribute("aria-expanded", String(open)); });
    nav?.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest(".tab")) close(); });
    document.addEventListener("click", (e) => { if (nav?.classList.contains("open") && e.target instanceof Node && !nav.contains(e.target)) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { hide(); close(); } });
  });

  window.SLAdmin = { icon, info, ago, busy, failed, skeleton, hideTip: hide };
})();
