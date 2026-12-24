// The partner dashboard (/partners), in the same shell as /admin (site/app.html, admin.css, admin-ui.js). Sign in with
// the partner's email (a one-time code; the same browser tab token as /account), then three sections: Overview (the
// numbers, the link and the last 30 days), Referrals (the people they brought, emails masked) and Payouts. Everything
// comes from GET /api/partners/me (partners.mjs) and is put on the page as text, never as markup. What each number
// counts is in its tooltip, so the screen stays numbers and names.
(() => {
  const UI = window.SLAdmin;
  const $ = (s) => document.querySelector(s);
  const app = $("#dashboard"), signin = $("#signin"), box = $("#signin-box");
  if (!app || !signin || !UI) return;
  const tokenKey = "stylelift-web-token";
  let token = sessionStorage.getItem(tokenKey) || "";
  let step = "email", email = "", busy = false, config = { email: false }, data = null;

  /** An element: h("td", { className: "r", "data-tip": "…", on: { click } }, ...children). Text stays text. */
  const h = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "className") n.className = v;
      else if (k === "on") for (const [e, f] of Object.entries(v)) n.addEventListener(e, f);
      else if (k === "style") n.setAttribute("style", v);
      else if (!k.includes("-") && k in n) n[k] = v;
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false && c !== "") n.append(c instanceof Node ? c : String(c));
    return n;
  };
  // ($150, as the deal is written: the same sign whatever the browser's region)
  const usd = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
  const day = (iso, year = true) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) : "");
  const count = (n) => Number(n || 0).toLocaleString();
  const plural = (n, one, many = one + "s") => `${count(n)} ${n === 1 ? one : many}`;
  /** A share as a compact fact ("12% of visitors"), left out on a base too small to mean anything. */
  const share = (n, of, what) => (of >= 5 ? `${Math.round((100 * n) / of)}% of ${what}` : "");
  async function api(path, body) {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || `Request failed (${r.status}).`), { status: r.status, code: out.code, data: out });
    return out;
  }
  /** Copy a link or code: a button with a label (the main one), or a small icon button. It says "Copied" for a moment. */
  const copyButton = (text, label, main = false) => {
    const b = main
      ? h("button", { type: "button", className: "refresh" }, UI.icon("copy"), h("span", {}, label))
      : h("button", { type: "button", className: "icon-btn", "aria-label": label, "data-tip": "Copy" }, UI.icon("copy"));
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); }
      catch { prompt("Copy this:", text); return; }
      b.replaceChildren(UI.icon("check"), ...(main ? [h("span", {}, "Copied")] : []));
      if (!main) { b.setAttribute("data-tip", "Copied"); UI.hideTip(); }
      setTimeout(() => { b.replaceChildren(UI.icon("copy"), ...(main ? [h("span", {}, label)] : [])); if (!main) b.setAttribute("data-tip", "Copy"); }, 1600);
    });
    return b;
  };

  // ── signing in: a code by email ──
  const brand = () => h("div", { className: "brand" }, h("img", { src: "/assets/mark.png", alt: "", width: 32, height: 32 }), h("b", {}, "StyleLift"), h("small", {}, "Partners"));
  function showSignIn(message = "", bad = false) {
    app.hidden = true;
    signin.hidden = false;
    document.title = "Partner sign in | StyleLift";
    const status = h("p", { className: `note${bad ? " bad" : ""}`, role: "status" }, message);
    const parts = [brand(), h("h2", {}, step === "code" ? "Check your email" : "Partner sign in")];
    if (message) parts.push(status);
    if (!config.email) { parts.push(h("p", { className: "note bad" }, "Email sign-in isn't available right now. Please try again later.")); box.replaceChildren(...parts); return; }
    const form = h("form", { className: "login-form", noValidate: true });
    // the code: six boxes over one real input (code-field.js); a plain field if that script is missing
    const CodeField = step === "code" ? window.StyleLiftCodeField : null;
    const code = CodeField ? CodeField({ id: "partner-code", onComplete: () => form.requestSubmit() }) : null;
    const input = code ? code.input : h("input");
    input.required = true;
    if (step === "code") Object.assign(input, { id: "partner-code", inputMode: "numeric", autocomplete: "one-time-code" }, code ? {} : { maxLength: 6, placeholder: "6-digit code" });
    else Object.assign(input, { id: "partner-email", type: "email", autocomplete: "email", placeholder: "you@example.com", value: email });
    const go = h("button", { type: "submit", className: "refresh", disabled: busy }, busy ? "Please wait…" : step === "code" ? "Verify and sign in" : "Email me a code");
    const actions = h("div", { className: "login-acts" }, go,
      step === "code" ? h("button", { type: "button", className: "ghost", on: { click: () => { step = "email"; showSignIn(); } } }, "Use another email") : null);
    form.append(h("label", { className: "field", htmlFor: input.id }, h("span", {}, step === "code" ? "6-digit code" : "Partner email")), code ? code.el : input, actions);
    const say = (text, isBad) => { Object.assign(status, { className: `note${isBad ? " bad" : ""}`, textContent: text }); if (!status.isConnected) box.insertBefore(status, form); };
    if (step === "code" && CodeField) {
      form.append(CodeField.resendLine(async () => {
        try { await api("/api/auth/start", { email }); say(`New code sent to ${email}. It works for 10 minutes.`); }
        catch (err) { say(err.message, true); throw err; }
      }));
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      if (step === "code" && input.value.trim().length < 6) { say("Enter all 6 digits of the code from your email.", true); input.focus(); return; }
      busy = true;
      try {
        if (step === "email") {
          email = input.value.trim();
          await api("/api/auth/start", { email });
          step = "code";
          busy = false;
          showSignIn(`Code sent to ${email}. It works for 10 minutes.`);
        } else {
          go.textContent = "Checking…";
          go.disabled = true;
          const r = await api("/api/auth/verify", { email, code: input.value.trim() });
          token = String(r.token || "");
          sessionStorage.setItem(tokenKey, token);
          step = "email";
          busy = false;
          showApp();
          skeleton();
          await load();
        }
      } catch (err) {
        busy = false;
        if (err.code === "expired") step = "email";
        showSignIn(err.message, true);
      }
    });
    parts.push(form);
    box.replaceChildren(...parts);
    input.focus({ preventScroll: true });
  }
  async function signOut(quiet = false) {
    try { await api("/api/auth/signout", {}); } catch { /* signed out here either way */ }
    token = "";
    data = null;
    step = "email";
    sessionStorage.removeItem(tokenKey);
    showSignIn(quiet ? "" : "You've signed out.");
  }
  function showNotPartner(who) {
    app.hidden = true;
    signin.hidden = false;
    box.replaceChildren(brand(), h("h2", {}, "No partner dashboard here"),
      h("p", { className: "note" }, `${who} isn't set up as a StyleLift partner. If you partner with us under another email, use that one.`),
      h("div", { className: "login-acts" }, h("button", { type: "button", className: "refresh", on: { click: () => void signOut(true) } }, "Use another email")));
  }

  // ── the sections ──
  const views = { overview: $("#view-overview"), referrals: $("#view-referrals"), payouts: $("#view-payouts") };
  const TITLES = { overview: "Overview", referrals: "Referrals", payouts: "Payouts" };
  const sections = document.querySelectorAll(".tab[data-tab]");
  function go(name, remember = true) {
    if (!TITLES[name]) name = "overview";
    for (const b of sections) b.setAttribute("aria-pressed", String(b.dataset.tab === name));
    for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
    $("#title").textContent = TITLES[name];
    if (!app.hidden) document.title = `${TITLES[name]} · Partner dashboard | StyleLift`;
    if (remember) history.replaceState(null, "", name === "overview" ? location.pathname : `#${name}`);
    UI.hideTip();
  }
  for (const b of sections) b.addEventListener("click", () => go(b.dataset.tab));
  const showApp = () => {
    signin.hidden = true;
    app.hidden = false;
    document.title = `${$("#title").textContent} · Partner dashboard | StyleLift`;
  };

  const tile = (label, icon, value, fact, tip, money = false) => h("div", { className: `kpi${money ? " money" : ""}`, "data-tip": tip },
    h("div", { className: "lab" }, h("span", {}, label), h("span", { className: "sq" }, UI.icon(icon))), h("strong", { title: value }, value), h("small", {}, fact || ""));
  /** Every section's shape while the first load is on its way. */
  function skeleton() {
    const blank = () => h("div", { className: "kpi" }, h("div", { className: "lab" }, h("span", {}, h("span", { className: "sk" }))), h("strong", {}, h("span", { className: "sk" })), h("small", {}));
    views.overview.replaceChildren(h("section", { className: "kpis" }, ...Array.from({ length: 6 }, blank)),
      h("div", { className: "ov-grid no-goal" },
        h("section", { className: "panel ov-link" }, h("div", { className: "pbody" }, h("span", { className: "sk line" }), h("span", { className: "sk line" }), h("span", { className: "sk line" }))),
        h("section", { className: "panel ov-chart" }, h("div", { className: "pbody" }, h("span", { className: "sk plot-sk" })))));
    const rows = h("tbody");
    UI.skeleton(rows, 4, 6);
    views.referrals.replaceChildren(h("section", { className: "panel" }, h("table", { className: "list" }, rows)));
    views.payouts.replaceChildren(h("section", { className: "kpis k3" }, blank(), blank(), blank()));
  }

  function render(d) {
    showApp();
    const p = d.partner;
    const who = $("#who");
    who.querySelector("b").textContent = p.name;
    who.querySelector("small").textContent = p.createdAt ? `Partner since ${new Date(p.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })}` : "";
    $("#nav-referrals").textContent = d.referrals.length ? count(d.referrals.length) : "";
    const note = $("#page-note");
    const paused = p.status === "paused", ended = p.status === "ended";
    note.hidden = !paused && !ended;
    note.querySelector("span").textContent = paused ? "Paused: new visitors aren't counted for now. What you've earned stays." : ended ? "This partnership has ended. Your numbers and payouts stay here." : "";
    renderOverview(d);
    renderReferrals(d);
    renderPayouts(d);
  }

  // ── overview: the numbers, the link, the goal and the last 30 days ──
  function renderOverview(d) {
    const p = d.partner, s = d.stats, paid = p.pays === "paid";
    const what = paid ? "verified subscriber" : "verified sign-up";
    const tiles = h("section", { className: "kpis", "aria-label": "Your numbers" },
      tile("Clicks", "mouse-pointer-click", count(s.clicks), plural(s.visitors, "visitor"), "Each visit through your link. Visitors counts each browser once a day; link preview bots aren't counted."),
      tile("Sign-ups", "user-plus", count(s.signups), share(s.signups, s.visitors, "visitors"), "People who made a StyleLift account with their email after coming through your link or code."),
      tile("Subscribers", "credit-card", count(s.subscribers), s.pending ? `${count(s.pending)} on hold` : s.refunded ? `${count(s.refunded)} refunded` : share(s.subscribers, s.signups, "sign-ups"), "People you referred who then paid for Pro or Team. A payment refunded in full doesn't count."),
      tile("Verified", "badge-check", s.target ? `${count(s.verified)} of ${count(s.target)}` : count(s.verified), paid ? `after a ${p.holdDays} day hold` : "one per person",
        paid ? `A subscriber whose first payment is more than ${p.holdDays} days old and wasn't refunded. This is what your deal pays for.` : "A sign-up through you, one per person. This is what your deal pays for."),
      tile("Earned", "banknote", usd(s.earned), s.pendingEarnings ? `${usd(s.pendingEarnings)} more after holds` : "",
        p.deal.type === "fixed" ? `${usd(p.deal.amount)} once you reach ${count(p.deal.target)} ${what}s.` : `${usd(p.deal.amount)} for each ${what}${p.deal.cap ? `, up to ${count(p.deal.cap)}` : ""}.`),
      tile("Owed to you", "wallet", usd(s.owed), `${usd(s.paid)} paid`, "Earned and not paid yet. We pay the way we agreed; each payment shows under Payouts.", true));

    // the link, the code and two deep links, each one copied in a click
    const linkInput = h("input", { readOnly: true, value: p.link, "aria-label": "Your link", on: { focus: (e) => e.target.select() } });
    const row = (label, value, mono) => h("li", {}, h("span", {}, label), h("code", { className: mono ? "strong" : "", title: value }, value), copyButton(value, `Copy ${label.toLowerCase()}`));
    const access = p.access ? (p.access === "team" ? "Team" : "Pro") : "";
    const linkPanel = h("section", { className: "panel ov-link" },
      h("div", { className: "panel-head" },
        h("h2", {}, "Your link", UI.info(`Anyone who opens your link is remembered for ${p.windowDays} days in that browser, so it still counts if they sign up later. People who sign up in the Chrome extension can type your code instead.`)),
        h("span", { className: "grow" }),
        h("span", { className: `deal${p.status === "active" ? "" : " off"}`, "data-tip": "Your deal" }, p.dealText)),
      h("div", { className: "pbody" },
        h("div", { className: "copy-row" }, linkInput, copyButton(p.link, "Copy link", true)),
        h("ul", { className: "links" }, row("Code", p.code, true), row("Pricing page", p.links.pricing), row("Get started", p.links.start)),
        access ? h("p", { className: "facts" }, h("span", { className: "pill manual", "data-tip": `Your account has ${access} access while we work together, so you can try everything you show.` }, `${access} access`)) : null));

    // a fixed deal: how close the target is (verified, then the part still on hold)
    let goal = null;
    if (s.target) {
      const done = Math.min(s.verified, s.target), held = Math.min(s.pending, s.target - done), left = s.target - done;
      goal = h("section", { className: "panel ov-goal" },
        h("div", { className: "panel-head" }, h("h2", {}, "Goal", UI.info(`${usd(p.deal.amount)} once ${count(s.target)} ${what}s are verified. The lighter part of the bar is still on hold.`))),
        h("div", { className: "pbody" },
          h("div", { className: "goal-num" }, h("strong", {}, `${count(done)} of ${count(s.target)}`), h("span", {}, left > 0 ? `${count(left)} to go` : "Reached")),
          h("div", { className: "goal-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(s.target), "aria-valuenow": String(done), "aria-label": `${done} of ${s.target} ${what}s` },
            h("i", { style: `width:${(done / s.target) * 100}%` }), held ? h("i", { className: "held", style: `width:${(held / s.target) * 100}%` }) : null),
          h("p", { className: "facts" }, h("span", {}, "Pays ", h("b", {}, usd(p.deal.amount))), s.pending ? h("span", {}, UI.icon("hourglass"), h("b", {}, count(s.pending)), " on hold") : null)));
    }
    views.overview.replaceChildren(tiles, h("div", { className: `ov-grid${goal ? "" : " no-goal"}` }, linkPanel, goal, chartPanel(d.series)));
  }

  // the last 30 days: visitors per day as bars, a dot under a day with a sign-up; the same numbers as a table
  let chartMode = "chart";
  const niceTop = (n) => { if (n <= 4) return 4; const p = 10 ** Math.floor(Math.log10(n)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= n); };
  function chartPanel(series) {
    const sum = (k) => series.reduce((n, x) => n + x[k], 0);
    const top = niceTop(Math.max(0, ...series.map((x) => x.visitors)));
    const bars = h("ol", { className: "bars", "aria-label": "Visitors per day" });
    for (const x of series) {
      const said = `${day(x.day, false)}: ${plural(x.visitors, "visitor")} · ${plural(x.clicks, "click")} · ${plural(x.signups, "sign-up")} · ${plural(x.subscribers, "subscriber")}`;
      bars.append(h("li", { tabIndex: 0, className: x.signups ? "signup" : "", "aria-label": said, "data-tip": said },
        h("i", { style: `height:${x.visitors ? `max(3px, ${(x.visitors / top) * 100}%)` : "0"}` })));
    }
    const chart = h("div", { className: "chart", hidden: chartMode !== "chart" },
      h("div", { className: "plot" }, h("div", { className: "axis", "aria-hidden": "true" }, h("span", {}, count(top)), h("span", {}, count(top / 2)), h("span", {}, "0")), bars,
        sum("visitors") ? null : h("p", { className: "plot-empty" }, "Visits through your link show here, day by day.")),
      h("div", { className: "dates", "aria-hidden": "true" }, h("span", {}, day(series[0].day, false)), h("span", {}, day(series[series.length - 1].day, false))),
      h("p", { className: "legend" }, h("span", {}, h("i", { className: "sw" }), "Visitors"), h("span", {}, h("i", { className: "dot" }), "A sign-up that day")));
    const rows = [...series].reverse().map((x) => h("tr", {}, h("td", {}, day(x.day, false)), ...[x.visitors, x.clicks, x.signups, x.subscribers].map((v) => h("td", { className: "r" }, count(v)))));
    const table = h("div", { className: "chart-table", hidden: chartMode !== "table" },
      h("table", { className: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Day"), ...["Visitors", "Clicks", "Sign-ups", "Subscribers"].map((t) => h("th", { className: "r" }, t)))), h("tbody", {}, rows)));
    const seg = h("div", { className: "seg", role: "group", "aria-label": "Show as" });
    for (const [mode, icon, label] of [["chart", "chart-column", "Chart"], ["table", "table-2", "Table"]]) {
      seg.append(h("button", { type: "button", "aria-pressed": String(chartMode === mode), "aria-label": label, "data-tip": label, on: { click: () => {
        chartMode = mode;
        chart.hidden = mode !== "chart";
        table.hidden = mode !== "table";
        for (const b of seg.children) b.setAttribute("aria-pressed", String(b === seg.children[mode === "chart" ? 0 : 1]));
      } } }, UI.icon(icon)));
    }
    return h("section", { className: "panel ov-chart" },
      h("div", { className: "panel-head" },
        h("h2", {}, "Last 30 days", UI.info("Visitors through your link each day. Hover a day for its clicks, sign-ups and subscribers.")),
        h("p", { className: "facts" }, h("span", {}, h("b", {}, count(sum("visitors"))), " visitors"), h("span", {}, h("b", {}, count(sum("signups"))), " sign-ups")),
        h("span", { className: "grow" }), seg),
      h("div", { className: "pbody" }, chart, table));
  }

  // ── referrals: who came through the partner (emails masked), when, how, and where each one stands ──
  const PILL = { verified: ["Verified", "active"], subscribed: ["Subscribed", "manual"], "signed-up": ["Signed up", ""], linked: ["Linked", ""], refunded: ["Refunded", "muted"], "not-counted": ["Not counted", "muted"] };
  const HELP = { linked: "Already had an account when they came; counts if they subscribe.", refunded: "Their payment was refunded in full, so it doesn't count.", "not-counted": "A repeat, or a check failed." };
  const GROUPS = [["all", "All"], ["signed-up", "Signed up"], ["subscribed", "Subscribed"], ["verified", "Verified"], ["other", "Other"]];
  const groupOf = (r) => (["signed-up", "subscribed", "verified"].includes(r.status) ? r.status : "other");
  let refFilter = "all";
  function renderReferrals(d) {
    const list = d.referrals;
    const n = (g) => (g === "all" ? list.length : list.filter((r) => groupOf(r) === g).length);
    if (refFilter !== "all" && !n(refFilter)) refFilter = "all";
    const tbody = h("tbody");
    const draw = () => {
      const shown = list.filter((r) => refFilter === "all" || groupOf(r) === refFilter);
      tbody.replaceChildren(...shown.map((r) => {
        const [label, cls] = PILL[r.status] || [r.label || r.status, ""];
        return h("tr", {},
          h("td", { className: "strong mono-cell" }, r.who),
          h("td", { className: "muted" }, day(r.at)),
          h("td", { className: "hide-sm muted" }, r.how === "code" ? "Code" : r.how === "link" ? "Link" : r.how),
          h("td", {}, h("span", { className: `pill ${cls}`.trim(), "data-tip": HELP[r.status] }, label), r.verifiesOn ? h("span", { className: "bits" }, `Verifies ${day(r.verifiesOn)}`) : null));
      }));
      if (!list.length) tbody.append(h("tr", {}, h("td", { colSpan: 4, className: "empty" }, "People you refer appear here.", h("div", {}, copyButton(d.partner.link, "Copy your link", true)))));
      else if (!shown.length) tbody.append(h("tr", {}, h("td", { colSpan: 4, className: "empty" }, "None with that status.", h("div", {}, h("button", { type: "button", className: "ghost", on: { click: () => setFilter("all") } }, "Show all")))));
    };
    const seg = h("div", { className: "seg", role: "group", "aria-label": "Status" });
    const setFilter = (g) => { refFilter = g; for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.v === g)); draw(); };
    for (const [g, label] of GROUPS) if (g === "all" || n(g)) seg.append(h("button", { type: "button", "data-v": g, "aria-pressed": String(refFilter === g), on: { click: () => setFilter(g) } }, label, h("em", { className: "n" }, count(n(g)))));
    draw();
    views.referrals.replaceChildren(h("section", { className: "panel" },
      h("div", { className: "panel-head" },
        h("h2", {}, "Referrals", UI.info("Each person counts once, for the first partner they came through. Your own account and people who already paid for StyleLift don't count.")),
        list.length ? seg : null),
      h("div", { className: "table-scroll" }, h("table", { className: "list" },
        h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Came"), h("th", { className: "hide-sm" }, "How"), h("th", {}, "Status"))), tbody))));
  }

  // ── payouts: what's been paid, how and when ──
  function renderPayouts(d) {
    const s = d.stats;
    const tiles = h("section", { className: "kpis k3", "aria-label": "Payout totals" },
      tile("Earned", "banknote", usd(s.earned), s.pendingEarnings ? `${usd(s.pendingEarnings)} more after holds` : "", "Everything your deal has earned so far."),
      tile("Paid", "circle-check", usd(s.paid), d.payouts.length ? plural(d.payouts.length, "payout") : "", "What we've paid you so far."),
      tile("Owed to you", "wallet", usd(s.owed), "", "Earned and not paid yet.", true));
    const rows = d.payouts.map((x) => h("tr", {}, h("td", {}, day(x.at)), h("td", { className: "muted" }, x.method || "—"), h("td", { className: "r strong" }, usd(x.amount))));
    if (!rows.length) rows.push(h("tr", {}, h("td", { colSpan: 3, className: "empty" }, s.owed ? `${usd(s.owed)} is owed to you. It shows here once it's paid.` : "Payouts appear here once you've earned something.")));
    views.payouts.replaceChildren(tiles, h("section", { className: "panel" },
      h("div", { className: "panel-head" }, h("h2", {}, "Payouts", UI.info("We pay outside StyleLift, the way we agreed (bank transfer, Payoneer or PayPal). Each payment shows here."))),
      h("div", { className: "table-scroll" }, h("table", { className: "list" },
        h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Method"), h("th", { className: "r" }, "Amount"))), h("tbody", {}, rows)))));
  }

  // ── loading: the refresh button turns while it's on its way; a failure shows once at the top ──
  let runs = 0;
  async function load() {
    const mine = ++runs;
    UI.busy(true);
    try {
      const d = await api("/api/partners/me");
      if (mine !== runs) return;
      data = d;
      render(d);
      UI.busy(false);
    } catch (err) {
      if (mine !== runs) return;
      if (err.status === 401) { token = ""; data = null; sessionStorage.removeItem(tokenKey); showSignIn(); }
      else if (err.code === "not_partner") showNotPartner(err.data?.email || "This email");
      else { showApp(); UI.failed(`Your numbers didn't load: ${err.message}${data ? " The last ones stay on screen." : ""}`); }
    }
  }
  $("#refresh").addEventListener("click", () => void load());
  $("#signout").addEventListener("click", () => void signOut());

  (async () => {
    go(location.hash.slice(1), false);
    try { config = await api("/api/auth/config"); } catch { /* shown as sign-in not available */ }
    if (token) { showApp(); skeleton(); await load(); }
    else showSignIn();
  })();
})();
