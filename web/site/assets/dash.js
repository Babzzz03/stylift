// What the partner and scout dashboards share (/partners: partners.js, /scouts: scouts.js), as window.SLDash: elements
// made from text (never markup), money and dates written the way the deals are, the email code sign-in (the same browser
// tab token as /account), copy buttons and the last 30 days as bars or a table. Both pages are set in site/app.html with
// the admin's shell (admin.css, admin-ui.js); each page's own script draws its sections.
(() => {
  const UI = window.SLAdmin;
  if (!UI) return;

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
  /** A KPI tile: its label and icon, the number, a fact under it, and what it counts as its tooltip. */
  const tile = (label, icon, value, fact, tip, money = false) => h("div", { className: `kpi${money ? " money" : ""}`, "data-tip": tip },
    h("div", { className: "lab" }, h("span", {}, label), h("span", { className: "sq" }, UI.icon(icon))), h("strong", { title: value }, value), h("small", {}, fact || ""));
  const blankTile = () => h("div", { className: "kpi" }, h("div", { className: "lab" }, h("span", {}, h("span", { className: "sk" }))), h("strong", {}, h("span", { className: "sk" })), h("small", {}));

  // ── signing in with a code by email ──
  const tokenKey = "stylelift-web-token";
  /** The sign-in of one dashboard: label "Partners" or "Scouts" (under the logo), heading "Partner sign in", emailLabel
   *  "Partner email"; onIn() runs once signed in (also at the start when this tab is signed in already). */
  function session({ app, signin, box, label, heading, emailLabel, onIn }) {
    let token = sessionStorage.getItem(tokenKey) || "";
    let step = "email", email = "", busy = false, config = { email: false };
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
    const brand = () => h("div", { className: "brand" }, h("img", { src: "/assets/mark.png", alt: "", width: 32, height: 32 }), h("b", {}, "StyleLift"), h("small", {}, label));
    function showSignIn(message = "", bad = false) {
      app.hidden = true;
      signin.hidden = false;
      document.title = `${heading} | StyleLift`;
      const status = h("p", { className: `note${bad ? " bad" : ""}`, role: "status" }, message);
      const parts = [brand(), h("h2", {}, step === "code" ? "Check your email" : heading)];
      if (message) parts.push(status);
      if (!config.email) { parts.push(h("p", { className: "note bad" }, "Email sign-in isn't available right now. Please try again later.")); box.replaceChildren(...parts); return; }
      const form = h("form", { className: "login-form", noValidate: true });
      // the code: six boxes over one real input (code-field.js); a plain field if that script is missing
      const CodeField = step === "code" ? window.StyleLiftCodeField : null;
      const code = CodeField ? CodeField({ id: "dash-code", onComplete: () => form.requestSubmit() }) : null;
      const input = code ? code.input : h("input");
      input.required = true;
      if (step === "code") Object.assign(input, { id: "dash-code", inputMode: "numeric", autocomplete: "one-time-code" }, code ? {} : { maxLength: 6, placeholder: "6-digit code" });
      else Object.assign(input, { id: "dash-email", type: "email", autocomplete: "email", placeholder: "you@example.com", value: email });
      const go = h("button", { type: "submit", className: "refresh", disabled: busy }, busy ? "Please wait…" : step === "code" ? "Verify and sign in" : "Email me a code");
      const actions = h("div", { className: "login-acts" }, go,
        step === "code" ? h("button", { type: "button", className: "ghost", on: { click: () => { step = "email"; showSignIn(); } } }, "Use another email") : null);
      form.append(h("label", { className: "field", htmlFor: input.id }, h("span", {}, step === "code" ? "6-digit code" : emailLabel)), code ? code.el : input, actions);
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
            await onIn();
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
    const forget = () => { token = ""; step = "email"; sessionStorage.removeItem(tokenKey); };
    async function signOut(quiet = false) {
      try { await api("/api/auth/signout", {}); } catch { /* signed out here either way */ }
      forget();
      showSignIn(quiet ? "" : "You've signed out.");
    }
    /** Signed in, but this email has no dashboard here. */
    function notHere(title, text) {
      app.hidden = true;
      signin.hidden = false;
      box.replaceChildren(brand(), h("h2", {}, title), h("p", { className: "note" }, text),
        h("div", { className: "login-acts" }, h("button", { type: "button", className: "refresh", on: { click: () => void signOut(true) } }, "Use another email")));
    }
    async function start() {
      try { config = await api("/api/auth/config"); } catch { /* shown as sign-in not available */ }
      if (token) await onIn();
      else showSignIn();
    }
    return { api, showSignIn, signOut, forget, notHere, start };
  }

  // ── the last 30 days: one bar a day, a dot under a day with something else; the same numbers as a table ──
  const modes = {};
  const niceTop = (n) => { if (n <= 4) return 4; const p = 10 ** Math.floor(Math.log10(n)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= n); };
  /** o: { id, series, bar: key, dot: key, legend: [bar's name, dot's meaning], label (the bars' aria-label), tip(x),
   *  columns: [[key, heading]…] for the table, title, info, facts: [[key, one, many]…] for the totals, empty }. */
  function chartPanel(o) {
    const series = o.series, mode = modes[o.id] || "chart";
    const sum = (k) => series.reduce((n, x) => n + (x[k] || 0), 0);
    const top = niceTop(Math.max(0, ...series.map((x) => x[o.bar] || 0)));
    const bars = h("ol", { className: "bars", "aria-label": o.label });
    for (const x of series) {
      const said = o.tip(x);
      bars.append(h("li", { tabIndex: 0, className: x[o.dot] ? "signup" : "", "aria-label": said, "data-tip": said },
        h("i", { style: `height:${x[o.bar] ? `max(3px, ${(x[o.bar] / top) * 100}%)` : "0"}` })));
    }
    const chart = h("div", { className: "chart", hidden: mode !== "chart" },
      h("div", { className: "plot" }, h("div", { className: "axis", "aria-hidden": "true" }, h("span", {}, count(top)), h("span", {}, count(top / 2)), h("span", {}, "0")), bars,
        sum(o.bar) ? null : h("p", { className: "plot-empty" }, o.empty)),
      h("div", { className: "dates", "aria-hidden": "true" }, h("span", {}, day(series[0].day, false)), h("span", {}, day(series[series.length - 1].day, false))),
      h("p", { className: "legend" }, h("span", {}, h("i", { className: "sw" }), o.legend[0]), h("span", {}, h("i", { className: "dot" }), o.legend[1])));
    const rows = [...series].reverse().map((x) => h("tr", {}, h("td", {}, day(x.day, false)), ...o.columns.map(([k]) => h("td", { className: "r" }, count(x[k])))));
    const table = h("div", { className: "chart-table", hidden: mode !== "table" },
      h("table", { className: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Day"), ...o.columns.map(([, t]) => h("th", { className: "r" }, t)))), h("tbody", {}, rows)));
    const seg = h("div", { className: "seg", role: "group", "aria-label": "Show as" });
    for (const [m, icon, label] of [["chart", "chart-column", "Chart"], ["table", "table-2", "Table"]]) {
      seg.append(h("button", { type: "button", "aria-pressed": String(mode === m), "aria-label": label, "data-tip": label, on: { click: () => {
        modes[o.id] = m;
        chart.hidden = m !== "chart";
        table.hidden = m !== "table";
        for (const b of seg.children) b.setAttribute("aria-pressed", String(b === seg.children[m === "chart" ? 0 : 1]));
      } } }, UI.icon(icon)));
    }
    return h("section", { className: "panel ov-chart" },
      h("div", { className: "panel-head" },
        h("h2", {}, o.title, UI.info(o.info)),
        h("p", { className: "facts" }, ...o.facts.map(([k, one, many = one + "s"]) => h("span", {}, h("b", {}, count(sum(k))), ` ${sum(k) === 1 ? one : many}`))),
        h("span", { className: "grow" }), seg),
      h("div", { className: "pbody" }, chart, table));
  }

  window.SLDash = { h, usd, day, count, plural, share, copyButton, tile, blankTile, session, chartPanel };
})();
