// StyleLift admin, Scouts tab (scouts.mjs): the people who bring creators to the partner program. Add a scout (their
// deal: so much for every verified subscriber of their creators, a bonus once, the smallest payout), link partners to
// them, record payouts (a payout they asked for shows first), and read the creators' applications: make one a partner
// (the partner form, admin.js, with the scout filled in), decline, reopen or remove it. Typed text stays text.
(() => {
  const root = document.querySelector("#tab-scouts");
  if (!root) return;
  const $ = (s) => document.querySelector(s);
  const UI = window.SLAdmin;
  const dialog = $("#scout"), body = $("#scout-body"), title = $("#scout-title"), say = $("#scout-status");
  const key = () => sessionStorage.getItem("stylelift-admin-key") || "";
  let data = null, open = "", appFilter = "new";

  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k in el && k !== "list") el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  };
  async function api(path, options = {}) {
    const r = await fetch(path, { ...options, headers: { ...(options.body ? { "content-type": "application/json" } : {}), authorization: `Bearer ${key()}` }, cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status}).`);
    return d;
  }
  const post = (path, payload) => api(path, { method: "POST", body: JSON.stringify(payload || {}) });
  const usd = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 }).format((cents || 0) / 100);
  const count = (n) => Number(n || 0).toLocaleString();
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
  const dash = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));
  const row = (label, value) => h("div", { className: "kv" }, h("span", {}, label), h("b", {}, value));
  const field = (label, input, hint) => h("label", { className: "field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const input = (name, value, props = {}) => h("input", { name, value: value ?? "", ...props });
  const select = (name, value, options) => { const s = h("select", { name }, ...Object.entries(options).map(([v, t]) => h("option", { value: v }, t))); s.value = value; return s; };
  const slugify = (t) => String(t).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 32).replace(/^-|-$/g, "");
  const opens = (tr, fn) => { tr.classList.add("link-row"); tr.addEventListener("click", (e) => { if (!(e.target instanceof Element) || !e.target.closest("button, select, input, a, label")) fn(); }); return tr; };
  const openBtn = (label, fn) => h("td", { className: "open" }, h("button", { type: "button", className: "icon-btn", "aria-label": label, "data-tip": "Open", on: { click: fn } }, UI.icon("chevron-right")));
  const STATUS = { active: ["Active", "active"], paused: ["Paused", "pending"], ended: ["Ended", "expired"], new: ["Waiting", "pending"], partner: ["Partner", "active"], declined: ["Declined", "expired"] };
  const badge = (s) => { const [t, c] = STATUS[s] || [s, ""]; return h("span", { className: `pill ${c}`.trim() }, t); };
  const copy = (text) => h("button", { type: "button", className: "ghost", on: { click: async (e) => { try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } catch { prompt("Copy:", text); } } } }, "Copy");
  /** Where a creator posts: a link when it is one (opened safely), else the text as typed. */
  const where = (text) => (/^https?:\/\/\S+$/i.test(text || "") ? h("a", { href: text, target: "_blank", rel: "noopener noreferrer nofollow" }, text.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 60)) : dash(text));

  // ── the tab ──
  const kpi = (id, label, icon, tip, money = false) => h("div", { className: `kpi${money ? " money" : ""}`, "data-tip": tip },
    h("div", { className: "lab" }, h("span", {}, label), h("span", { className: "sq" }, UI.icon(icon))), h("strong", { id }, h("span", { className: "sk" })), h("small", { id: id + "-note" }));
  let built = false;
  const els = {};
  function build() {
    els.scouts = h("tbody");
    els.apps = h("tbody");
    els.appSeg = h("div", { className: "seg", role: "group", "aria-label": "Applications to show" });
    els.status = h("span", { className: "notice", role: "status" });
    UI.skeleton(els.scouts, 10, 3);
    root.replaceChildren(
      h("section", { className: "kpis", "aria-label": "Scout totals" },
        kpi("sc-scouts", "Scouts", "scan-eye", "Everyone who brings creators; active ones under it."),
        kpi("sc-creators", "Creators", "handshake", "Partners brought by a scout."),
        kpi("sc-subs", "Subscribers", "credit-card", "Paying subscribers of those creators, counted for their scouts; the ones still on hold under it."),
        kpi("sc-verified", "Verified", "badge-check", "Those past the creator's hold without a refund: what scouts are paid for."),
        kpi("sc-owed", "Owed", "wallet", "Earned by scouts and not yet recorded as paid; open payout requests under it.", true),
        kpi("sc-apps", "Applications", "file-text", "Creators who applied to be partners and wait for a reply.")),
      h("section", { className: "panel" },
        h("div", { className: "panel-head" },
          h("h2", {}, "Scouts", UI.info("A scout's link opens the partner application with their name on it. Make an application a partner and the scout comes along; or link any partner to a scout in the scout's details. Scouts sign in at /scouts with their email. Pay them outside StyleLift, then record the payout here.")),
          h("span", { className: "grow" }), els.status,
          h("button", { type: "button", className: "refresh", on: { click: () => newScout() } }, UI.icon("plus"), "New scout")),
        h("div", { className: "table-scroll" }, h("table", { className: "list" },
          h("thead", {}, h("tr", {}, h("th", {}, "Scout"), h("th", { className: "hide-sm" }, "Code"), h("th", { className: "hide-md" }, "Deal"), h("th", { className: "r" }, "Creators"), h("th", { className: "r hide-sm" }, "Subscribers"),
            h("th", { className: "r" }, "Verified"), h("th", { className: "r hide-md" }, "Earned"), h("th", { className: "r" }, "Owed"), h("th", {}, "Status"), h("th", { "aria-label": "Open" }))),
          els.scouts))),
      h("section", { className: "panel" },
        h("div", { className: "panel-head" },
          h("h2", {}, "Applications", UI.info("Creators who applied at /partners/apply, through a scout's link or on their own. Make partner opens the partner form filled in from the application, with their scout.")),
          h("span", { className: "grow" }), els.appSeg),
        h("div", { className: "table-scroll" }, h("table", { className: "list" },
          h("thead", {}, h("tr", {}, h("th", {}, "Creator"), h("th", { className: "hide-sm" }, "Where"), h("th", { className: "hide-md" }, "Audience"), h("th", {}, "Via"), h("th", { className: "hide-sm" }, "Applied"), h("th", {}, "Status"), h("th", { "aria-label": "Actions" }))),
          els.apps))));
    built = true;
  }
  const number = (id, value, note = "", warn = false) => {
    $(`#${id}`).textContent = value;
    const n = $(`#${id}-note`);
    n.textContent = note;
    n.classList.toggle("warn", warn);
  };

  async function load() {
    if (!built) build();
    data = await api("/api/admin/scouts"); // (a failure shows once at the top of the page; what's on screen stays)
    render();
    if (open && dialog.open) await openScout(open, true);
  }
  /** The badge on the tab: payouts asked for and applications waiting (things to act on). */
  async function peek() {
    try { const d = await api("/api/admin/scouts"); badgeFrom(d.totals); } catch { /* the tab says it when opened */ }
  }
  const badgeFrom = (t) => { const n = (t?.asks || 0) + (t?.waiting || 0); const b = $("#nav-scouts"); if (b) b.textContent = n ? String(n) : ""; };
  function render() {
    const t = data.totals;
    badgeFrom(t);
    number("sc-scouts", count(t.scouts), t.scouts ? `${count(t.active)} active` : "");
    number("sc-creators", count(t.creators));
    number("sc-subs", count(t.subscribers), t.pending ? `${count(t.pending)} on hold` : "");
    number("sc-verified", count(t.verified));
    number("sc-owed", usd(t.owed), t.asks ? `${count(t.asks)} asked for a payout` : `${usd(t.paid)} paid`, !!t.asks);
    number("sc-apps", count(t.waiting), t.waiting ? "waiting for a reply" : `${count(data.applications.length)} in all`, !!t.waiting);
    els.scouts.replaceChildren(...data.scouts.map((s) => opens(h("tr", {},
      h("td", { className: "strong" }, h("span", {}, s.name), h("small", { className: "bits" }, s.email)),
      h("td", { className: "hide-sm" }, h("span", { className: "mono" }, s.code)),
      h("td", { className: "hide-md" }, `${usd(s.per)} each`, h("small", { className: "bits" }, `${s.bonus ? `${usd(s.bonus)} bonus · ` : ""}paid out from ${usd(s.minPayout)}`)),
      h("td", { className: "r" }, count(s.stats.creators), s.stats.waiting ? h("small", { className: "bits" }, `${s.stats.waiting} applied`) : null),
      h("td", { className: "r hide-sm" }, count(s.stats.subscribers), s.stats.pending ? h("small", { className: "bits" }, `${s.stats.pending} on hold`) : null),
      h("td", { className: "r" }, count(s.stats.verified)),
      h("td", { className: "r hide-md" }, usd(s.stats.earned)),
      h("td", { className: `r${s.stats.owed > 0 ? " warn strong" : ""}` }, usd(s.stats.owed)),
      h("td", {}, badge(s.status), s.request ? h("small", { className: "bits warn" }, `asked for ${usd(s.request.amount)}`) : null),
      openBtn(`Open ${s.name}`, () => openScout(s.id))), () => openScout(s.id))));
    if (!data.scouts.length) els.scouts.append(h("tr", {}, h("td", { colSpan: 10, className: "empty" }, "Scouts appear here with their links and numbers.", h("div", {}, h("button", { type: "button", className: "ghost", on: { click: () => newScout() } }, UI.icon("plus"), "New scout")))));
    renderApps();
  }
  function renderApps() {
    const all = data.applications;
    const n = (f) => (f === "all" ? all.length : all.filter((x) => x.status === f).length);
    if (appFilter !== "all" && !n(appFilter)) appFilter = n("new") ? "new" : "all";
    els.appSeg.replaceChildren(...[["new", "Waiting"], ["partner", "Partners"], ["declined", "Declined"], ["all", "All"]].filter(([f]) => f === "all" || n(f)).map(([f, label]) =>
      h("button", { type: "button", "aria-pressed": String(appFilter === f), on: { click: () => { appFilter = f; renderApps(); } } }, label, h("em", { className: "n" }, ` ${count(n(f))}`))));
    const shown = all.filter((x) => appFilter === "all" || x.status === appFilter);
    els.apps.replaceChildren(...shown.map((x) => h("tr", {},
      h("td", { className: "strong" }, h("span", {}, x.name), h("small", { className: "bits" }, x.email), x.note ? h("small", { className: "bits", title: x.note }, x.note.length > 90 ? x.note.slice(0, 90) + "…" : x.note) : null,
        x.alreadyPartner ? h("small", { className: "bits warn" }, `Already a partner: ${x.alreadyPartner.name}`) : null),
      h("td", { className: "hide-sm" }, where(x.where)),
      h("td", { className: "hide-md" }, dash(x.audience)),
      h("td", {}, x.scout ? x.scout.name : h("span", { className: "muted" }, "On their own")),
      h("td", { className: "hide-sm" }, date(x.at), x.updatedAt ? h("small", { className: "bits" }, `updated ${date(x.updatedAt)}`) : null),
      h("td", {}, badge(x.status), x.partner ? h("small", { className: "bits" }, x.partner.code) : null),
      h("td", { className: "acts-cell" }, ...appActions(x)))));
    if (!shown.length) els.apps.append(h("tr", {}, h("td", { colSpan: 7, className: "empty" }, all.length ? "None with that status." : "Applications from creators appear here. A scout's link, or stylelift.org/partners/apply, leads to the form.")));
  }
  function appActions(x) {
    const act = (action, label, cls, ask) => h("button", { type: "button", className: cls, on: { click: async () => {
      if (ask && !confirm(ask)) return;
      els.status.textContent = "Working…";
      try { await post(`/api/admin/scouts/applications/${encodeURIComponent(x.id)}`, { action }); els.status.textContent = "Done."; await load(); }
      catch (e) { els.status.textContent = e.message; }
    } } }, label);
    if (x.status === "partner") return [x.partner ? h("button", { type: "button", className: "ghost", on: { click: () => window.StyleLiftAdmin?.openPartner(x.partner.id) } }, "Open partner") : null];
    if (x.status === "declined") return [act("reopen", "Reopen", "ghost"), act("remove", "Remove", "ghost", `Remove ${x.name}'s application for good?`)];
    return [
      h("button", { type: "button", className: "refresh", on: { click: () => makePartner(x) } }, "Make partner"),
      act("decline", "Decline", "ghost", `Decline ${x.name}'s application? Write to them yourself if you want to explain.`),
    ];
  }
  /** The partner form (admin.js), filled in from the application, with its scout. */
  function makePartner(x) {
    const adm = window.StyleLiftAdmin;
    if (!adm?.newPartner) return;
    const facts = [`Applied ${date(x.at)}`, x.where ? `posts at ${x.where}` : "", x.audience ? `audience ${x.audience}` : ""].filter(Boolean).join(", ");
    adm.newPartner({
      name: x.name, email: x.email, code: slugify(x.name) || "", application: x.id,
      scout: x.scout?.id || "", scoutCard: x.scout, note: `${facts}.${x.note ? ` ${x.note}` : ""}`.slice(0, 500),
      scouts: (data?.scouts || []).map((s) => ({ id: s.id, name: s.name, code: s.code, status: s.status })),
      done: () => { void load(); },
    });
  }

  // ── one scout ──
  function scoutForm(s, onSave) {
    const f = {
      name: input("name", s?.name, { required: true, maxLength: 80, placeholder: "Tolu Designs" }),
      email: input("email", s?.email, { type: "email", required: true, placeholder: "tolu@example.com" }),
      code: input("code", s?.code, { required: true, maxLength: 32, placeholder: "tolu", pattern: "[a-z0-9][a-z0-9\\-]{1,30}[a-z0-9]" }),
      per: input("per", s ? (s.per / 100).toString() : "2", { type: "number", min: "0.01", step: "0.01", required: true }),
      bonus: input("bonus", s ? (s.bonus / 100).toString() : "5", { type: "number", min: "0", step: "0.01" }),
      minPayout: input("minPayout", s ? (s.minPayout / 100).toString() : "5", { type: "number", min: "0", step: "0.01" }),
      status: select("status", s?.status || "active", { active: "Active", paused: "Paused (their link stops marking new applications)", ended: "Ended (no more subscribers count from today)" }),
      note: h("textarea", { name: "note", value: s?.note || "", maxLength: 500, rows: 2, placeholder: "Private note, for example what was agreed and where" }),
    };
    if (!s) f.name.addEventListener("input", () => { if (!f.code.dataset.typed) f.code.value = slugify(f.name.value); });
    f.code.addEventListener("input", () => { f.code.dataset.typed = "1"; });
    const save = h("button", { type: "submit", className: "refresh" }, s ? "Save changes" : "Add scout");
    return h("form", { className: "pform", on: { submit: async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(Object.entries(f).filter(([k]) => s || k !== "status").map(([k, el]) => [k, el.value.trim()]));
      for (const k of ["per", "bonus", "minPayout"]) b[k] = b[k] === "" ? 0 : Number(b[k]);
      save.disabled = true;
      try { await onSave(b); } finally { save.disabled = false; }
    } } },
      h("div", { className: "grid2" }, field("Name", f.name), field("Email", f.email, "They sign in with this at /scouts"), field("Code", f.code, "Their link ends in ?via= and this code")),
      h("div", { className: "grid2" }, field("For each verified subscriber (USD)", f.per, "Of every creator they brought, with no limit"), field("Bonus (USD)", f.bonus, "Once, with the first verified subscriber; 0 for none"),
        field("Smallest payout (USD)", f.minPayout, "They can ask to be paid from this"), s ? field("Status", f.status) : null),
      field("Note", f.note),
      h("div", { className: "acts" }, save));
  }
  function newScout() {
    open = "";
    title.textContent = "New scout";
    say.textContent = "";
    body.replaceChildren(h("section", {}, h("p", { className: "muted" }, "The deal from the scout agreement is filled in: $2 for every verified subscriber of their creators, a $5 bonus with the first payout, paid out from $5. Their creators' own deal is usually $8, so StyleLift pays $10 for each."),
      scoutForm(null, async (b) => {
        say.textContent = "Adding…";
        try { const d = await post("/api/admin/scouts", b); open = d.id; renderScout(d); say.textContent = "Scout added. Send them their link and the dashboard address."; void load(); }
        catch (e) { say.textContent = e.message; }
      })));
    if (!dialog.open) dialog.showModal();
  }
  async function act(path, payload, ask) {
    if (ask && !confirm(ask)) return;
    say.textContent = "Working…";
    try { renderScout(await post(`/api/admin/scouts/${encodeURIComponent(open)}${path}`, payload)); say.textContent = "Done."; void load(); }
    catch (e) { say.textContent = e.message; }
  }
  function renderScout(d) {
    title.textContent = d.name;
    const s = d.stats;
    const dashboard = `${location.origin}/scouts`;
    const payoutForm = (() => {
      const owed = d.request?.amount || s.owed;
      const amount = h("input", { type: "number", min: "0.01", step: "0.01", placeholder: "Amount (USD)", value: owed ? (owed / 100).toString() : "" });
      const when = h("input", { type: "date", value: new Date().toISOString().slice(0, 10), "aria-label": "Paid on" });
      const method = h("input", { placeholder: "How (Payoneer, bank…)", maxLength: 40 });
      const note = h("input", { placeholder: "Reference or note", maxLength: 200 });
      return h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); act("/payouts", { amount: Number(amount.value), date: when.value, method: method.value, note: note.value }, `Record a payout of ${usd(Math.round(Number(amount.value) * 100))} to ${d.name}? This only records it; send the money yourself.`); } } },
        amount, when, method, note, h("button", { type: "submit", className: "ghost" }, "Record payout"));
    })();
    // partners not brought by anyone yet (and not the scout themselves) can be linked
    const free = (data?.partners || []).filter((p) => !p.scout);
    const pick = select("partner", "", Object.fromEntries([["", free.length ? "Choose a partner" : "Every partner has a scout"], ...free.map((p) => [p.id, `${p.name} (${p.code})`])]));
    const linkForm = h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); if (pick.value) act("/creators", { partner: pick.value, action: "add" }, "Link this partner to the scout? Their subscribers from today count for the scout."); } } },
      pick, h("button", { type: "submit", className: "ghost", disabled: !free.length }, "Link partner"));
    body.replaceChildren(...[
      h("section", {}, h("h3", {}, "Link and deal"),
        h("div", { className: "kv" }, h("span", {}, "Link"), h("b", {}, d.link, " ", copy(d.link))),
        h("div", { className: "kv" }, h("span", {}, "Dashboard"), h("b", {}, dashboard, " ", copy(dashboard))),
        row("Code", d.code), row("Email", d.email), row("Deal", d.dealText), row("Paid out", `from ${usd(d.minPayout)}`),
        row("Status", badge(d.status)), row("Added", date(d.createdAt)), d.endedAt ? row("Ended", date(d.endedAt)) : null, d.note ? row("Note", d.note) : null),
      d.request ? h("section", {}, h("h3", {}, "Payout asked for"),
        row("Amount", usd(d.request.amount)), row("Asked on", date(d.request.at)),
        h("p", { className: "muted" }, "Pay them the way you agreed, then record it under Payouts: that answers the request, and it shows on their dashboard.")) : null,
      h("section", {}, h("h3", {}, "Numbers"),
        row("Link visits", `${count(s.visits)} (${count(s.visitors)} ${s.visitors === 1 ? "visitor" : "visitors"})`), row("Applications", `${count(s.applications)}${s.waiting ? ` (${s.waiting} waiting)` : ""}`),
        row("Creators", `${count(s.creators)} (${count(s.activeCreators)} active)`), row("Their sign-ups", count(s.signups)),
        row("Subscribers", `${count(s.subscribers)}${s.pending ? ` (${s.pending} still on hold)` : ""}`), row("Verified", count(s.verified)),
        row("Earned", `${usd(s.earned)}${s.bonus ? ` (with the ${usd(s.bonus)} bonus)` : s.bonusWaiting ? ` (the ${usd(s.bonusWaiting)} bonus comes with the first verified)` : ""}${s.pendingEarnings ? ` · ${usd(s.pendingEarnings)} more once holds end` : ""}`),
        row("Paid", usd(s.paid)), row("Owed", usd(s.owed)),
        d.settings?.countTest ? null : h("p", { className: "muted" }, "Test-mode payments aren't counted as subscribers on this server.")),
      h("section", {}, h("h3", {}, `Creators (${d.creators.length})`),
        d.creators.length ? h("div", { className: "table-scroll" }, h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Partner", "Since", "Subscribers", "Verified", "Earned", "Status", ""].map((x) => h("th", {}, x)))),
          h("tbody", {}, ...d.creators.map((c) => h("tr", {},
            h("td", {}, c.name, h("small", { className: "bits" }, `${c.code}${c.email ? ` · ${c.email}` : ""}`)),
            h("td", {}, date(c.since)), h("td", {}, `${count(c.subscribers)}${c.pending ? ` (${c.pending} on hold)` : ""}`), h("td", {}, count(c.verified)), h("td", {}, usd(c.earned)), h("td", {}, badge(c.status)),
            h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => { dialog.close(); window.StyleLiftAdmin?.openPartner(c.id); } } }, "Open"), " ",
              h("button", { type: "button", className: "danger", on: { click: () => act("/creators", { partner: c.id, action: "remove" }, `Unlink ${c.name} from ${d.name}? Their subscribers stop counting for the scout.`) } }, "Unlink")))))))
          : h("p", { className: "muted" }, "No creators yet. Make one of their applications a partner, or link a partner here."),
        linkForm),
      h("section", {}, h("h3", {}, `Applications through their link (${d.applications.length})`),
        d.applications.length ? h("div", { className: "table-scroll" }, h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Creator", "Applied", "Status"].map((x) => h("th", {}, x)))),
          h("tbody", {}, ...d.applications.map((x) => h("tr", {}, h("td", {}, x.name, h("small", { className: "bits" }, x.email)), h("td", {}, date(x.at)), h("td", {}, badge(x.status)))))))
          : h("p", { className: "muted" }, "Nobody has applied through their link yet.")),
      h("section", {}, h("h3", {}, "Payouts"),
        d.payouts.length ? h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Date", "Amount", "How", "Note", ""].map((x) => h("th", {}, x)))),
          h("tbody", {}, ...d.payouts.map((x) => h("tr", {}, h("td", {}, date(x.at)), h("td", {}, usd(x.amount)), h("td", {}, dash(x.method)), h("td", {}, dash(x.note)),
            h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => act("/payouts", { remove: x.id }, `Remove this ${usd(x.amount)} payout from the record?`) } }, "Remove"))))))
          : h("p", { className: "muted" }, "No payouts recorded yet."),
        payoutForm),
      h("section", {}, h("h3", {}, "Change"), scoutForm(d, async (b) => {
        if (b.code !== d.code && !confirm(`Change the code from ${d.code} to ${b.code}? Links with the old code will stop working.`)) return;
        if (b.status === "ended" && d.status !== "ended" && !confirm(`End ${d.name}'s scout partnership? Subscribers from today on stop counting for them. What they're owed stays.`)) return;
        await act("", b);
      })),
    ].filter(Boolean));
  }
  async function openScout(id, quiet = false) {
    open = id;
    if (!quiet) { title.textContent = "Loading…"; body.replaceChildren(); say.textContent = ""; }
    if (!dialog.open) dialog.showModal();
    try { renderScout(await api(`/api/admin/scouts/${encodeURIComponent(id)}`)); }
    catch (e) { say.textContent = e.message; }
  }
  $("#scout-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { open = ""; });

  window.StyleLiftAdminScouts = { load, peek };
})();
