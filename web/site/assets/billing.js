// Website account entry point: email-code sign-in, shared StyleLift account, and Paystack/Stripe checkout management.
(() => {
  const root = document.querySelector("#account-root");
  if (!root) return;
  const tokenKey = "stylelift-web-token";
  const query = new URLSearchParams(location.search);
  const returnedFromPayment = query.get("payment") === "return";
  const wanted = ["pro", "team"].includes(query.get("plan")) ? query.get("plan") : "";
  const intervalWanted = query.get("interval") === "annual" ? "annual" : "monthly";
  // ?next=/kits/<name>: signed in to download a kit, so back to it afterwards
  const next = /^\/kits\/[a-z0-9-]+$/.test(query.get("next") || "") ? query.get("next") : "";
  let token = sessionStorage.getItem(tokenKey) || "";
  let email = "";
  let emailToVerify = "";
  let config = { email: false };
  let billing = { enabled: false, mode: "test", plans: [], currency: "NGN" };
  let localPrices = { currency: "USD", approximate: false, prices: {} };
  let busy = false;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, kind, action) => {
    const node = el("button", `btn ${kind || "dark"}`, text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };
  async function api(path, body, withToken = true) {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(withToken && token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || `Request failed (${response.status}).`), { status: response.status, code: result.code });
    return result;
  }
  // a partner's link remembered by site.js (60 days): this signed-in account is counted for that partner (partners.mjs
  // decides whether it can be: new customers only, one partner each); it's forgotten once the server has answered
  async function claimReferral() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("sl-ref") || "null"); } catch { /* nothing kept */ }
    if (!saved?.code || !token) return;
    if (!(Date.now() - Number(saved.at) < 60 * 86400000)) { localStorage.removeItem("sl-ref"); return; }
    try {
      await api("/api/partners/claim", { code: saved.code, how: "link" });
      localStorage.removeItem("sl-ref");
    } catch { /* kept, to try again at the next sign-in or checkout */ }
  }
  function message(text, kind = "") {
    const note = el("p", `account-note ${kind}`, text);
    note.setAttribute("role", "status");
    return note;
  }
  function renderSignIn(note = "", kind = "bad") {
    root.replaceChildren();
    root.append(el("h2", "", "Sign in to StyleLift"));
    root.append(el("p", "", next ? "Sign in with your email to download the kit. It’s free: we’ll send you a one-time code, no password needed." : "Use your email address. We’ll send you a one-time code; no password needed."));
    const status = message(note, kind);
    if (note) root.append(status);
    if (!config.email) {
      root.append(message("Email sign-in is not available right now. Please try again later or contact StyleLift support.", "bad"));
      return;
    }
    const form = el("form", "account-form");
    form.noValidate = true;
    const label = el("label", "", emailToVerify ? "6-digit code" : "Email address");
    // the code: six boxes over one real input (code-field.js); a plain field if that script is missing
    const CodeField = emailToVerify ? window.StyleLiftCodeField : null;
    const code = CodeField ? CodeField({ id: "account-code", onComplete: () => form.requestSubmit() }) : null;
    const input = code ? code.input : el("input");
    input.required = true;
    if (emailToVerify) {
      input.id = "account-code";
      input.inputMode = "numeric";
      input.autocomplete = "one-time-code";
      if (!code) {
        input.maxLength = 6;
        input.placeholder = "Enter the code from your email";
      }
    } else {
      input.id = "account-email";
      input.type = "email";
      input.autocomplete = "email";
      input.placeholder = "you@example.com";
      input.value = email;
    }
    label.htmlFor = input.id;
    const submit = el("button", "btn primary", busy ? "Please wait…" : emailToVerify ? "Verify and sign in" : "Email me a sign-in code");
    submit.type = "submit";
    submit.disabled = busy;
    const actions = el("div", "account-actions");
    actions.append(submit);
    if (emailToVerify) actions.append(button("Use another email", "light", () => { emailToVerify = ""; renderSignIn(); }));
    form.append(label, code ? code.el : input, actions);
    const say = (text, kind) => {
      Object.assign(status, { className: `account-note ${kind}`, textContent: text });
      if (!status.isConnected) root.insertBefore(status, form);
    };
    if (emailToVerify && CodeField) {
      form.append(CodeField.resendLine(async () => {
        try {
          await api("/api/auth/start", { email: emailToVerify }, false);
          say(`We sent a new code to ${emailToVerify}. It expires in 10 minutes.`, "");
        } catch (error) {
          say(error instanceof Error ? error.message : String(error), "bad");
          throw error;
        }
      }));
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy) return;
      const value = input.value.trim();
      if (emailToVerify && value.length < 6) { say("Enter all 6 digits of the code from your email.", "bad"); input.focus(); return; }
      busy = true;
      try {
        if (!emailToVerify) {
          email = value;
          await api("/api/auth/start", { email }, false);
          emailToVerify = email;
          busy = false;
          renderSignIn(`We sent a code to ${email}. It expires in 10 minutes.`, "");
        } else {
          submit.textContent = "Checking…";
          submit.disabled = true;
          const result = await api("/api/auth/verify", { email: emailToVerify, code: value }, false);
          token = String(result.token || "");
          if (!token) throw new Error("Sign-in did not return an account token. Try again.");
          sessionStorage.setItem(tokenKey, token);
          email = String(result.email || emailToVerify);
          emailToVerify = "";
          busy = false;
          await claimReferral();
          if (next) { location.assign(next + "?signed=1#downloads"); return; }
          await renderAccount();
          if (wanted) await checkout(wanted, intervalWanted);
        }
      } catch (error) {
        busy = false;
        renderSignIn(error instanceof Error ? error.message : String(error));
      } finally {
        busy = false;
      }
    });
    root.append(form);
    if (wanted) root.append(message(`After sign-in, we’ll continue to the ${wanted === "pro" ? "Pro" : "Team"} ${intervalWanted === "annual" ? "yearly" : "monthly"} checkout.`));
      if (billing.mode === "test") root.append(message("Payment checkout is in test mode. Test checkouts do not collect real payments."));
    input.focus({ preventScroll: true });
  }
  function planButton(plan, interval, label) {
    const key = `${plan}-${interval === "annual" ? "annual" : "monthly"}`;
    if (!billing.plans.includes(key)) return null;
    const providerReady = localPrices.currency === "NGN" ? billing.providers?.paystack : billing.providers?.stripe;
    if (!providerReady) return null;
    const price = billing.prices?.[key];
    const amount = localPrices.prices?.[key] ?? (Number(price?.amount || 0) / 100);
    const formatted = new Intl.NumberFormat(navigator.language || "en", { style: "currency", currencyDisplay: "narrowSymbol", currency: localPrices.currency || "USD", ...(Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(amount);
    const shown = price ? `${localPrices.approximate ? "≈ " : ""}${formatted} · ${interval === "annual" ? "yearly" : "monthly"}` : label;
    return button(`${shown} · Continue`, plan === "pro" ? "primary" : "dark", () => void checkout(plan, interval));
  }
  async function checkout(plan, interval) {
    if (busy) return;
    const currency = localPrices.currency || "NGN";
    const providerReady = currency === "NGN" ? billing.providers?.paystack : billing.providers?.stripe;
    if (!providerReady) {
      renderAccount(currency === "NGN" ? "Paystack NGN test checkout isn't configured yet." : "Stripe test checkout isn't configured yet for this currency.", "bad");
      return;
    }
    busy = true;
    renderAccount(`Opening ${currency === "NGN" ? "Paystack" : "Stripe"} checkout…`);
    try {
      await claimReferral();
      const result = await api("/api/billing/checkout", { plan, interval, currency });
      const url = new URL(String(result.url || ""));
      const valid = result.provider === "stripe-test" ? url.origin === "https://checkout.stripe.com" : url.origin === "https://checkout.paystack.com";
      if (!valid) throw new Error("The payment provider returned an unexpected checkout address.");
      location.assign(url.href);
    } catch (error) {
      busy = false;
      await renderAccount(error instanceof Error ? error.message : String(error), "bad");
    }
  }
  async function signOut() {
    try { await api("/api/auth/signout", {}); } catch { /* the local session is cleared either way */ }
    token = "";
    sessionStorage.removeItem(tokenKey);
    email = "";
    renderSignIn("You’ve signed out.", "");
  }
  async function renderAccount(note = "", tone = "") {
    try {
      const account = await api("/api/account");
      email = String(account.email || email);
      let subscription = { active: false, plan: account.plan || "free", status: "free", manageAvailable: false };
      if (billing.enabled) {
        try { subscription = await api("/api/billing/subscription"); } catch { /* account view still works */ }
      }
      root.replaceChildren();
      root.append(el("h2", "", "Your StyleLift account"));
      root.append(el("p", "", email));
      const planName = String(subscription.plan || account.plan || "free");
      const status = String(subscription.status || "free");
      root.append(message(`Plan: ${planName[0].toUpperCase()}${planName.slice(1)} · ${status}`, status === "active" ? "ok" : ""));
      if (note) root.append(message(note, tone));
      if (billing.mode === "test") root.append(message("Checkout is in test mode; successful test payments do not collect real money."));
      const actions = el("div", "account-actions");
      if (subscription.manageAvailable) actions.append(button("Manage subscription", "dark", async () => {
        try {
          const result = await api("/api/billing/manage", {});
          const url = new URL(String(result.url || ""));
          const stripePortal = subscription.provider === "stripe-test" && url.origin === "https://billing.stripe.com";
          if (!stripePortal && url.origin !== "https://paystack.com") throw new Error("The payment provider returned an unexpected management address.");
          location.assign(url.href);
        } catch (error) { renderAccount(error instanceof Error ? error.message : String(error), "bad"); }
      }));
      actions.append(button("Sign out", "", () => void signOut()));
      root.append(actions);
      const offers = el("div", "account-billing");
      offers.append(el("h3", "", billing.enabled ? "Choose a plan" : "Checkout setup"));
      offers.append(message(localPrices.approximate ? `Approximate ${localPrices.currency} prices. ${localPrices.currency === "NGN" ? "Paystack" : "Stripe"} checkout uses ${localPrices.currency}.` : "NGN checkout is charged in naira through Paystack."));
      if (billing.enabled) {
        const pro = el("div", "plan-choice");
        const proText = el("div");
        proText.append(el("b", "", "Pro"), el("small", "", "For a single person"));
        pro.append(proText);
        const proActions = el("div", "account-actions");
        const pm = planButton("pro", "monthly", "Monthly");
        const pa = planButton("pro", "annual", "Yearly");
        if (pm) proActions.append(pm);
        if (pa) proActions.append(pa);
        pro.append(proActions);
        if (proActions.childElementCount) offers.append(pro);
        const team = el("div", "plan-choice");
        const teamText = el("div");
        teamText.append(el("b", "", "Team"), el("small", "", "For teams of up to five"));
        team.append(teamText);
        const teamActions = el("div", "account-actions");
        const tm = planButton("team", "monthly", "Monthly");
        const ta = planButton("team", "annual", "Yearly");
        if (tm) teamActions.append(tm);
        if (ta) teamActions.append(ta);
        team.append(teamActions);
        if (teamActions.childElementCount) offers.append(team);
        if (!proActions.childElementCount && !teamActions.childElementCount) offers.append(message(localPrices.currency === "NGN" ? "Paystack NGN test plans aren't configured yet. Choose another display currency to use Stripe test checkout." : "Stripe test checkout isn't configured for this currency yet."));
      } else offers.append(message("No payment provider is configured for checkout yet."));
      root.append(offers);
    } catch (error) {
      if (error?.status === 401) {
        token = "";
        sessionStorage.removeItem(tokenKey);
        renderSignIn(note || "Sign in to continue.", "");
      } else renderSignIn(error instanceof Error ? error.message : String(error));
    }
  }
  async function init() {
    try {
      [config, billing] = await Promise.all([api("/api/auth/config", undefined, false), api("/api/billing/status", undefined, false)]);
      if (billing.currency !== "NGN") billing.currency = "NGN";
      if (window.StyleLiftCurrency) {
        try { localPrices = await window.StyleLiftCurrency.prices(window.StyleLiftCurrency.get()); }
        catch { try { localPrices = await window.StyleLiftCurrency.prices("USD"); } catch { /* the plan buttons keep their labels */ } }
      }
    } catch {
      renderSignIn("Couldn’t load account settings. Check your connection and refresh the page.");
      return;
    }
  if (token) await claimReferral();
  if (token) await renderAccount(returnedFromPayment ? "Returned from checkout. The payment provider may take a moment to update your plan." : "");
  else renderSignIn(returnedFromPayment ? "Returned from checkout. Sign in to view your plan status." : "", "");
  }
  void init();
})();
