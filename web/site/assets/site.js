// StyleLift — website behaviour, shared by every page: nav, menus, reveal on scroll, counters, tabs, copy buttons,
// the live demo (paste a URL), the contact form (opens the visitor's email app) and the store links.
document.documentElement.classList.add("js");

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const ready = (fn) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn) : fn());
  ready(() => {
    // the Chrome Web Store address, one place (the server fills data-store); until it exists the buttons go to Get started
    const store = document.documentElement.dataset.store;
    if (store && /^https:\/\//.test(store)) for (const a of $$("[data-store-link]")) { a.href = store; a.target = "_blank"; a.rel = "noopener"; }

    for (const y of $$("[data-year]")) y.textContent = String(new Date().getFullYear());

    // nav: solid once scrolled, the current section marked, the "More" menu and the phone menu
    const nav = $("#nav");
    const onScroll = () => nav && nav.classList.toggle("scrolled", scrollY > 12);
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
    const page = document.body.dataset.page;
    for (const a of $$("[data-nav]")) if (a.dataset.nav === page) a.setAttribute("aria-current", "page");
    const more = $(".nav-more"), moreBtn = more && $("button", more);
    if (more && moreBtn) {
      const set = (open) => { more.classList.toggle("open", open); moreBtn.setAttribute("aria-expanded", String(open)); };
      moreBtn.addEventListener("click", (e) => { e.stopPropagation(); set(!more.classList.contains("open")); });
      document.addEventListener("click", (e) => { if (!more.contains(e.target)) set(false); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
    }
    const burger = $(".nav-burger"), mm = $("#mobile-menu");
    if (burger && mm) {
      burger.addEventListener("click", () => { const open = mm.hidden; mm.hidden = !open; burger.setAttribute("aria-expanded", String(open)); });
      for (const a of $$("a", mm)) a.addEventListener("click", () => { mm.hidden = true; burger.setAttribute("aria-expanded", "false"); });
    }

    // reveal on scroll (staggered by data-stagger on a parent)
    const items = $$("[data-reveal]");
    for (const g of $$("[data-stagger]")) $$(":scope > [data-reveal]", g).forEach((el, i) => el.style.setProperty("--d", `${i * Number(g.dataset.stagger || 0.08)}s`));
    if (calm || !("IntersectionObserver" in window)) items.forEach((el) => el.classList.add("in"));
    else {
      const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
      items.forEach((el) => io.observe(el));
    }
    // the footer wordmark rises in when any of it shows (it sits at the very bottom of the page)
    const wm = $(".wordmark");
    if (wm) {
      if (calm || !("IntersectionObserver" in window)) wm.classList.add("in");
      else { const wo = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { wm.classList.add("in"); wo.disconnect(); } }); wo.observe(wm); }
    }

    // counters: count up once, when seen
    const counters = $$("[data-count]");
    const run = (el) => {
      const to = Number(el.dataset.count), dec = (el.dataset.count.split(".")[1] || "").length, t0 = performance.now(), dur = 1400;
      const step = (t) => { const p = Math.min(1, (t - t0) / dur), v = to * (1 - Math.pow(1 - p, 3)); el.textContent = v.toFixed(dec); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    };
    if (calm || !("IntersectionObserver" in window)) counters.forEach((el) => (el.textContent = el.dataset.count));
    else {
      const co = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { run(e.target); co.unobserve(e.target); } }, { threshold: 0.4 });
      counters.forEach((el) => co.observe(el));
    }

    // tabs: [role=tablist] buttons with aria-controls ([data-own] runs itself: exports.js)
    for (const list of $$("[role=tablist]:not([data-own])")) {
      const tabs = $$("[role=tab]", list);
      const pick = (tab, focus) => {
        for (const t of tabs) {
          const on = t === tab; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1;
          const p = document.getElementById(t.getAttribute("aria-controls"));
          if (!p) continue;
          p.hidden = !on;
          // a tab's recording plays from the start when it's shown (unless the visitor asked for less motion)
          for (const v of $$("video", p)) { if (on && !calm) { v.currentTime = 0; v.play().catch(() => {}); } else v.pause(); if (calm) v.controls = true; }
        }
        if (focus) tab.focus();
      };
      tabs.forEach((t, i) => {
        t.addEventListener("click", () => pick(t));
        t.addEventListener("keydown", (e) => { const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0; if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length], true); } });
      });
    }

    // plans: the yearly switch on a card changes that card's price (not data-year: that's this year, in the footer)
    for (const sw of $$(".yearly")) sw.addEventListener("click", () => {
      const on = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(on));
      for (const el of $$("[data-monthly]", sw.closest(".plan"))) el.textContent = on ? el.dataset.yearly : el.dataset.monthly;
    });

    // copy buttons: the <pre> right after (or inside the same .copy-wrap)
    for (const b of $$(".copy-btn, [data-copy]")) b.addEventListener("click", async () => {
      const box = b.closest(".copy-wrap, .code"), pre = box && (box.querySelector("[role=tabpanel]:not([hidden]) pre") || box.querySelector("pre"));
      if (!pre) return;
      const lines = [...pre.querySelectorAll(".l")]; // numbered windows: line by line, so blank lines are kept
      const text = lines.length ? lines.map((l) => l.textContent.trimEnd()).join("\n") : pre.innerText.trim();
      try { await navigator.clipboard.writeText(text); const t = b.innerHTML; b.textContent = "Copied"; setTimeout(() => (b.innerHTML = t), 1400); } catch {}
    });

    // the film: visitors who asked for less motion get it paused, with controls
    for (const v of $$("video[data-film]")) if (calm) { v.removeAttribute("autoplay"); v.pause(); v.controls = true; }

    // pictures that may not exist yet (artwork still to come): shown once loaded, otherwise the drawn version stays
    for (const img of $$("img[data-optional]")) {
      const ok = () => { img.classList.add("ok"); img.parentElement?.classList.add("has-img"); };
      const gone = () => img.remove();
      if (img.complete) (img.naturalWidth ? ok : gone)();
      else { img.addEventListener("load", ok, { once: true }); img.addEventListener("error", gone, { once: true }); }
    }

    // "Try it free" goes to the paste box and puts the cursor in it
    const tryInput = $("#try input");
    if (tryInput) for (const a of $$('a[href="/#try"], a[href="#try"]')) a.addEventListener("click", (e) => {
      e.preventDefault();
      $("#try-it")?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
      setTimeout(() => tryInput.focus({ preventScroll: true }), calm ? 0 : 500);
    });

    // the live demo: paste a URL → captured in a cloud browser → preview + download
    for (const form of $$("form[data-try]")) {
      const input = $("input", form), go = $("button[type=submit]", form), box = document.getElementById(form.dataset.try);
      if (!box) continue;
      const st = $(".status", box), fr = $(".preview-frame", box), pv = $("iframe", box), stats = $(".result-stats", box), title = $("[data-title]", box);
      const say = (html, busy) => { st.innerHTML = (busy ? '<span class="spin"></span>' : "") + "<span>" + html + "</span>"; };
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        let url = input.value.trim();
        if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
        box.classList.add("on"); fr.hidden = true; stats.hidden = true; go.disabled = true;
        say("Starting…", true);
        try {
          const r = await fetch("/api/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
          let j = {};
          try { j = await r.json(); } catch {}
          if (!r.ok) throw new Error(j.error || "The live demo isn't available here — add StyleLift to Chrome instead.");
          for (;;) {
            await new Promise((res) => setTimeout(res, 1500));
            const s = await (await fetch("/api/job/" + j.id)).json();
            if (s.state === "failed") throw new Error(s.error || "The capture didn't finish.");
            if (s.state !== "done") { say(esc(s.message || "Working…"), true); continue; }
            say("✓ " + esc(s.message));
            pv.src = "/preview/" + j.id; fr.hidden = false;
            if (title) title.textContent = s.stats.title || url;
            stats.innerHTML = `<span class="chip plain">${s.stats.images} pictures</span><span class="chip plain">${s.stats.reveals} entrances</span><span class="chip plain">${s.stats.scroll} scroll effects</span><span class="chip plain">${s.stats.motions} recorded motions</span><span class="grow"></span><a class="btn light sm" href="/download/${j.id}">Download HTML</a><a class="btn primary sm" href="/get-started" data-store-link>Edit and export to React</a>`;
            stats.hidden = false;
            break;
          }
        } catch (err) {
          say('<span class="err">' + esc(err.message || err) + "</span>");
        } finally {
          go.disabled = false;
        }
      });
    }

    // contact: no server needed — the message opens in the visitor's own email app
    for (const form of $$("form[data-mailto]")) form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(form), topic = f.get("topic") || "Hello";
      const body = `${f.get("message") || ""}\n\n— ${f.get("name") || ""}${f.get("site") ? `\nSite: ${f.get("site")}` : ""}`;
      location.href = `mailto:${form.dataset.mailto}?subject=${encodeURIComponent(`[StyleLift] ${topic}`)}&body=${encodeURIComponent(body)}`;
      const ok = $(".form-ok", form); if (ok) ok.hidden = false;
    });
  });
})();
