// The partner dashboard (/partners): sign in with the partner's email (the same code sign-in and the same browser tab
// token as /account), then the partner's link and code, their numbers, the last 30 days, the people they referred
// (masked emails) and their payouts. Everything comes from GET /api/partners/me (partners.mjs) and is put on the page as
// text, never as markup.
(() => {
  const root = document.querySelector("#partner-root");
  if (!root) return;
  const tokenKey = "stylelift-web-token";
  let token = sessionStorage.getItem(tokenKey) || "";
  let step = "email", email = "", busy = false, config = { email: false };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const add = (parent, ...kids) => { for (const k of kids) if (k) parent.append(k); return parent; };
  // ($150, as the deal is written: the same sign whatever the browser's region)
  const usd = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
  const day = (iso, year = true) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) : "");
  const count = (n) => Number(n || 0).toLocaleString();
  const plural = (n, one, many = one + "s") => `${count(n)} ${n === 1 ? one : many}`;
  async function api(path, body) {
    const r = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status}).`), { status: r.status, code: data.code, data });
    return data;
  }
  const card = (cls = "") => el("div", `account-card ${cls}`.trim());
  const note = (text, kind = "") => { const p = el("p", `account-note ${kind}`.trim(), text); p.setAttribute("role", "status"); return p; };
  const copyButton = (text, label = "Copy") => {
    const b = el("button", "btn light sm", label);
    b.type = "button";
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; setTimeout(() => { b.textContent = label; }, 1600); }
      catch { prompt("Copy this:", text); }
    });
    return b;
  };

  // ── sign-in: a code by email ──
  function renderSignIn(message = "", bad = false) {
    const box = card();
    add(box, el("h2", "", "Sign in to your partner dashboard"), el("p", "", "Use the email you partner with StyleLift on. We'll email you a one-time code; no password needed."));
    const status = note(message, bad ? "bad" : "");
    if (message) box.append(status);
    if (!config.email) { box.append(note("Email sign-in isn't available right now. Please try again later.", "bad")); root.replaceChildren(box); return; }
    const form = el("form", "account-form");
    form.noValidate = true;
    // the code: six boxes over one real input (code-field.js); a plain field if that script is missing
    const CodeField = step === "code" ? window.StyleLiftCodeField : null;
    const code = CodeField ? CodeField({ id: "partner-code", onComplete: () => form.requestSubmit() }) : null;
    const input = code ? code.input : el("input");
    input.required = true;
    if (step === "code") Object.assign(input, { id: "partner-code", inputMode: "numeric", autocomplete: "one-time-code" }, code ? {} : { maxLength: 6, placeholder: "Enter the code from your email" });
    else Object.assign(input, { id: "partner-email", type: "email", autocomplete: "email", placeholder: "you@example.com", value: email });
    const label = el("label", "", step === "code" ? "6-digit code" : "Email address");
    label.htmlFor = input.id;
    const go = el("button", "btn primary", busy ? "Please wait…" : step === "code" ? "Verify and sign in" : "Email me a sign-in code");
    go.type = "submit";
    go.disabled = busy;
    const actions = el("div", "account-actions");
    actions.append(go);
    if (step === "code") {
      const other = el("button", "btn light", "Use another email");
      other.type = "button";
      other.addEventListener("click", () => { step = "email"; renderSignIn(); });
      actions.append(other);
    }
    add(form, label, code ? code.el : input, actions);
    if (step === "code" && CodeField) {
      form.append(CodeField.resendLine(async () => {
        try {
          await api("/api/auth/start", { email });
          Object.assign(status, { className: "account-note", textContent: `We sent a new code to ${email}. It works for 10 minutes.` });
        } catch (err) {
          Object.assign(status, { className: "account-note bad", textContent: err.message });
          throw err;
        } finally {
          if (!status.isConnected) box.insertBefore(status, form);
        }
      }));
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      if (step === "code" && input.value.trim().length < 6) { Object.assign(status, { className: "account-note bad", textContent: "Enter all 6 digits of the code from your email." }); if (!status.isConnected) box.insertBefore(status, form); input.focus(); return; }
      busy = true;
      try {
        if (step === "email") {
          email = input.value.trim();
          await api("/api/auth/start", { email });
          step = "code";
          busy = false;
          renderSignIn(`We sent a code to ${email}. It works for 10 minutes.`);
        } else {
          go.textContent = "Checking…";
          go.disabled = true;
          const r = await api("/api/auth/verify", { email, code: input.value.trim() });
          token = String(r.token || "");
          sessionStorage.setItem(tokenKey, token);
          step = "email";
          busy = false;
          await load();
        }
      } catch (err) {
        busy = false;
        if (err.code === "expired") step = "email";
        renderSignIn(err.message, true);
      }
    });
    box.append(form);
    root.replaceChildren(box);
    input.focus({ preventScroll: true });
  }
  async function signOut() {
    try { await api("/api/auth/signout", {}); } catch { /* signed out here either way */ }
    token = "";
    sessionStorage.removeItem(tokenKey);
    renderSignIn("You've signed out.");
  }
  const signOutButton = () => { const b = el("button", "btn sm", "Sign out"); b.type = "button"; b.addEventListener("click", () => void signOut()); return b; };

  function renderNotPartner(who) {
    const box = card();
    add(box, el("h2", "", "No partner dashboard for this email"),
      el("p", "", `You're signed in as ${who}, which isn't set up as a StyleLift partner. If you signed up to partner with us under another email, sign out and use that one.`));
    box.append(add(el("div", "account-actions"), signOutButton()));
    root.replaceChildren(box);
  }

  // ── the dashboard ──
  // (said once under the label only where the label alone doesn't say it)
  const STATUS_HELP = {
    linked: "Already had an account; counts if they subscribe.",
    "not-counted": "A repeat, or a check failed.",
  };
  function tile(label, value, sub = "") {
    const t = el("div", "pd-tile");
    add(t, el("span", "", label), el("strong", "", value), sub ? el("small", "", sub) : null);
    return t;
  }
  function chart(series) {
    const most = Math.max(1, ...series.map((s) => s.visitors));
    const wrap = el("div", "pd-chart");
    const head = add(el("div", "pd-chart-head"), el("h3", "", "Visitors, last 30 days"), el("span", "", `${plural(series.reduce((n, s) => n + s.visitors, 0), "visitor")} · ${plural(series.reduce((n, s) => n + s.signups, 0), "sign-up")}`));
    const plot = el("div", "pd-plot");
    const axis = add(el("div", "pd-axis"), el("span", "", count(most)), el("span", "", "0"));
    const bars = el("ol", "pd-bars");
    const tip = el("div", "pd-tip");
    tip.hidden = true;
    const show = (li, s) => {
      tip.replaceChildren(el("b", "", day(s.day, false)), el("span", "", `${plural(s.visitors, "visitor")} · ${plural(s.clicks, "click")}`), el("span", "", `${plural(s.signups, "sign-up")} · ${plural(s.subscribers, "subscriber")}`));
      tip.hidden = false;
      // beside the day's bar (never over it, nor over the heading): to its right, or to its left near the right edge
      const box = plot.getBoundingClientRect(), r = li.getBoundingClientRect(), w = tip.offsetWidth;
      const right = r.right - box.left + 8, left = r.left - box.left - 8 - w;
      tip.style.left = `${right + w <= box.width || left < 0 ? Math.min(right, box.width - w) : left}px`;
    };
    for (const s of series) {
      const li = el("li");
      li.tabIndex = 0;
      li.setAttribute("aria-label", `${day(s.day, false)}: ${plural(s.visitors, "visitor")}, ${plural(s.clicks, "click")}, ${plural(s.signups, "sign-up")}, ${plural(s.subscribers, "subscriber")}`);
      const bar = el("i");
      bar.style.height = s.visitors ? `max(3px, ${(s.visitors / most) * 100}%)` : "0";
      if (s.signups) li.classList.add("has-signup");
      li.append(bar);
      li.addEventListener("pointerenter", () => show(li, s));
      li.addEventListener("focus", () => show(li, s));
      li.addEventListener("pointerleave", () => { tip.hidden = true; });
      li.addEventListener("blur", () => { tip.hidden = true; });
      bars.append(li);
    }
    add(plot, axis, bars, tip);
    const dates = add(el("div", "pd-dates"), el("span", "", day(series[0].day, false)), el("span", "", day(series[series.length - 1].day, false)));
    // the same numbers as a table, for screen readers and anyone who'd rather read them
    const more = el("details", "pd-table");
    more.append(el("summary", "", "Show as a table"));
    const table = el("table");
    const hr = el("tr");
    for (const h of ["Day", "Visitors", "Clicks", "Sign-ups", "Subscribers"]) hr.append(el("th", "", h));
    add(table, add(el("thead"), hr));
    const body = el("tbody");
    for (const s of [...series].reverse()) {
      const tr = el("tr");
      for (const v of [day(s.day, false), count(s.visitors), count(s.clicks), count(s.signups), count(s.subscribers)]) tr.append(el("td", "", v));
      body.append(tr);
    }
    table.append(body);
    more.append(table);
    return add(wrap, head, plot, dates, add(el("p", "pd-key"), el("i"), document.createTextNode("A dot under a day means someone signed up that day.")), more);
  }
  function renderDashboard(d) {
    const p = d.partner, s = d.stats, paidDeal = p.pays === "paid";
    const what = paidDeal ? "verified subscriber" : "verified sign-up";
    const parts = [];

    // who, the deal, the link
    const head = card("pd-head");
    add(head, add(el("div", "pd-hello"), el("h2", "", `Hi, ${p.name}`), el("span", `pd-deal ${p.status}`, p.status === "active" ? p.dealText : `${p.dealText} · ${p.status}`)));
    if (p.status === "paused") head.append(note("Your partnership is paused, so new visitors aren't counted for now. Everything you've earned stays."));
    if (p.status === "ended") head.append(note("This partnership has ended. Your numbers and payouts stay here."));
    const linkRow = el("div", "pd-link");
    const input = el("input");
    Object.assign(input, { readOnly: true, value: p.link });
    input.setAttribute("aria-label", "Your link");
    input.addEventListener("focus", () => input.select());
    add(linkRow, input, copyButton(p.link, "Copy link"));
    add(head, el("h3", "", "Your link"), linkRow,
      add(el("p", "pd-code"), document.createTextNode("Your code: "), el("b", "", p.code), document.createTextNode(" "), copyButton(p.code, "Copy code")),
      el("p", "pd-help", `Anyone who opens your link is remembered for ${p.windowDays} days in that browser, so it still counts if they sign up later. People who sign up in the Chrome extension can type your code instead.`));
    const deep = el("ul", "pd-deep");
    for (const [label, url] of [["Pricing page", p.links.pricing], ["Get started page", p.links.start]]) {
      const li = el("li");
      add(li, el("span", "", label), el("code", "", url), copyButton(url));
      deep.append(li);
    }
    head.append(deep);
    if (p.access) head.append(note(`Your account has ${p.access === "team" ? "Team" : "Pro"} access while we work together, so you can try everything you show.`, "ok"));
    parts.push(head);

    // the numbers
    const tiles = el("div", "pd-tiles");
    add(tiles,
      tile("Clicks", count(s.clicks), plural(s.visitors, "visitor")),
      tile("Sign-ups", count(s.signups), "new accounts through you"),
      tile("Subscribers", count(s.subscribers), s.pending ? `${count(s.pending)} still on hold` : s.refunded ? `${count(s.refunded)} refunded` : "paid for Pro or Team"),
      tile(paidDeal ? "Verified subscribers" : "Verified sign-ups", s.target ? `${count(s.verified)} of ${count(s.target)}` : count(s.verified), paidDeal ? `after a ${p.holdDays} day hold` : "one per person"),
      tile("Earned", usd(s.earned), s.pendingEarnings ? `${usd(s.pendingEarnings)} more once holds end` : "so far"),
      tile("Owed to you", usd(s.owed), `${usd(s.paid)} paid so far`));
    const numbers = card("pd-numbers");
    numbers.append(tiles);
    if (s.target) {
      const done = Math.min(s.verified, s.target);
      const meter = el("div", "pd-meter");
      meter.setAttribute("role", "progressbar");
      meter.setAttribute("aria-valuemin", "0");
      meter.setAttribute("aria-valuemax", String(s.target));
      meter.setAttribute("aria-valuenow", String(done));
      meter.setAttribute("aria-label", `${done} of ${s.target} ${what}s`);
      const fill = el("i");
      fill.style.width = `${(done / s.target) * 100}%`;
      const held = el("i", "held");
      held.style.width = `${(Math.min(s.pending, s.target - done) / s.target) * 100}%`;
      add(meter, fill, held);
      const left = s.target - done;
      add(numbers, add(el("div", "pd-goal"), el("b", "", left > 0 ? `${count(left)} more ${left === 1 ? what : what + "s"} to ${usd(p.deal.amount)}` : `Target reached: ${usd(p.deal.amount)} earned`), el("span", "", `${count(done)} of ${count(s.target)}${s.pending ? `, ${count(s.pending)} on hold` : ""}`)), meter);
    }
    numbers.append(chart(d.series));
    parts.push(numbers);

    // the people
    const people = card("pd-people");
    people.append(el("h3", "", `People you referred (${count(d.referrals.length)})`));
    if (d.referrals.length) {
      const scroll = el("div", "pd-scroll");
      const table = el("table");
      const hr = el("tr");
      for (const h of ["Who", "Came", "How", "Status"]) hr.append(el("th", "", h));
      add(table, add(el("thead"), hr));
      const body = el("tbody");
      for (const r of d.referrals) {
        const tr = el("tr");
        const status = add(el("td"), el("span", `pd-pill ${r.status}`, r.label), el("small", "", r.verifiesOn ? `Verified on ${day(r.verifiesOn)} if not refunded.` : STATUS_HELP[r.status] || ""));
        add(tr, el("td", "pd-who", r.who), el("td", "", day(r.at)), el("td", "", r.how === "code" ? "your code" : r.how === "link" ? "your link" : r.how), status);
        body.append(tr);
      }
      table.append(body);
      scroll.append(table);
      people.append(scroll);
    } else people.append(el("p", "", "Nobody yet. Share your link, and each person who signs up shows here."));
    parts.push(people);

    // payouts
    const pay = card("pd-pay");
    pay.append(el("h3", "", "Payouts"));
    if (d.payouts.length) {
      const list = el("ul", "pd-payouts");
      for (const x of d.payouts) list.append(add(el("li"), el("b", "", usd(x.amount)), el("span", "", [day(x.at), x.method].filter(Boolean).join(" · "))));
      pay.append(list);
    } else pay.append(el("p", "", s.owed ? `${usd(s.owed)} is owed to you. We'll pay it the way we agreed and it will show here.` : "No payouts yet. Once you've earned something, each payment shows here."));
    parts.push(pay);

    // how it's counted, plainly
    const how = card("pd-how");
    how.append(el("h3", "", "How we count"));
    const dl = el("dl");
    const rows = [
      ["Clicks", "Each visit through your link. Visitors counts each browser once a day; link preview bots aren't counted."],
      ["Sign-ups", "People who make a StyleLift account with their email after coming through your link or code."],
      ["Subscribers", "People you referred who then paid for Pro or Team. A payment refunded in full doesn't count."],
      paidDeal
        ? ["Verified", `A subscriber whose first payment is more than ${p.holdDays} days old and wasn't refunded. This is what your deal pays for.`]
        : ["Verified", "A sign-up through you, one per person. This is what your deal pays for."],
      ["Earned", p.deal.type === "fixed" ? `${usd(p.deal.amount)} once you reach ${count(p.deal.target)} ${what}s.` : `${usd(p.deal.amount)} for each ${what}${p.deal.cap ? `, up to ${count(p.deal.cap)}` : ""}.`],
      ["Fair play", "Each person counts once, for the first partner they came through. Your own account and people who already paid for StyleLift don't count."],
    ];
    for (const [t, dd] of rows) add(dl, el("dt", "", t), el("dd", "", dd));
    how.append(dl, add(el("div", "account-actions"), signOutButton()));
    parts.push(how);
    root.replaceChildren(...parts);
  }

  async function load() {
    try { renderDashboard(await api("/api/partners/me")); }
    catch (err) {
      if (err.status === 401) { token = ""; sessionStorage.removeItem(tokenKey); renderSignIn(); }
      else if (err.code === "not_partner") renderNotPartner(err.data?.email || "this email");
      else { const box = card(); add(box, el("h2", "", "Your dashboard didn't load"), note(err.message, "bad"), add(el("div", "account-actions"), signOutButton())); root.replaceChildren(box); }
    }
  }
  (async () => {
    try { config = await api("/api/auth/config"); } catch { /* shown as sign-in not available */ }
    if (token) await load();
    else renderSignIn();
  })();
})();
