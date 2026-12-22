// StyleLift admin dashboard: totals, the accounts (search, plan filter, pages), and one account in detail: its emails,
// plan and credits, its Paystack or Stripe subscription (sync, cancel) and payments (refund), and what the admin did to it.
// Everything a customer typed (emails) is put on the page as text, never as markup.
(() => {
  const keyName = "stylelift-admin-key";
  const $ = (s) => document.querySelector(s);
  const keyInput = $("#admin-key"), login = $("#login"), loginError = $("#login-error"), content = $("#dashboard");
  const status = $("#status"), rows = $("#users"), query = $("#query"), filter = $("#plan-filter"), pageLabel = $("#page-label");
  const dialog = $("#detail"), detailBody = $("#detail-body"), detailTitle = $("#detail-title"), detailStatus = $("#detail-status");
  let key = sessionStorage.getItem(keyName) || "";
  let page = 1, pages = 1, timer;

  /** an element: h("td", { className: "id" }, "text", child…) */
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  };
  const dash = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
  const currencyDigits = (cur = "NGN") => {
    try { return new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits; }
    catch { return 2; }
  };
  const money = (cents, cur = "NGN") => {
    const currency = /^[A-Z]{3}$/.test(cur) ? cur : "NGN";
    const digits = currencyDigits(currency);
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(cents || 0) / (10 ** digits)); }
    catch { return `${(Number(cents || 0) / (10 ** digits)).toLocaleString()} ${currency}`; }
  };

  async function api(path, options = {}) {
    const r = await fetch(path, {
      ...options,
      headers: { ...(options.body ? { "content-type": "application/json" } : {}), authorization: `Bearer ${key}`, ...(options.headers || {}) },
      cache: "no-store",
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Request failed (${r.status}).`);
    return data;
  }
  function showSignedIn(value) {
    login.hidden = value;
    content.hidden = !value;
    $("#logout").hidden = !value;
  }
  const number = (id, n) => { $(id).textContent = Number(n || 0).toLocaleString(); };
  async function loadSummary() {
    const s = await api("/api/admin/summary");
    number("#stat-all", s.all); number("#stat-signed", s.signedIn); number("#stat-pro", s.pro); number("#stat-team", s.team); number("#stat-billed", s.billedActive);
    const rev = Object.entries(s.revenue30 || {});
    $("#stat-revenue").textContent = rev.length ? rev.map(([c, v]) => money(v, c)).join(" · ") : money(0);
    const refunded = Object.entries(s.refunded30 || {}).filter(([, v]) => v > 0);
    $("#stat-revenue-note").textContent = [s.billingPending ? `${s.billingPending} checkout${s.billingPending > 1 ? "s" : ""} pending` : "", s.nonRenewing ? `${s.nonRenewing} ending` : "", refunded.length ? `${refunded.map(([c, v]) => money(v, c)).join(", ")} refunded` : ""].filter(Boolean).join(" · ");
  }
  const badge = (value) => h("span", { className: "pill " + ({ active: "active", pending: "pending", attention: "attention", expired: "expired", cancelled: "attention", manual: "manual" }[value] || "") }, dash(value));

  async function loadUsers() {
    status.textContent = "Loading accounts…";
    rows.replaceChildren();
    const args = new URLSearchParams({ q: query.value.trim(), plan: filter.value, page: String(page), size: "25" });
    const result = await api(`/api/admin/users?${args}`);
    pages = result.pages;
    for (const user of result.users) {
      const who = user.signInEmail || user.billingEmail;
      const billing = h("td", {}, badge(user.billing.status));
      const bits = [user.billing.provider === "paystack-test" ? "Paystack test" : user.billing.provider === "stripe-test" ? "Stripe test" : "", user.billing.plan && user.billing.plan !== user.plan ? user.billing.plan : "", user.billing.interval, user.billing.expiresAt ? `until ${date(user.billing.expiresAt)}` : "", user.billing.willCancel ? "ends then" : ""].filter(Boolean);
      if (bits.length) billing.append(h("small", { className: "bits" }, bits.join(" · ")));
      const select = h("select", { "aria-label": "Plan" }, ...["free", "pro", "team"].map((p) => h("option", { value: p }, p)));
      select.value = user.plan;
      const save = h("button", { type: "button", className: "save", disabled: true }, "Save");
      select.addEventListener("change", () => { save.disabled = select.value === user.plan; });
      save.addEventListener("click", async () => {
        if (user.billing.status === "active" && user.billing.provider && !confirm("This changes StyleLift access only. The payment subscription keeps billing until you cancel it (Details → Cancel subscription). Continue?")) { select.value = user.plan; save.disabled = true; return; }
        save.disabled = true; save.textContent = "Saving…";
        try { await api(`/api/admin/users/${encodeURIComponent(user.id)}/plan`, { method: "POST", body: JSON.stringify({ plan: select.value }) }); status.textContent = "Plan updated."; await refresh(); }
        catch (e) { status.textContent = e.message; save.disabled = false; save.textContent = "Save"; }
      });
      rows.append(h("tr", {},
        h("td", {}, who ? h("span", {}, who) : h("span", { className: "muted" }, "Not signed in"), user.signInEmail ? null : user.billingEmail ? h("small", { className: "bits" }, "billing email") : null),
        h("td", { className: "id" }, user.id),
        h("td", {}, dash(user.createdAt)),
        h("td", {}, `${user.credits.used} / ${user.credits.total}`),
        billing,
        h("td", {}, h("div", { className: "plan-cell" }, select, save)),
        h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => openDetail(user.id) } }, "Details")),
      ));
    }
    if (!result.users.length) rows.append(h("tr", {}, h("td", { colSpan: 7, className: "empty" }, "No accounts match those filters.")));
    pageLabel.textContent = `Page ${result.page} of ${result.pages} · ${result.total.toLocaleString()} accounts`;
    $("#prev").disabled = page <= 1;
    $("#next").disabled = page >= pages;
    status.textContent = "Account and billing view updated.";
  }

  // ── one account in detail ──
  let current = "";
  const row = (label, value) => h("div", { className: "kv" }, h("span", {}, label), h("b", {}, value));
  async function act(path, body, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    detailStatus.textContent = "Working…";
    try {
      const d = await api(`/api/admin/users/${encodeURIComponent(current)}/${path}`, { method: "POST", body: JSON.stringify(body || {}) });
      render(d);
      detailStatus.textContent = "Done.";
      refresh().catch(() => {});
    } catch (e) {
      detailStatus.textContent = e.message;
    }
  }
  function render(d) {
    detailTitle.textContent = d.signInEmail || d.billingEmail || "Not signed in";
    const b = d.billing;
    const provider = b.provider === "paystack-test" ? "Paystack" : b.provider === "stripe-test" ? "Stripe" : "";
    const sections = [
      h("section", {}, h("h3", {}, "Account"),
        row("Account ID", d.id), row("Sign-in email", dash(d.signInEmail)), row("Billing email", dash(d.billingEmail)),
        row("Created", dash(d.createdAt)), row("Signed-in devices", dash(d.devices))),
      h("section", {}, h("h3", {}, "Plan and credits"),
        row("Plan", `${d.plan}${d.planSource === "manual" ? " (given by hand)" : d.planSource === "partner" ? " (partner access)" : ""}`),
        d.referral ? row("Referred by", `${d.referral.partner}${d.referral.code ? ` (${d.referral.code})` : ""} · ${d.referral.how} · ${date(d.referral.at)}${d.referral.counted ? "" : " · not counted"}`) : null,
        row("AI credits this month", `${d.credits.used} used of ${d.credits.total} · resets ${date(d.credits.resets)}`),
        h("div", { className: "acts" }, h("button", { type: "button", className: "ghost", disabled: !d.credits.used, on: { click: () => act("credits", { action: "reset" }, "Give this account all of this month's credits back?") } }, "Reset this month's credits"))),
      h("section", {}, h("h3", {}, "Subscription"),
        row("Status", badge(b.status)),
        row("Billing", provider ? `${provider} test · ${dash(b.plan)} · ${dash(b.interval)}${b.currency ? ` · ${b.currency}` : ""}` : "None"),
        row("Paid until", b.expiresAt ? `${date(b.expiresAt)}${b.willCancel ? " (won't renew)" : ""}` : "—"),
        row("Subscription", dash(b.subscription)),
        h("div", { className: "acts" },
          h("button", { type: "button", className: "ghost", disabled: !b.subscription, on: { click: () => act("sync") } }, `Sync from ${provider || "provider"}`),
          h("button", { type: "button", className: "danger", disabled: !b.subscription || b.status === "cancelled", on: { click: () => act("cancel", {}, `Cancel this subscription? ${provider || "The provider"} stops future renewals. The customer keeps access until the end of what they paid for.`) } }, "Cancel subscription"))),
      h("section", {}, h("h3", {}, "Payments"),
        d.payments.length
          ? h("table", { className: "mini" },
              h("thead", {}, h("tr", {}, ...["Date", "Amount", "For", "Status", ""].map((x) => h("th", {}, x)))),
              h("tbody", {}, ...d.payments.map((p) => {
                const left = p.amount - (p.refunded || 0);
                return h("tr", {},
                  h("td", {}, date(p.paidAt)),
                  h("td", {}, money(p.amount, p.currency), p.refunded ? h("small", { className: "bits" }, `${money(p.refunded, p.currency)} refunded`) : null),
                  h("td", {}, `${p.plan} · ${p.interval}`),
                  h("td", {}, badge(p.status), p.refundStatus ? h("small", { className: "bits" }, `refund ${p.refundStatus}`) : null),
                  h("td", {}, left > 0 ? h("button", { type: "button", className: "ghost", on: { click: () => refund(p, left) } }, "Refund") : null));
              })))
          : h("p", { className: "muted" }, "No payments yet.")),
      h("section", {}, h("h3", {}, "History"),
        d.log.length ? h("ul", { className: "log" }, ...d.log.map((x) => h("li", {}, h("span", {}, new Date(x.at).toLocaleString()), ` ${x.action}${x.detail ? `: ${x.detail}` : ""}`))) : h("p", { className: "muted" }, "Nothing done by an admin yet.")),
    ];
    detailBody.replaceChildren(...sections);
  }
  function refund(p, left) {
    const digits = currencyDigits(p.currency), unit = 10 ** digits;
    const typed = prompt(`Refund how much of this ${money(p.amount, p.currency)} payment? Up to ${money(left, p.currency)}.`, (left / unit).toFixed(digits));
    if (typed === null) return;
    const amount = Math.round(Number(String(typed).replace(/[^\d.]/g, "")) * unit);
    if (!(amount > 0 && amount <= left)) { detailStatus.textContent = `Enter an amount between ${money(1, p.currency)} and ${money(left, p.currency)}.`; return; }
    const providerName = p.provider === "stripe-test" ? "Stripe" : "Paystack";
    act("refund", { reference: p.reference, amount }, `Refund ${money(amount, p.currency)} through ${providerName}? This sends money back to the customer.`);
  }
  async function openDetail(id) {
    current = id;
    detailTitle.textContent = "Loading…";
    detailBody.replaceChildren();
    detailStatus.textContent = "";
    if (!dialog.open) dialog.showModal();
    try { render(await api(`/api/admin/users/${encodeURIComponent(id)}`)); }
    catch (e) { detailStatus.textContent = e.message; }
  }
  $("#detail-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  // ── partners (partners.mjs): each one's link, deal and numbers; payouts; referrals ──
  const ptDialog = $("#partner"), ptBody = $("#partner-body"), ptTitle = $("#partner-title"), ptStatus = $("#partner-status"), ptRows = $("#partners");
  const usd = (cents) => money(cents, "USD");
  const PAYS = { paid: "Paying subscribers", signup: "Verified sign-ups" };
  const STATUS = { verified: "Verified", subscribed: "Subscribed", refunded: "Refunded", "signed-up": "Signed up", linked: "Linked, no purchase", "not-counted": "Not counted" };
  let partnerId = "", partnerSettings = { countTest: false };
  const pbadge = (s) => h("span", { className: "pill " + ({ active: "active", paused: "pending", ended: "expired", verified: "active", subscribed: "pending", refunded: "attention", "not-counted": "expired" }[s] || "") }, STATUS[s] || s);
  async function loadPartners() {
    $("#pt-status").textContent = "Loading partners…";
    const r = await api("/api/admin/partners");
    partnerSettings = r.settings || partnerSettings;
    const t = r.totals;
    number("#pt-partners", t.partners); $("#pt-active").textContent = `${t.active} active`;
    number("#pt-clicks", t.clicks30); $("#pt-visitors").textContent = `${Number(t.visitors30 || 0).toLocaleString()} visitors`;
    number("#pt-signups", t.signups); number("#pt-subs", t.subscribers); number("#pt-verified", t.verified);
    $("#pt-owed").textContent = usd(t.owed); $("#pt-paid").textContent = `${usd(t.paid)} paid so far`;
    ptRows.replaceChildren(...r.partners.map((p) => h("tr", {},
      h("td", {}, h("span", {}, p.name), h("small", { className: "bits" }, p.email)),
      h("td", { className: "id" }, p.code),
      h("td", {}, p.dealText, h("small", { className: "bits" }, `${PAYS[p.pays]}${p.pays === "paid" ? ` · ${p.holdDays} day hold` : ""}${p.access ? ` · ${p.access} access` : ""}`)),
      h("td", {}, Number(p.stats.clicks).toLocaleString(), h("small", { className: "bits" }, `${Number(p.stats.clicks30).toLocaleString()} in 30 days`)),
      h("td", {}, p.stats.signups),
      h("td", {}, p.stats.subscribers, p.stats.pending ? h("small", { className: "bits" }, `${p.stats.pending} on hold`) : null),
      h("td", {}, p.stats.target ? `${p.stats.verified} / ${p.stats.target}` : p.stats.verified, p.stats.flagged ? h("small", { className: "bits" }, `${p.stats.flagged} flagged`) : null),
      h("td", {}, usd(p.stats.earned)),
      h("td", {}, usd(p.stats.owed)),
      h("td", {}, pbadge(p.status)),
      h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => openPartner(p.id) } }, "Details")))));
    if (!r.partners.length) ptRows.append(h("tr", {}, h("td", { colSpan: 11, className: "empty" }, "No partners yet. Add one with New partner.")));
    $("#pt-foot").textContent = `Each partner signs in at ${r.settings?.site || ""}/partners with their email to see their own dashboard. Pay partners outside StyleLift (bank transfer, Payoneer, PayPal), then record each payout here so it shows on their dashboard.${partnerSettings.countTest ? "" : " Test-mode payments aren't counted as subscribers on this server."}`;
    $("#pt-status").textContent = "Partners updated.";
  }
  /** The partner form: new (p null) or a change to p. */
  function partnerForm(p, onSave) {
    const field = (label, input, hint) => h("label", { className: "field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
    const input = (name, value, props = {}) => h("input", { name, value: value ?? "", ...props });
    const select = (name, value, options) => { const s = h("select", { name }, ...Object.entries(options).map(([v, t]) => h("option", { value: v }, t))); s.value = value; return s; };
    const d = p?.deal || { type: "per", amount: 1000, target: 15, cap: 0 };
    const f = {
      name: input("name", p?.name, { required: true, maxLength: 80, placeholder: "Ada Designs" }),
      email: input("email", p?.email, { type: "email", required: true, placeholder: "ada@example.com" }),
      code: input("code", p?.code, { required: true, maxLength: 32, placeholder: "ada", pattern: "[a-z0-9][a-z0-9\\-]{1,30}[a-z0-9]" }),
      pays: select("pays", p?.pays || "paid", { paid: "Paying subscribers", signup: "Verified sign-ups (free accounts)" }),
      type: select("type", d.type, { per: "An amount for each one", fixed: "A fixed amount at a target" }),
      amount: input("amount", (d.amount / 100).toString(), { type: "number", min: "0", step: "0.01", required: true }),
      target: input("target", String(d.target || 15), { type: "number", min: "1", step: "1" }),
      cap: input("cap", d.cap ? String(d.cap) : "", { type: "number", min: "0", step: "1", placeholder: "No limit" }),
      holdDays: input("holdDays", String(p?.holdDays ?? 14), { type: "number", min: "0", max: "120", step: "1" }),
      access: select("access", p ? p.access : "pro", { "": "None", pro: "Pro", team: "Team" }),
      status: select("status", p?.status || "active", { active: "Active", paused: "Paused (stops new referrals)", ended: "Ended (also removes access)" }),
      note: h("textarea", { name: "note", value: p?.note || "", maxLength: 500, rows: 2, placeholder: "Private note, for example what was agreed and where" }),
    };
    if (!p) f.name.addEventListener("input", () => { if (!f.code.dataset.typed) f.code.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32); });
    f.code.addEventListener("input", () => { f.code.dataset.typed = "1"; });
    const targetField = field("Target (verified)", f.target), capField = field("Most paid for", f.cap, "Leave empty for no limit");
    const holdField = field("Hold before verified (days)", f.holdDays, "Time for a refund to come first");
    const sync = () => { targetField.hidden = f.type.value !== "fixed"; capField.hidden = f.type.value !== "per"; holdField.hidden = f.pays.value !== "paid"; };
    f.type.addEventListener("change", sync); f.pays.addEventListener("change", sync);
    const preset = (type, amount, target) => h("button", { type: "button", className: "ghost", on: { click: () => { f.type.value = type; f.amount.value = String(amount); if (target) f.target.value = String(target); else f.cap.value = ""; f.pays.value = "paid"; sync(); } } }, type === "fixed" ? `$${amount} for ${target} verified` : `$${amount} for each verified`);
    const save = h("button", { type: "submit", className: "refresh" }, p ? "Save changes" : "Add partner");
    const form = h("form", { className: "pform", on: { submit: async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(Object.entries(f).filter(([k]) => p || k !== "status").map(([k, el]) => [k, el.value.trim()]));
      for (const k of ["target", "holdDays"]) if (body[k] !== "") body[k] = Number(body[k]);
      body.cap = body.cap === "" ? "" : Number(body.cap);
      body.amount = Number(body.amount);
      save.disabled = true;
      try { await onSave(body); } finally { save.disabled = false; }
    } } },
      h("div", { className: "grid2" }, field("Name", f.name), field("Email", f.email, "They sign in with this to see their dashboard"), field("Code", f.code, "Their link ends in ?ref= and this code"), field("Premium access", f.access, "Given to their account while the partnership runs")),
      h("div", { className: "acts" }, h("span", { className: "muted" }, "Quick fill:"), preset("fixed", 150, 15), preset("per", 10, 0)),
      h("div", { className: "grid2" }, field("What counts", f.pays), field("Deal", f.type), field("Amount (USD)", f.amount), targetField, capField, holdField, p ? field("Status", f.status) : null),
      field("Note", f.note),
      h("div", { className: "acts" }, save));
    sync();
    return form;
  }
  async function newPartner() {
    partnerId = "";
    ptTitle.textContent = "New partner";
    ptStatus.textContent = "";
    ptBody.replaceChildren(h("section", {}, partnerForm(null, async (body) => {
      ptStatus.textContent = "Adding…";
      try { const d = await api("/api/admin/partners", { method: "POST", body: JSON.stringify(body) }); partnerId = d.id; renderPartner(d); ptStatus.textContent = "Partner added. Send them their link and the dashboard address."; loadPartners().catch(() => {}); }
      catch (e) { ptStatus.textContent = e.message; }
    })));
    if (!ptDialog.open) ptDialog.showModal();
  }
  async function partnerAct(path, body, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    ptStatus.textContent = "Working…";
    try {
      renderPartner(await api(`/api/admin/partners/${encodeURIComponent(partnerId)}${path}`, { method: "POST", body: JSON.stringify(body || {}) }));
      ptStatus.textContent = "Done.";
      loadPartners().catch(() => {});
    } catch (e) { ptStatus.textContent = e.message; }
  }
  function renderPartner(d) {
    ptTitle.textContent = d.name;
    const s = d.stats;
    const copy = (text) => h("button", { type: "button", className: "ghost", on: { click: async (e) => { try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } catch { prompt("Copy:", text); } } } }, "Copy");
    const payoutForm = (() => {
      const amount = h("input", { type: "number", min: "0.01", step: "0.01", placeholder: "Amount (USD)", value: s.owed ? (s.owed / 100).toString() : "" });
      const when = h("input", { type: "date", value: new Date().toISOString().slice(0, 10), "aria-label": "Paid on" });
      const method = h("input", { placeholder: "How (Payoneer, bank…)", maxLength: 40 });
      const note = h("input", { placeholder: "Reference or note", maxLength: 200 });
      return h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); partnerAct("/payouts", { amount: Number(amount.value), date: when.value, method: method.value, note: note.value }, `Record a payout of ${usd(Math.round(Number(amount.value) * 100))} to ${d.name}? This only records it; send the money yourself.`); } } },
        amount, when, method, note, h("button", { type: "submit", className: "ghost" }, "Record payout"));
    })();
    const addForm = (() => {
      const email = h("input", { type: "email", placeholder: "Their StyleLift email", required: true });
      return h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); partnerAct("/referrals", { email: email.value.trim() }, `Count ${email.value.trim()} as referred by ${d.name}?`); } } },
        email, h("button", { type: "submit", className: "ghost" }, "Count by hand"));
    })();
    ptBody.replaceChildren(
      h("section", {}, h("h3", {}, "Link and deal"),
        h("div", { className: "kv" }, h("span", {}, "Link"), h("b", {}, d.link, " ", copy(d.link))),
        h("div", { className: "kv" }, h("span", {}, "Dashboard"), h("b", {}, `${location.origin}/partners`, " ", copy(`${location.origin}/partners`))),
        row("Code", d.code), row("Email", d.email), row("Deal", d.dealText), row("What counts", PAYS[d.pays] + (d.pays === "paid" ? `, verified after ${d.holdDays} days without a refund` : "")),
        row("Premium access", d.access || "None"), row("Status", pbadge(d.status)), row("Added", date(d.createdAt)), d.note ? row("Note", d.note) : null),
      h("section", {}, h("h3", {}, "Numbers"),
        row("Clicks", `${Number(s.clicks).toLocaleString()} (${Number(s.visitors).toLocaleString()} visitors)`),
        row("Sign-ups", s.signups), row("Subscribers", `${s.subscribers}${s.pending ? ` (${s.pending} still on hold)` : ""}${s.refunded ? ` · ${s.refunded} refunded` : ""}`),
        row("Verified", s.target ? `${s.verified} of ${s.target}` : s.verified),
        row("Earned", `${usd(s.earned)}${s.pendingEarnings ? ` · ${usd(s.pendingEarnings)} more once holds end` : ""}`),
        row("Paid", usd(s.paid)), row("Owed", usd(s.owed)),
        s.flagged || s.rejected ? row("Checks", `${s.flagged} flagged · ${s.rejected} not counted`) : null,
        partnerSettings.countTest ? null : h("p", { className: "muted" }, "Test-mode payments aren't counted as subscribers on this server.")),
      h("section", {}, h("h3", {}, "Payouts"),
        d.payouts.length ? h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Date", "Amount", "How", "Note", ""].map((x) => h("th", {}, x)))),
          h("tbody", {}, ...d.payouts.map((x) => h("tr", {}, h("td", {}, date(x.at)), h("td", {}, usd(x.amount)), h("td", {}, dash(x.method)), h("td", {}, dash(x.note)),
            h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => partnerAct("/payouts", { remove: x.id }, `Remove this ${usd(x.amount)} payout from the record?`) } }, "Remove"))))))
          : h("p", { className: "muted" }, "No payouts recorded yet."),
        payoutForm),
      h("section", {}, h("h3", {}, `Referrals (${d.referrals.length})`),
        d.referrals.length ? h("div", { className: "table-scroll" }, h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Email", "Came", "How", "Status", "Checks", ""].map((x) => h("th", {}, x)))),
          h("tbody", {}, ...d.referrals.map((r) => h("tr", {},
            h("td", {}, dash(r.email), h("small", { className: "bits" }, `${r.plan}${r.subscribedAt ? ` · paid ${date(r.subscribedAt)}` : ""}`)),
            h("td", {}, date(r.at)), h("td", {}, r.how),
            h("td", {}, pbadge(r.status), r.verifiesOn && r.status === "subscribed" ? h("small", { className: "bits" }, `verified on ${date(r.verifiesOn)}`) : null),
            h("td", {}, r.flags.length ? h("small", { className: "bits warn" }, r.flags.join("; ")) : ""),
            h("td", {}, h("button", { type: "button", className: r.rejected ? "ghost" : "danger", on: { click: () => partnerAct(`/referrals/${encodeURIComponent(r.account)}`, { action: r.rejected ? "restore" : "reject" }, r.rejected ? "Count this referral again?" : "Stop counting this referral for the partner? Use it for fakes, duplicates or self referrals.") } }, r.rejected ? "Count again" : "Don't count")))))))
          : h("p", { className: "muted" }, "Nobody has come through this partner yet."),
        h("p", { className: "muted" }, "Someone came through this partner but didn't use the link or code? Count their account by hand:"), addForm),
      h("section", {}, h("h3", {}, "Change"), partnerForm(d, async (body) => {
        ptStatus.textContent = "Saving…";
        if (body.code !== d.code && !confirm(`Change the code from ${d.code} to ${body.code}? Links with the old code will stop working.`)) { ptStatus.textContent = ""; return; }
        try { renderPartner(await api(`/api/admin/partners/${encodeURIComponent(partnerId)}`, { method: "POST", body: JSON.stringify(body) })); ptStatus.textContent = "Saved."; loadPartners().catch(() => {}); }
        catch (e) { ptStatus.textContent = e.message; }
      })),
    );
  }
  async function openPartner(id) {
    partnerId = id;
    ptTitle.textContent = "Loading…";
    ptBody.replaceChildren();
    ptStatus.textContent = "";
    if (!ptDialog.open) ptDialog.showModal();
    try { renderPartner(await api(`/api/admin/partners/${encodeURIComponent(id)}`)); }
    catch (e) { ptStatus.textContent = e.message; }
  }
  $("#pt-new").addEventListener("click", () => void newPartner());
  $("#partner-close").addEventListener("click", () => ptDialog.close());
  ptDialog.addEventListener("click", (e) => { if (e.target === ptDialog) ptDialog.close(); });

  // the two tabs: accounts and partners
  let tab = "accounts";
  const TABS = { accounts: ["Accounts & billing", "Manage StyleLift access and review subscription status."], partners: ["Partners", "Referral links, each partner's numbers, and what you owe them."], kits: ["Kits", "The kits gallery at /kits: add kits and design systems, upload their files, choose what's free."] };
  for (const b of document.querySelectorAll(".tab")) b.addEventListener("click", () => {
    tab = b.dataset.tab;
    for (const x of document.querySelectorAll(".tab")) x.setAttribute("aria-pressed", String(x === b));
    $("#tab-accounts").hidden = tab !== "accounts";
    $("#tab-partners").hidden = tab !== "partners";
    $("#tab-kits").hidden = tab !== "kits";
    [$("#intro-title").textContent, $("#intro-text").textContent] = TABS[tab];
    refresh().catch((e) => { (tab === "partners" ? $("#pt-status") : tab === "kits" ? $("#tab-kits") : status).textContent = e.message; });
  });

  async function refresh() {
    if (tab === "partners") return loadPartners();
    if (tab === "kits") return window.StyleLiftAdminKits?.load();
    await loadSummary(); await loadUsers();
  }
  async function signIn(candidate) {
    key = candidate;
    await api("/api/admin/summary");
    sessionStorage.setItem(keyName, key);
    showSignedIn(true); loginError.textContent = "";
    await refresh();
  }
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); loginError.textContent = "Checking access…";
    try { await signIn(keyInput.value); keyInput.value = ""; }
    catch (e) { key = ""; loginError.textContent = e.message; }
  });
  $("#logout").addEventListener("click", () => { sessionStorage.removeItem(keyName); key = ""; showSignedIn(false); });
  $("#refresh").addEventListener("click", () => refresh().catch((e) => { status.textContent = e.message; }));
  $("#prev").addEventListener("click", () => { page = Math.max(1, page - 1); loadUsers().catch((e) => { status.textContent = e.message; }); });
  $("#next").addEventListener("click", () => { page = Math.min(pages, page + 1); loadUsers().catch((e) => { status.textContent = e.message; }); });
  query.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { page = 1; loadUsers().catch((e) => { status.textContent = e.message; }); }, 250); });
  filter.addEventListener("change", () => { page = 1; loadUsers().catch((e) => { status.textContent = e.message; }); });
  if (key) signIn(key).catch(() => { sessionStorage.removeItem(keyName); key = ""; showSignedIn(false); });
  else showSignedIn(false);
})();
