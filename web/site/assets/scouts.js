// The scout dashboard (/scouts): a scout brings creators to StyleLift's partner program and earns on the subscribers
// those creators bring (scouts.mjs). The same shell as /partners and /admin (site/app.html, admin.css, admin-ui.js) and
// what it shares with the partner dashboard (dash.js: sign-in, copy buttons, the chart). Three sections: Overview (the
// numbers, the link, the payout and the last 30 days), Creators (the partners they brought, and who applied through
// their link) and Payouts. Everything comes from GET /api/scouts/me and is put on the page as text, never as markup.
(() => {
  const UI = window.SLAdmin, D = window.SLDash;
  const $ = (s) => document.querySelector(s);
  const app = $("#dashboard"), signin = $("#signin"), box = $("#signin-box");
  if (!app || !signin || !UI || !D) return;
  const { h, usd, day, count, plural, copyButton, tile } = D;
  let data = null;
  const auth = D.session({ app, signin, box, label: "Scouts", heading: "Scout sign in", emailLabel: "Scout email", onIn: async () => { showApp(); skeleton(); await load(); } });

  // ── the sections ──
  const views = { overview: $("#view-overview"), creators: $("#view-creators"), payouts: $("#view-payouts") };
  const TITLES = { overview: "Overview", creators: "Creators", payouts: "Payouts" };
  const sections = document.querySelectorAll(".tab[data-tab]");
  function go(name, remember = true) {
    if (!TITLES[name]) name = "overview";
    for (const b of sections) b.setAttribute("aria-pressed", String(b.dataset.tab === name));
    for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
    $("#title").textContent = TITLES[name];
    if (!app.hidden) document.title = `${TITLES[name]} · Scout dashboard | StyleLift`;
    if (remember) history.replaceState(null, "", name === "overview" ? location.pathname : `#${name}`);
    UI.hideTip();
  }
  for (const b of sections) b.addEventListener("click", () => go(b.dataset.tab));
  const showApp = () => {
    signin.hidden = true;
    app.hidden = false;
    document.title = `${$("#title").textContent} · Scout dashboard | StyleLift`;
  };

  /** Every section's shape while the first load is on its way. */
  function skeleton() {
    const blank = D.blankTile;
    views.overview.replaceChildren(h("section", { className: "kpis" }, ...Array.from({ length: 6 }, blank)),
      h("div", { className: "ov-grid" },
        h("section", { className: "panel ov-link" }, h("div", { className: "pbody" }, h("span", { className: "sk line" }), h("span", { className: "sk line" }), h("span", { className: "sk line" }))),
        h("section", { className: "panel ov-goal" }, h("div", { className: "pbody" }, h("span", { className: "sk line" }), h("span", { className: "sk line" }))),
        h("section", { className: "panel ov-chart" }, h("div", { className: "pbody" }, h("span", { className: "sk plot-sk" })))));
    const rows = h("tbody");
    UI.skeleton(rows, 6, 4);
    views.creators.replaceChildren(h("section", { className: "panel" }, h("table", { className: "list" }, rows)));
    views.payouts.replaceChildren(h("section", { className: "kpis k3" }, blank(), blank(), blank()));
  }

  function render(d) {
    showApp();
    const s = d.scout;
    const who = $("#who");
    who.querySelector("b").textContent = s.name;
    who.querySelector("small").textContent = s.createdAt ? `Scout since ${new Date(s.createdAt).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })}` : "";
    $("#nav-creators").textContent = d.creators.length ? count(d.creators.length) : "";
    $("#other-dash").hidden = !d.alsoPartner;
    const note = $("#page-note");
    const paused = s.status === "paused", ended = s.status === "ended";
    note.hidden = !paused && !ended;
    note.querySelector("span").textContent = paused ? "Paused: new applications through your link aren't marked as yours for now. Your creators still count."
      : ended ? `This scout partnership ended${s.endedAt ? ` on ${day(s.endedAt)}` : ""}. Subscribers until then still count, and what you're owed stays here.` : "";
    renderOverview(d);
    renderCreators(d);
    renderPayouts(d);
  }

  // ── asking for a payout: from the minimum up, once until it's paid ──
  let asking = false;
  async function ask() {
    if (asking) return;
    asking = true;
    UI.busy(true);
    try {
      data = await auth.api("/api/scouts/payout", {});
      render(data);
      UI.busy(false);
    } catch (err) {
      UI.failed(err.message);
    } finally { asking = false; }
  }
  /** The payout panel: what's owed against the minimum, the bonus, and the button (or the request on its way). */
  function payoutPanel(d) {
    const s = d.scout, st = d.stats;
    const toMin = Math.max(0, st.minPayout - st.owed);
    const button = d.request ? null : h("button", { type: "button", className: "refresh", disabled: !st.canAsk, on: { click: () => void ask() } }, UI.icon("banknote"), h("span", {}, "Ask for a payout"));
    const status = d.request
      ? h("p", { className: "facts" }, h("span", {}, UI.icon("hourglass"), "You asked for ", h("b", {}, usd(d.request.amount)), ` on ${day(d.request.at)}. We pay you the way we agreed, then it shows under Payouts.`))
      : h("p", { className: "facts" }, h("span", {}, st.owed >= st.minPayout && st.owed > 0 ? "Ready to pay out." : st.owed ? `${usd(toMin)} more and you can ask for it.` : `You can ask for a payout from ${usd(st.minPayout)}.`));
    const bonus = s.bonus
      ? h("p", { className: "facts" }, h("span", { "data-tip": `Paid once, with your first payout, as soon as the first subscriber from your creators is verified.` }, UI.icon(st.bonus ? "circle-check" : "sparkles"),
        st.bonus ? h("span", {}, h("b", {}, usd(st.bonus)), " first payout bonus included") : h("span", {}, h("b", {}, usd(s.bonus)), " bonus with your first verified subscriber")))
      : null;
    const pct = st.minPayout ? Math.min(100, (st.owed / st.minPayout) * 100) : 100;
    return h("section", { className: "panel ov-goal" },
      h("div", { className: "panel-head" }, h("h2", {}, "Next payout", UI.info(`Ask whenever you're owed ${usd(st.minPayout)} or more. We pay outside StyleLift (bank transfer, Payoneer or PayPal), and each payment shows under Payouts.`))),
      h("div", { className: "pbody" },
        h("div", { className: "goal-num" }, h("strong", {}, usd(st.owed)), h("span", {}, `owed · ${usd(st.paid)} paid so far`)),
        st.minPayout && !d.request ? h("div", { className: "goal-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(st.minPayout), "aria-valuenow": String(Math.min(st.owed, st.minPayout)), "aria-label": `${usd(st.owed)} of the ${usd(st.minPayout)} payout minimum` },
          h("i", { style: `width:${pct}%` })) : null,
        status, bonus, button ? h("div", { className: "login-acts" }, button) : null));
  }

  // ── overview: the numbers, the link, the payout and the last 30 days ──
  function renderOverview(d) {
    const s = d.scout, st = d.stats;
    const tiles = h("section", { className: "kpis", "aria-label": "Your numbers" },
      tile("Link visits", "mouse-pointer-click", count(st.visits), plural(st.visitors, "visitor"), "Visits to the application page through your link. Visitors counts each browser once a day; link preview bots aren't counted."),
      tile("Applications", "file-text", count(st.applications), st.waiting ? `${count(st.waiting)} waiting for a reply` : "", "Creators who applied to be a StyleLift partner through your link."),
      tile("Creators", "handshake", count(st.creators), st.creators ? `${count(st.activeCreators)} active` : "", "Creators you brought who are StyleLift partners now."),
      tile("Subscribers", "credit-card", count(st.subscribers), st.pending ? `${count(st.pending)} on hold` : "", "People your creators referred who then paid for Pro or Team. A payment refunded in full doesn't count."),
      tile("Verified", "badge-check", count(st.verified), st.pendingEarnings ? `${usd(st.pendingEarnings)} more after holds` : "",
        `A subscriber whose first payment is past the creator's hold (14 days unless agreed otherwise) without a refund. You earn ${usd(s.per)} for each one.`),
      tile("Earned", "banknote", usd(st.earned), st.bonus ? `with the ${usd(st.bonus)} bonus` : "", `${usd(s.per)} for each verified subscriber${s.bonus ? `, plus ${usd(s.bonus)} once, with your first payout` : ""}.`, true));

    const linkInput = h("input", { readOnly: true, value: s.link, "aria-label": "Your link", on: { focus: (e) => e.target.select() } });
    const linkPanel = h("section", { className: "panel ov-link" },
      h("div", { className: "panel-head" },
        h("h2", {}, "Your link", UI.info("Send it to creators. It opens StyleLift's partner application with your name on it: whoever applies through it is marked as yours, and once they're a partner you earn on every subscriber they bring.")),
        h("span", { className: "grow" }),
        h("span", { className: `deal${s.status === "active" ? "" : " off"}`, "data-tip": `Your deal: ${s.dealText}.` }, `${usd(s.per)} a verified subscriber${s.bonus ? ` · ${usd(s.bonus)} bonus` : ""}`)),
      h("div", { className: "pbody" },
        h("div", { className: "copy-row" }, linkInput, copyButton(s.link, "Copy link", true)),
        h("ul", { className: "links" },
          h("li", {}, h("span", {}, "Code"), h("code", { className: "strong", title: s.code }, s.code), copyButton(s.code, "Copy code")))));

    const chart = D.chartPanel({
      id: "scout", series: d.series, bar: "subscribers", dot: "applications", legend: ["New subscribers", "An application that day"], label: "New subscribers per day",
      tip: (x) => `${day(x.day, false)}: ${plural(x.subscribers, "new subscriber")} · ${plural(x.verified, "verified")} · ${plural(x.applications, "application")}`,
      columns: [["subscribers", "Subscribers"], ["verified", "Verified"], ["applications", "Applications"]],
      title: "Last 30 days", info: "New paying subscribers from your creators each day. Hover a day for the ones verified that day and the applications through your link.",
      facts: [["subscribers", "subscriber"], ["applications", "application"]], empty: "Subscribers your creators bring show here, day by day.",
    });
    views.overview.replaceChildren(tiles, h("div", { className: "ov-grid" }, linkPanel, payoutPanel(d), chart));
  }

  // ── creators: the partners they brought, then who applied through their link ──
  const PARTNER = { active: ["Active", "active"], paused: ["Paused", "manual"], ended: ["Ended", "muted"] };
  const APPLIED = { new: ["Waiting for a reply", "manual"], partner: ["Partner", "active"], declined: ["Not a fit for now", "muted"] };
  function renderCreators(d) {
    const s = d.scout;
    const pill = ([label, cls], tip) => h("span", { className: `pill ${cls}`.trim(), "data-tip": tip }, label);
    const rows = d.creators.map((c) => h("tr", {},
      h("td", { className: "strong" }, h("span", {}, c.name), h("small", { className: "bits mono-cell" }, c.code)),
      h("td", { className: "hide-sm muted" }, day(c.since)),
      h("td", { className: "r hide-sm" }, count(c.signups)),
      h("td", { className: "r" }, count(c.subscribers), c.pending ? h("small", { className: "bits" }, `${count(c.pending)} on hold${c.nextVerified ? `, next ${day(c.nextVerified, false)}` : ""}`) : null),
      h("td", { className: "r" }, count(c.verified)),
      h("td", { className: "r strong" }, usd(c.earned)),
      h("td", {}, pill(PARTNER[c.status] || [c.status, ""], c.status === "active" ? "" : "Their link has stopped counting new people. What they brought still counts."))));
    if (!rows.length) rows.push(h("tr", {}, h("td", { colSpan: 7, className: "empty" }, "Creators you bring show here once they're partners.", h("div", {}, copyButton(s.link, "Copy your link", true)))));
    const creators = h("section", { className: "panel" },
      h("div", { className: "panel-head" }, h("h2", {}, "Creators", UI.info(`Partners you brought. Their subscribers count for you from the day they were linked to you; you earn ${usd(s.per)} for each one verified, with no limit.`))),
      h("div", { className: "table-scroll" }, h("table", { className: "list" },
        h("thead", {}, h("tr", {}, h("th", {}, "Creator"), h("th", { className: "hide-sm" }, "Since"), h("th", { className: "r hide-sm" }, "Sign-ups"), h("th", { className: "r" }, "Subscribers"), h("th", { className: "r" }, "Verified"), h("th", { className: "r" }, "You earned"), h("th", {}, "Status"))),
        h("tbody", {}, rows))));
    const apps = d.applications.map((x) => h("tr", {},
      h("td", { className: "strong" }, x.name),
      h("td", { className: "muted" }, day(x.at)),
      h("td", {}, pill(APPLIED[x.status] || [x.label || x.status, ""]))));
    if (!apps.length) apps.push(h("tr", {}, h("td", { colSpan: 3, className: "empty" }, "Creators who apply through your link show here.")));
    const applications = h("section", { className: "panel" },
      h("div", { className: "panel-head" }, h("h2", {}, "Applications", UI.info("Who applied through your link, as they gave their name. We reply to each one by email and agree their deal with them."))),
      h("div", { className: "table-scroll" }, h("table", { className: "list" },
        h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Applied"), h("th", {}, "Status"))), h("tbody", {}, apps))));
    views.creators.replaceChildren(creators, applications);
  }

  // ── payouts: what's been paid, how and when; the payout itself ──
  function renderPayouts(d) {
    const st = d.stats;
    const tiles = h("section", { className: "kpis k3", "aria-label": "Payout totals" },
      tile("Earned", "banknote", usd(st.earned), st.pendingEarnings ? `${usd(st.pendingEarnings)} more after holds` : "", "Everything your deal has earned so far."),
      tile("Paid", "circle-check", usd(st.paid), d.payouts.length ? plural(d.payouts.length, "payout") : "", "What we've paid you so far."),
      tile("Owed to you", "wallet", usd(st.owed), d.request ? "payout asked for" : "", "Earned and not paid yet.", true));
    const rows = d.payouts.map((x) => h("tr", {}, h("td", {}, day(x.at)), h("td", { className: "muted" }, x.method || "Not given"), h("td", { className: "r strong" }, usd(x.amount))));
    if (!rows.length) rows.push(h("tr", {}, h("td", { colSpan: 3, className: "empty" }, st.owed ? `${usd(st.owed)} is owed to you. It shows here once it's paid.` : "Payouts appear here once you've earned something.")));
    views.payouts.replaceChildren(tiles, h("div", { className: "ov-grid no-goal" },
      h("section", { className: "panel ov-chart" },
        h("div", { className: "panel-head" }, h("h2", {}, "Payouts", UI.info("We pay outside StyleLift, the way we agreed (bank transfer, Payoneer or PayPal). Each payment shows here."))),
        h("div", { className: "table-scroll" }, h("table", { className: "list" },
          h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Method"), h("th", { className: "r" }, "Amount"))), h("tbody", {}, rows)))),
      Object.assign(payoutPanel(d), { className: "panel ov-link" })));
  }

  // ── loading: the refresh button turns while it's on its way; a failure shows once at the top ──
  let runs = 0;
  async function load() {
    const mine = ++runs;
    UI.busy(true);
    try {
      const d = await auth.api("/api/scouts/me");
      if (mine !== runs) return;
      data = d;
      render(d);
      UI.busy(false);
    } catch (err) {
      if (mine !== runs) return;
      if (err.status === 401) { data = null; auth.forget(); auth.showSignIn(); }
      else if (err.code === "not_scout") auth.notHere("No scout dashboard here", `${err.data?.email || "This email"} isn't set up as a StyleLift scout. If you scout for us under another email, use that one.`);
      else { showApp(); UI.failed(`Your numbers didn't load: ${err.message}${data ? " The last ones stay on screen." : ""}`); }
    }
  }
  $("#refresh").addEventListener("click", () => void load());
  $("#signout").addEventListener("click", () => { data = null; void auth.signOut(); });

  go(location.hash.slice(1), false);
  void auth.start();
})();
