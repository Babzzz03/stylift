// The partner dashboard (/partners), in the same shell as /admin (site/app.html, admin.css, admin-ui.js), with what it
// shares with the scout dashboard in dash.js (sign-in, copy buttons, the chart). Sign in with the partner's email (a
// one-time code; the same browser tab token as /account), then three sections: Overview (the
// numbers, the link and the last 30 days), Referrals (the people they brought, emails masked) and Payouts. Everything
// comes from GET /api/partners/me (partners.mjs) and is put on the page as text, never as markup. What each number
// counts is in its tooltip, so the screen stays numbers and names.
(() => {
  const UI = window.SLAdmin, D = window.SLDash;
  const $ = (s) => document.querySelector(s);
  const app = $("#dashboard"), signin = $("#signin"), box = $("#signin-box");
  if (!app || !signin || !UI || !D) return;
  const { h, usd, day, count, plural, share, copyButton, tile } = D;
  let data = null;
  const auth = D.session({ app, signin, box, label: "Partners", heading: "Partner sign in", emailLabel: "Partner email", onIn: async () => { showApp(); skeleton(); await load(); } });
  const api = (path, body) => auth.api(path, body);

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

  /** Every section's shape while the first load is on its way. */
  function skeleton() {
    const blank = D.blankTile;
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
    $("#other-dash").hidden = !d.alsoScout;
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
  const chartPanel = (series) => D.chartPanel({
    id: "partner", series, bar: "visitors", dot: "signups", legend: ["Visitors", "A sign-up that day"], label: "Visitors per day",
    tip: (x) => `${day(x.day, false)}: ${plural(x.visitors, "visitor")} · ${plural(x.clicks, "click")} · ${plural(x.signups, "sign-up")} · ${plural(x.subscribers, "subscriber")}`,
    columns: [["visitors", "Visitors"], ["clicks", "Clicks"], ["signups", "Sign-ups"], ["subscribers", "Subscribers"]],
    title: "Last 30 days", info: "Visitors through your link each day. Hover a day for its clicks, sign-ups and subscribers.",
    facts: [["visitors", "visitor"], ["signups", "sign-up"]], empty: "Visits through your link show here, day by day.",
  });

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
      if (err.status === 401) { data = null; auth.forget(); auth.showSignIn(); }
      else if (err.code === "not_partner") auth.notHere("No partner dashboard here", `${err.data?.email || "This email"} isn't set up as a StyleLift partner. If you partner with us under another email, use that one.`);
      else { showApp(); UI.failed(`Your numbers didn't load: ${err.message}${data ? " The last ones stay on screen." : ""}`); }
    }
  }
  $("#refresh").addEventListener("click", () => void load());
  $("#signout").addEventListener("click", () => { data = null; void auth.signOut(); });

  go(location.hash.slice(1), false);
  void auth.start();
})();
