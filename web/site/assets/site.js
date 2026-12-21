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

    // a partner's link (?ref=<code>, on any page): the visit is counted for the partner, and this browser remembers the
    // code for 60 days (only once the server knows it), so the partner gets the credit when the visitor signs up or
    // subscribes (billing.js). The address bar is left without it.
    try {
      const here = new URL(location.href), code = (here.searchParams.get("ref") || "").trim().toLowerCase();
      if (code) {
        here.searchParams.delete("ref");
        history.replaceState(history.state, "", here.pathname + here.search + here.hash);
        if (/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(code)) {
          fetch("/api/partners/click", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), keepalive: true })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.ok) localStorage.setItem("sl-ref", JSON.stringify({ code, at: Date.now() })); })
            .catch(() => {});
        }
      }
    } catch { /* a partner link must never break the page */ }

    // light or dark (theme.js chose before the page drew): the sun and moon button switches, and the choice is kept
    for (const b of $$("[data-theme-toggle]")) {
      const root = document.documentElement;
      const sync = () => b.setAttribute("aria-pressed", String(root.dataset.theme === "dark"));
      sync();
      document.addEventListener("sl-theme", sync);
      b.addEventListener("click", () => {
        if (!window.slTheme) return;
        root.classList.add("theme-switch");
        window.slTheme.set(root.dataset.theme === "dark" ? "light" : "dark");
        requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switch")));
      });
    }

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
    // the hero's headline: "Turn a … into …" stays, the words in its two slots turn (one at a time where they can),
    // so it reads as four whole sentences. Runs while the headline is on screen and the tab is seen. Only transform,
    // opacity and a slot's width move; with reduced motion the words only fade, slower, and nothing slides.
    const swapH = $(".swap-h");
    if (swapH && "IntersectionObserver" in window && Element.prototype.animate) {
      const slot = { from: $('[data-sw="from"]', swapH), to: $('[data-sw="to"]', swapH) };
      const SENTENCES = [["website", "clean code"], ["Figma design", "clean code"], ["Figma design", "a website"], ["website", "a Figma design"]];
      const HOLD = calm ? 4200 : 2600, MOVE = calm ? 500 : 640, EASE = "cubic-bezier(.65, 0, .25, 1)";
      const word = (s) => $(".sw-w:not(.out)", s);
      const fit = () => { for (const s of [slot.from, slot.to]) { s.style.transition = "none"; s.style.width = word(s).getBoundingClientRect().width + "px"; } };
      const turn = (s, text, delay) => {
        for (const old of $$(".out", s)) old.remove();
        const cur = word(s);
        if (!cur || cur.textContent === text) return;
        const next = cur.cloneNode(false);
        next.textContent = text;
        const from = s.getBoundingClientRect().width;
        cur.classList.add("out");
        s.appendChild(next);
        const to = next.getBoundingClientRect().width;
        s.style.transition = "none";
        s.style.width = from + "px";
        void s.offsetWidth;
        s.style.transition = calm ? "none" : `width ${MOVE}ms ${EASE} ${delay}ms`;
        s.style.width = to + "px";
        const opts = { duration: MOVE, delay, easing: EASE, fill: "both" };
        const away = calm ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: "translateY(0)", opacity: 1, filter: "blur(0px)" }, { transform: "translateY(-.42em)", opacity: 0, filter: "blur(4px)" }];
        const into = calm ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: "translateY(.42em)", opacity: 0, filter: "blur(4px)" }, { transform: "translateY(0)", opacity: 1, filter: "blur(0px)" }];
        cur.animate(away, calm ? { ...opts, duration: MOVE / 2 } : opts).finished.then(() => cur.remove(), () => cur.remove());
        next.animate(into, calm ? { ...opts, delay: delay + MOVE / 2, duration: MOVE / 2 } : opts);
      };
      let i = 0, timer = 0, seen = false;
      const step = () => {
        i = (i + 1) % SENTENCES.length;
        const [a, b] = SENTENCES[i];
        const both = word(slot.from).textContent !== a && word(slot.to).textContent !== b;
        turn(slot.from, a, 0);
        turn(slot.to, b, both ? 140 : 0);
        timer = setTimeout(step, HOLD + MOVE);
      };
      const run = () => { clearTimeout(timer); if (seen && !document.hidden) timer = setTimeout(step, HOLD); };
      new IntersectionObserver((es) => { seen = es.some((e) => e.isIntersecting); run(); }).observe(swapH);
      document.addEventListener("visibilitychange", run);
      document.fonts?.ready.then(fit);
      fit();
      addEventListener("resize", fit, { passive: true });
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

    // plans: Monthly or Yearly changes every price and its note (not data-year: that's this year, in the footer)
    for (const group of $$(".billing")) {
      const buttons = $$("button", group);
      const set = (yearly) => {
        for (const b of buttons) b.setAttribute("aria-checked", String((b.dataset.bill === "yearly") === yearly));
        const plans = group.nextElementSibling;
        for (const el of $$("[data-monthly]", plans || document)) el.textContent = yearly ? el.dataset.yearly : el.dataset.monthly;
        for (const a of $$("[data-checkout-plan]", plans || document)) {
          const target = new URL("/account", location.origin);
          target.searchParams.set("plan", a.dataset.checkoutPlan);
          target.searchParams.set("interval", yearly ? "annual" : "monthly");
          a.href = target.pathname + target.search;
        }
        group.classList.toggle("yearly-on", yearly);
      };
      for (const b of buttons) b.addEventListener("click", () => set(b.dataset.bill === "yearly"));
      group.addEventListener("keydown", (e) => { if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) { e.preventDefault(); const y = group.classList.contains("yearly-on"); set(!y); buttons[y ? 0 : 1].focus(); } });
    }

    // Display an estimated local-currency equivalent; NGN uses Paystack and other currencies use Stripe when available.
    const priceEls = $$('[data-price-monthly][data-price-yearly]');
    const currencySelect = $("#price-currency"), currencyNote = $("#price-currency-note"), currencyTools = window.StyleLiftCurrency;
    if (priceEls.length && currencySelect && currencyTools) {
      for (const [code, label] of currencyTools.currencies) {
        const option = document.createElement("option");
        option.value = code;
        option.textContent = `${code} · ${label}`;
        currencySelect.append(option);
      }
      // the visitor's choice, or "auto": the server shows their country's currency (dollars if it can't tell)
      currencySelect.value = currencyTools.chosen();
      let currencyRun = 0;
      const countryName = (code) => { try { return new Intl.DisplayNames([navigator.language || "en"], { type: "region" }).of(code) || code; } catch { return code; } };
      const applyCurrency = async (currency) => {
        const run = ++currencyRun;
        try {
          const result = await currencyTools.prices(currency);
          if (run !== currencyRun) return;
          currencySelect.value = result.currency;
          // whole amounts without cents ($7, not $7.00)
          const fmt = (amount) => new Intl.NumberFormat(navigator.language || "en", { style: "currency", currencyDisplay: "narrowSymbol", currency: result.currency, ...(Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(amount);
          for (const el of $$("[data-price-free]")) el.textContent = fmt(0);
          for (const el of priceEls) {
            const monthly = result.prices[el.dataset.priceMonthly], annual = result.prices[el.dataset.priceYearly];
            if (!Number.isFinite(monthly) || !Number.isFinite(annual)) continue;
            el.dataset.monthly = `${result.approximate ? "≈ " : ""}${fmt(monthly)}`;
            el.dataset.yearly = `${result.approximate ? "≈ " : ""}${fmt(annual)}`;
            const yearly = el.closest(".plans")?.previousElementSibling?.classList.contains("yearly-on");
            el.textContent = yearly ? el.dataset.yearly : el.dataset.monthly;
            const note = el.closest(".plan")?.querySelector(`[data-price-note="${el.dataset.priceMonthly.split("-")[0]}"]`);
            if (note) {
              note.dataset.monthly = `Yearly billing: ${result.approximate ? "≈ " : ""}${fmt(annual)} (2 months free)`;
              note.dataset.yearly = `${result.approximate ? "≈ " : ""}${fmt(annual / 10)} per month, billed yearly`;
              note.textContent = yearly ? note.dataset.yearly : note.dataset.monthly;
            }
          }
          if (currencyNote) {
            const where = currency === "auto" && result.country ? `Shown in ${result.currency} for ${countryName(result.country)}. ` : "";
            currencyNote.textContent = where + (result.currency === "NGN" ? "Naira checkout uses Paystack."
              : result.approximate ? `Approximate ${result.currency} prices at a daily reference rate. Checkout uses Stripe in ${result.currency} when available.`
              : "Checkout uses Stripe.");
          }
        } catch {
          // a currency with no rate right now: dollars, which need none (not saved, so their choice comes back)
          if (currency !== "USD") void applyCurrency("USD");
          if (currencyNote) currencyNote.textContent = "Local conversion is unavailable right now, so prices are in US dollars.";
        }
      };
      void applyCurrency(currencyTools.get());
      currencySelect.addEventListener("change", () => {
        currencyTools.set(currencySelect.value);
        void applyCurrency(currencySelect.value);
      });
    }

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

    // "Try it free" goes to the paste box (in the hero) and puts the cursor in it
    const tryInput = $("#try input");
    if (tryInput) for (const a of $$('a[href="/#try"], a[href="#try"]')) a.addEventListener("click", (e) => {
      e.preventDefault();
      $("#try")?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
      setTimeout(() => tryInput.focus({ preventScroll: true }), calm ? 0 : 500);
    });
    if (tryInput && location.hash === "#try") setTimeout(() => tryInput.focus({ preventScroll: true }), 300);

    // the live demo: paste a URL → captured in a cloud browser → the result in a window (full screen on phones),
    // the page at its real desktop width scaled to fit, or at phone width
    for (const form of $$("form[data-try]")) {
      const input = $("input", form), go = $("button[type=submit]", form), dlg = document.getElementById(form.dataset.try);
      if (!dlg || typeof dlg.showModal !== "function") continue;
      const q = (s) => $(s, dlg);
      const prog = q(".dm-progress"), stage = q(".dm-stage"), scaler = q(".dm-scaler"), frame = q("iframe"), foot = q(".dm-foot"), views = q(".dm-views");
      const narrow = matchMedia("(max-width: 700px)");
      let run = 0, timer = 0, view = "desktop";
      const fit = () => {
        if (stage.hidden) return;
        const w = view === "phone" ? 390 : 1440, sw = stage.clientWidth, sh = stage.clientHeight - (view === "phone" && sw > 500 ? 14 : 0);
        const k = Math.min(1, sw / w);
        frame.style.width = w + "px";
        frame.style.height = Math.round(sh / k) + "px";
        scaler.style.width = w + "px";
        scaler.style.transform = `translateX(${(-w * k) / 2}px) scale(${k})`; // centred by its scaled width
        stage.classList.toggle("phone", view === "phone");
      };
      const setView = (v) => {
        view = v;
        for (const b of $$("button", views)) b.setAttribute("aria-selected", String(b.dataset.view === v));
        fit();
      };
      for (const b of $$("button", views)) b.addEventListener("click", () => setView(b.dataset.view));
      addEventListener("resize", fit);
      const close = () => { run++; clearInterval(timer); if (dlg.open) dlg.close(); };
      q("[data-close]").addEventListener("click", close);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); }); // a click outside the window
      dlg.addEventListener("close", () => { run++; clearInterval(timer); go.disabled = false; });
      q("[data-again]").addEventListener("click", () => { close(); input.select(); input.focus(); });
      const state = (status, err) => {
        q("[data-status]").textContent = status;
        q("[data-err]").hidden = !err;
        q("[data-err]").textContent = err || "";
        q("[data-again]").hidden = !err;
        q(".dm-orb").hidden = !!err;
        q(".dm-bar").hidden = !!err;
        q("[data-elapsed]").hidden = !!err;
      };
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        let url = input.value.trim();
        if (!url) { input.focus(); return; }
        if (!/^https?:\/\//i.test(url)) url = "https://" + url;
        const me = ++run;
        go.disabled = true;
        q("#dm-title").textContent = "Lifting the page";
        q("[data-url]").textContent = url.replace(/^https?:\/\//, "");
        prog.hidden = false; stage.hidden = true; foot.hidden = true; views.hidden = true;
        frame.removeAttribute("src");
        state("Starting…");
        const t0 = Date.now();
        clearInterval(timer);
        timer = setInterval(() => { q("[data-elapsed]").textContent = Math.round((Date.now() - t0) / 1000) + " s"; }, 500);
        dlg.showModal();
        try {
          const r = await fetch("/api/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
          let j = {};
          try { j = await r.json(); } catch {}
          if (!r.ok) throw new Error(j.error || "The live demo isn't available here. Add StyleLift to Chrome instead.");
          for (;;) {
            await new Promise((res) => setTimeout(res, 1500));
            if (me !== run) return; // closed, or another page asked for
            const s = await (await fetch("/api/job/" + j.id)).json();
            if (s.state === "failed") throw new Error(s.error || "The capture didn't finish.");
            if (s.state !== "done") { state(s.message || "Working…"); continue; }
            clearInterval(timer);
            q("#dm-title").textContent = s.stats.title || "Your page";
            q("[data-download]").href = "/download/" + j.id;
            q(".dm-stats").innerHTML = `<span class="chip plain">${s.stats.images} pictures</span><span class="chip plain">${s.stats.reveals} entrances</span><span class="chip plain">${s.stats.scroll} scroll effects</span><span class="chip plain">${s.stats.motions} recorded motions</span>`;
            prog.hidden = true; stage.hidden = false; foot.hidden = false; views.hidden = false;
            frame.src = "/preview/" + j.id;
            setView(narrow.matches ? "phone" : "desktop");
            break;
          }
        } catch (err) {
          if (me === run) { clearInterval(timer); state("That didn't work", err.message || String(err)); }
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
