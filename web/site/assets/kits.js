// The kits gallery: previews that play on hover (or when scrolled into view on a phone), the filter chips, downloads
// that need a free account or Pro (asked for with the account's token, then fetched from a short-lived link), the
// design system's tabs and the copy buttons.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const tokenKey = "stylelift-web-token";
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const touch = matchMedia("(hover: none)").matches;
  const track = (name, props) => { try { window.posthog?.capture?.(name, props); } catch { /* analytics off */ } };

  // ── previews ──
  const play = (card, on) => {
    const v = $("video", card);
    if (!v || still) return;
    if (on) {
      if (!v.src) v.src = v.dataset.src;
      v.play().then(() => card.classList.add("playing")).catch(() => {});
    } else {
      card.classList.remove("playing");
      v.pause();
    }
  };
  for (const card of $$(".kit-card")) {
    if (!$("video", card)) continue;
    card.addEventListener("pointerenter", () => play(card, true));
    card.addEventListener("pointerleave", () => play(card, false));
    card.addEventListener("focus", () => play(card, true));
    card.addEventListener("blur", () => play(card, false));
  }
  if (touch && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { for (const e of es) play(e.target, e.intersectionRatio > 0.6); }, { threshold: [0, 0.6, 1] });
    $$(".kit-card").forEach((c) => $("video", c) && io.observe(c));
  }

  // ── filters ──
  const chips = $$(".kf");
  for (const chip of chips) {
    chip.addEventListener("click", () => {
      const f = chip.dataset.f;
      for (const c of chips) { c.classList.toggle("on", c === chip); c.setAttribute("aria-pressed", String(c === chip)); }
      for (const card of $$("#kits-grid > .kit-card")) {
        const show = f === "all" || card.dataset.kind === "all" || (f.startsWith("cat:") ? card.dataset.cat === f.slice(4) : card.dataset.kind === f);
        card.hidden = !show;
      }
    });
  }

  // ── "Extracted and made by StyleLift": the steps come in when it's seen ──
  const made = $(".kit-made");
  if (made) {
    if ("IntersectionObserver" in window && !still) {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { made.classList.add("in"); io.disconnect(); } }, { threshold: 0.25 });
      io.observe(made);
      setTimeout(() => made.classList.add("in"), 2500); // (never left hidden, whatever the observer does)
    } else made.classList.add("in");
  }

  // ── downloads ──
  const slug = location.pathname.split("/")[2] || "";
  const need = $("#kit-need");
  const ask = (html) => {
    if (!need) return;
    need.innerHTML = html;
    need.hidden = false;
    need.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
  };
  const signInLink = `/account?next=${encodeURIComponent("/kits/" + slug)}`;
  const askSignIn = () => ask(`<span><b>Sign in to download it.</b> It's free: your email and a six digit code, no password.</span><a class="btn primary sm" href="${signInLink}">Sign in free</a>`);
  const askPro = () => ask(`<span><b>This file comes with StyleLift Pro.</b> Pro also lifts your own sites into React, Next.js, WordPress and Figma.</span><a class="btn primary sm" href="/pricing">See Pro</a>`);
  for (const a of $$(".kd-get")) {
    a.addEventListener("click", async (e) => {
      const access = a.dataset.access;
      track("kit_download", { kit: slug, file: a.closest(".kd-file")?.dataset.kind || "", access });
      if (access === "free") return; // a plain link
      e.preventDefault();
      const token = sessionStorage.getItem(tokenKey) || "";
      if (!token) return askSignIn();
      a.classList.add("busy");
      try {
        const r = await fetch(`/api/kits/${encodeURIComponent(slug)}/files/${encodeURIComponent(a.dataset.file)}/link`, { method: "POST", headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
        const data = await r.json().catch(() => ({}));
        if (r.status === 401) { sessionStorage.removeItem(tokenKey); return askSignIn(); }
        if (r.status === 402) return askPro();
        if (!r.ok || !data.url) throw new Error(data.error || "That download didn't start. Try again.");
        location.assign(data.url);
      } catch (err) {
        ask(`<span>${String(err instanceof Error ? err.message : err).replace(/</g, "&lt;")}</span>`);
      } finally {
        a.classList.remove("busy");
      }
    });
  }
  // back from signing in, or sent here by a download link: say what to do next
  const q = new URLSearchParams(location.search);
  if (q.get("signed") === "1" && need) ask(`<span><b>You're signed in.</b> Every free file is yours: press Download on the one you want.</span>`);
  else if (q.get("need") === "signin") askSignIn();
  else if (q.get("need") === "pro") askPro();

  // ── copy ──
  const copy = async (text, btn) => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    const label = btn.querySelector("span");
    btn.classList.add("copied");
    if (label) { const was = label.textContent; label.textContent = "Copied"; setTimeout(() => { label.textContent = was; btn.classList.remove("copied"); }, 1400); }
    else setTimeout(() => btn.classList.remove("copied"), 1400);
  };
  for (const b of $$("[data-copy-text]")) b.addEventListener("click", () => copy(b.dataset.copyText, b));
  for (const b of $$("[data-copy-next]")) b.addEventListener("click", () => { const pre = b.closest(".kw-card")?.querySelector("pre"); if (pre) { copy(pre.textContent, b); track("kit_copy", { kit: slug, what: "prompt" }); } });

  // ── the design system's tabs ──
  const tabs = $$(".kds-tabs [role=tab]");
  for (const t of tabs) {
    t.addEventListener("click", () => {
      for (const o of tabs) o.setAttribute("aria-selected", String(o === t));
      for (const p of $$(".kds-pane")) p.hidden = p.dataset.pane !== t.dataset.tab;
    });
  }
  const copyTab = $("[data-copy-tab]");
  if (copyTab) copyTab.addEventListener("click", () => {
    const pane = $$(".kds-pane").find((p) => !p.hidden);
    if (pane) { copy(pane.textContent, copyTab); track("kit_copy", { kit: slug, what: $(".kds-tabs [aria-selected=true]")?.dataset.tab || "" }); }
  });
})();
