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
        row("Plan", `${d.plan}${d.planSource === "manual" ? " (given by hand)" : ""}`),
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

  async function refresh() {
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
