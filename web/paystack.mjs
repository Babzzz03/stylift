// Paystack subscription checkout for development only. This module deliberately accepts test keys only;
// live billing must wait for durable storage, reviewed billing terms, and a separate live-mode implementation.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PLANS, isExact, pricesIn } from "./prices.mjs";
import { currencyFor, whereIs } from "./geo.mjs";

const API = "https://api.paystack.co";
const FX_API = "https://open.er-api.com/v6/latest/NGN";
const FX_CACHE_MS = 24 * 60 * 60 * 1000;
const CURRENCY = "NGN";
// naira amounts from prices.mjs: each Paystack plan must be made at exactly its amount
const PLAN_SPECS = Object.fromEntries(Object.entries(PLANS).map(([key, p]) => [key, { plan: p.plan, interval: p.interval, planEnv: `PAYSTACK_TEST_PLAN_${p.plan.toUpperCase()}_${p.interval.toUpperCase()}_NGN`, naira: p.naira }]));
const offerKey = (plan, interval) => `${plan === "team" ? "team" : "pro"}:${interval}`;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function paystackTestSettings(env = process.env) {
  const key = String(env.PAYSTACK_TEST_SECRET_KEY || "");
  const plans = Object.fromEntries(Object.entries(PLAN_SPECS).map(([k, plan]) => {
    // Keep the original Render variable names working; accept the explicit _NGN names too.
    const legacyName = plan.planEnv.replace(/_NGN$/, "");
    return [k, String(env[plan.planEnv] || env[legacyName] || "")];
  }));
  // Paystack's API takes kobo. Prices are fixed in source and the test plans must match them.
  const amounts = Object.fromEntries(Object.entries(PLAN_SPECS).map(([k, plan]) => [k, plan.naira * 100]));
  const validKey = /^sk_test_[A-Za-z0-9]+$/.test(key);
  return {
    key: validKey ? key : "",
    webhookSecret: String(env.PAYSTACK_TEST_WEBHOOK_SECRET || ""),
    plans,
    amounts,
    // Pro's two plans turn checkout on; Team's are offered once both of its codes are set too
    enabled: validKey && !!plans["pro:monthly"] && !!plans["pro:annual"] && amounts["pro:monthly"] > 0 && amounts["pro:annual"] > 0,
  };
}

function matchesHex(expected, supplied) {
  if (!/^[0-9a-f]{128}$/i.test(String(supplied || ""))) return false;
  const a = Buffer.from(expected, "hex"), b = Buffer.from(supplied, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Paystack's timestamped webhook signature, plus its legacy test-key signature during migration. */
export function verifyPaystackTestSignature(raw, headers, { key, webhookSecret }, now = Math.floor(Date.now() / 1000)) {
  const modern = headers["paystack-signature"];
  if (modern && webhookSecret) {
    let timestamp = null;
    const signatures = [];
    for (const item of String(modern).split(",")) {
      const cut = item.indexOf("=");
      if (cut < 0) continue;
      const name = item.slice(0, cut).trim(), value = item.slice(cut + 1).trim();
      if (name === "t" && timestamp === null && /^\d+$/.test(value)) timestamp = Number(value);
      else if (name === "v1") {
        const colon = value.indexOf(":");
        if (colon >= 0) signatures.push(value.slice(colon + 1));
      }
    }
    if (timestamp !== null && Math.abs(now - timestamp) <= 300) {
      const expected = createHmac("sha512", webhookSecret).update(`${timestamp}.`).update(raw).digest("hex");
      if (signatures.some((candidate) => matchesHex(expected, candidate))) return true;
    }
  }
  const legacy = headers["x-paystack-signature"];
  if (legacy && key) {
    const expected = createHmac("sha512", key).update(raw).digest("hex");
    if (matchesHex(expected, legacy)) return true;
  }
  return false;
}

function addCycle(date, interval) {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return "";
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (interval === "annual") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString();
}

export function createPaystack({ send, readBody, ledger, accounts, settings = paystackTestSettings(), now = Date.now, fetcher = fetch, log = (m) => console.error(m) }) {
  const checkoutAttempts = new Map();
  let fxCache = null;
  let fxPending = null;
  const data = () => {
    ledger.data.paystack ||= { pending: {}, events: {} };
    ledger.data.paystack.pending ||= {};
    ledger.data.paystack.events ||= {};
    return ledger.data.paystack;
  };
  // answers and says so: the server stops looking for another handler (a falsy return used to fall through to a second answer)
  const reply = (res, status, body) => { send(res, status, body, undefined, { "cache-control": "no-store" }); return true; };
  const api = async (method, path, body) => {
    const response = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${settings.key}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.status) throw new Error(`Paystack: ${String(result?.message || `answered ${response.status}`).slice(0, 160)}`);
    return result.data;
  };
  const rates = async () => {
    if (fxCache && now() - fxCache.fetchedAt < FX_CACHE_MS) return fxCache;
    if (fxPending) return fxPending;
    fxPending = (async () => {
      try {
        const response = await fetcher(FX_API, { signal: AbortSignal.timeout(10000) });
        const result = await response.json().catch(() => null);
        if (!response.ok || result?.result !== "success" || result.base_code !== CURRENCY || !result.rates || typeof result.rates !== "object") throw new Error("Exchange rate service did not return NGN rates.");
        fxCache = { fetchedAt: now(), updatedAt: String(result.time_last_update_utc || ""), rates: result.rates };
      } catch (error) {
        if (!fxCache) log(`Local price conversion unavailable: ${error instanceof Error ? error.message : "exchange rate service error"}`);
      } finally { fxPending = null; }
      return fxCache;
    })();
    return fxPending;
  };
  /** An error the admin sees as it is. */
  const fail = (status, message) => Object.assign(new Error(message), { status, extra: {} });
  const configFor = (key) => PLAN_SPECS[key] ? { ...PLAN_SPECS[key], amount: Number(settings.amounts?.[key] || 0) } : null;
  const offers = () => Object.keys(PLAN_SPECS).filter((k) => settings.plans[k] && Number(settings.amounts?.[k] || 0) > 0 && (!k.startsWith("team:") || (settings.plans["team:monthly"] && settings.plans["team:annual"] && settings.amounts?.["team:monthly"] && settings.amounts?.["team:annual"])));
  /** A payment on the account's own list (each reference once), for the admin's history and refunds. */
  const recordPayment = (account, verified, offer) => {
    const list = account.payments || (account.payments = []);
    if (list.some((p) => p.reference === verified.reference)) return;
    list.push({
      reference: verified.reference,
      amount: verified.amount,
      currency: verified.currency || CURRENCY,
      paidAt: verified.paid_at || new Date(now()).toISOString(),
      plan: offer.plan,
      interval: offer.interval,
      provider: "paystack-test", // (partners.mjs leaves test payments out on the real site)
      status: "paid",
      refunded: 0,
    });
    if (list.length > 60) account.payments = list.slice(-60);
  };
  const paystackOn = () => settings.enabled && !!ledger?.persistent;
  const publicStatus = () => ({
    enabled: paystackOn(), mode: "test",
    plans: offers().map((k) => k.replace(":", "-")), currency: CURRENCY,
    prices: Object.fromEntries(Object.entries(settings.amounts || {}).filter(([, amount]) => Number(amount) > 0).map(([key, amount]) => [key.replace(":", "-"), { amount: Number(amount), currency: CURRENCY }])),
  });
  const updateAccount = async (id, plan, billing) => {
    if (!id || !ledger.data.accounts[id]) return false;
    const account = await ledger.account(id);
    account.plan = plan;
    account.billing = { ...(account.billing || {}), ...billing };
    await ledger.save();
    return true;
  };

  async function activate(reference, verified, eventData) {
    const store = data();
    const pending = store.pending[reference];
    if (!pending || verified?.reference !== reference || verified?.status !== "success") return false;
    const key = offerKey(pending.plan, pending.interval);
    const config = configFor(key);
    const planCode = settings.plans[key];
    const verifiedPlan = verified.plan_object?.plan_code || eventData?.plan?.plan_code || "";
    const planInterval = pending.interval === "annual" ? "annually" : "monthly";
    if (!config || verified.amount !== config.amount || verified.currency !== CURRENCY || verifiedPlan !== planCode || (verified.plan_object?.interval && verified.plan_object.interval !== planInterval) || (verified.plan_object?.currency && verified.plan_object.currency !== CURRENCY)) return false;
    const sub = verified.subscription || eventData?.subscription || {};
    const expiresAt = sub.next_payment_date || addCycle(verified.paid_at || now(), pending.interval);
    const account = ledger.data.accounts[pending.accountId];
    if (!account) return false;
    account.plan = config.plan;
    delete account.planSource;
    recordPayment(account, verified, config);
    account.billing = {
      ...(account.billing || {}),
      provider: "paystack-test",
      email: pending.email,
      plan: config.plan,
      interval: pending.interval,
      status: "active",
      reference,
      subscriptionCode: sub.subscription_code || account.billing?.subscriptionCode || "",
      expiresAt,
      willCancel: false,
    };
    delete store.pending[reference];
    await ledger.save();
    return true;
  }

  async function handleWebhook(req, res) {
    if (!paystackOn() || req.method !== "POST") return reply(res, 404, { error: "Not found." });
    let raw;
    try { raw = Buffer.from(await readBody(req, 128000), "utf8"); }
    catch { return reply(res, 413, { error: "Webhook too large." }); }
    if (!verifyPaystackTestSignature(raw, req.headers, settings)) return reply(res, 401, { error: "Invalid webhook signature." });
    let event;
    try { event = JSON.parse(raw.toString("utf8")); } catch { return reply(res, 400, { error: "Bad webhook body." }); }
    if (event?.data?.domain !== "test") return reply(res, 200, { received: true });
    const store = data();
    const digest = createHmac("sha256", "stylelift-paystack-test-event").update(raw).digest("hex");
    if (store.events[digest]) return reply(res, 200, { received: true, duplicate: true });
    try {
      const d = event.data || {};
      if (event.event === "charge.success") {
        const reference = String(d.reference || "");
        const pending = store.pending[reference];
        const knownId = pending?.accountId || ledger.findBillingSubscription(d.subscription?.subscription_code || "");
        if (pending && knownId) {
          const verified = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
          await activate(reference, verified, d);
        } else if (knownId && d.status === "success") {
          const account = ledger.data.accounts[knownId];
          const interval = account?.billing?.interval || "monthly";
          const key = offerKey(account?.billing?.plan, interval);
          const expected = configFor(key);
          if (!expected || !settings.plans[key]) throw new Error("Recurring test transaction has no matching configured NGN plan.");
          const verified = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
          const expectedPlan = settings.plans[key];
          if (verified?.reference !== reference || verified?.status !== "success" || verified.amount !== expected.amount || verified.currency !== CURRENCY || verified.plan_object?.plan_code !== expectedPlan) throw new Error("Recurring test transaction did not match its configured plan.");
          const sub = d.subscription || {};
          recordPayment(account, verified, expected);
          await updateAccount(knownId, expected.plan, { status: "active", expiresAt: sub.next_payment_date || addCycle(verified.paid_at || now(), interval), willCancel: false });
        }
      } else if (event.event === "subscription.create") {
        const email = String(d.customer?.email || "").toLowerCase();
        const id = ledger.findBillingEmail(email);
        const code = String(d.plan?.plan_code || "");
        const key = Object.keys(settings.plans).find((k) => settings.plans[k] && settings.plans[k] === code);
        const interval = key ? PLAN_SPECS[key].interval : undefined;
        const pending = Object.entries(store.pending).find(([, p]) => p.accountId === id && key === offerKey(p.plan, p.interval));
        if (pending) {
          const [reference] = pending;
          const verified = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
          await activate(reference, verified, d);
        } else if (id && interval) {
          const existing = ledger.data.accounts[id].billing || {};
          if (existing.provider === "paystack-test" && existing.status === "active" && existing.email === email && existing.interval === interval && offerKey(existing.plan, existing.interval) === key && (!existing.subscriptionCode || existing.subscriptionCode === d.subscription_code)) {
            await updateAccount(id, PLAN_SPECS[key].plan, { provider: "paystack-test", email, interval, status: "active", subscriptionCode: d.subscription_code || existing.subscriptionCode || "", expiresAt: d.next_payment_date || existing.expiresAt || addCycle(now(), interval), willCancel: false });
          }
        }
      } else if (/^refund\./.test(event.event)) {
        // a refund Paystack has dealt with: its payment says so
        const ref = String(d.transaction_reference || d.transaction?.reference || "");
        for (const a of Object.values(ledger.data.accounts)) {
          const p = (a.payments || []).find((x) => x.reference === ref);
          if (p) p.refundStatus = event.event.slice(7);
        }
      } else {
        const sub = d.subscription || d;
        const code = String(sub.subscription_code || "");
        const id = ledger.findBillingSubscription(code) || ledger.findBillingEmail(String(d.customer?.email || ""));
        if (id) {
          const account = ledger.data.accounts[id];
          if (event.event === "subscription.not_renew") await updateAccount(id, account.plan, { status: "non-renewing", willCancel: true, expiresAt: sub.next_payment_date || account.billing?.expiresAt || "" });
          else if (event.event === "subscription.disable") {
            // stopped: what was paid for stays until the end of its period (the ledger moves it to free then)
            const until = account.billing?.expiresAt;
            const paidUp = until && Date.parse(until) > now();
            await updateAccount(id, paidUp ? account.plan : "free", { status: paidUp ? "cancelled" : String(sub.status || "cancelled"), willCancel: true, expiresAt: paidUp ? until : "" });
          }
          else if (event.event === "invoice.update" && (d.paid === true || d.status === "success")) await updateAccount(id, "pro", { status: "active", expiresAt: d.period_end || sub.next_payment_date || account.billing?.expiresAt || "" });
          else if (event.event === "invoice.payment_failed") {
            const ended = !account.billing?.expiresAt || Date.parse(account.billing.expiresAt) <= now();
            await updateAccount(id, ended ? "free" : account.plan, { status: "attention" });
          }
        }
      }
      store.events[digest] = now();
      const entries = Object.entries(store.events);
      if (entries.length > 2000) store.events = Object.fromEntries(entries.slice(-1500));
      await ledger.save();
      return reply(res, 200, { received: true });
    } catch (e) {
      log(`Paystack test webhook processing failed: ${e instanceof Error ? e.message : "unknown error"}`);
      return reply(res, 500, { error: "Could not process webhook." });
    }
  }

  const subscriptionOf = (id) => {
    const code = ledger.data.accounts[id]?.billing?.subscriptionCode;
    if (!code) throw fail(409, "This account has no Paystack subscription.");
    return code;
  };
  const askPaystack = (method, path, body) => api(method, path, body).catch((e) => { throw fail(502, e instanceof Error ? e.message : "Paystack didn't answer."); });
  const day = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");
  const admin = {
    on: paystackOn,
    /** Paystack's word on the subscription: its status and next payment date. */
    async sync(id) {
      const code = subscriptionOf(id), a = ledger.data.accounts[id];
      const s = await askPaystack("GET", `/subscription/${encodeURIComponent(code)}`);
      const status = String(s.status || "unknown");
      const until = s.next_payment_date || a.billing.expiresAt || "";
      const over = (status === "cancelled" || status === "completed") && (!until || Date.parse(until) <= now());
      await updateAccount(id, over ? "free" : a.plan, { status: status === "non-renewing" ? "cancelled" : status, willCancel: status !== "active", expiresAt: until });
      return `Paystack: ${status}${until ? `, paid until ${day(until)}` : ""}`;
    },
    /** Stop renewals; what was paid for stays until the end of its period. */
    async cancel(id) {
      const code = subscriptionOf(id), a = ledger.data.accounts[id];
      const s = await askPaystack("GET", `/subscription/${encodeURIComponent(code)}`);
      if (s.status !== "cancelled") await askPaystack("POST", "/subscription/disable", { code, token: s.email_token });
      const until = a.billing.expiresAt || s.next_payment_date || "";
      await updateAccount(id, a.plan, { status: "cancelled", willCancel: true, expiresAt: until });
      return `cancelled${until ? `, access until ${day(until)}` : ""}`;
    },
    /** Money back for one payment, all of it or part (in the currency's smallest unit). */
    async refund(id, body) {
      const a = ledger.data.accounts[id];
      const p = (a.payments || []).find((x) => x.reference === String(body?.reference || ""));
      if (!p) throw fail(404, "That payment isn't on this account.");
      const left = p.amount - (p.refunded || 0);
      const amount = body?.amount === undefined ? left : Math.round(Number(body.amount));
      if (!(amount > 0 && amount <= left)) throw fail(400, `Refund between 1 and ${left} (what's left of this payment, in cents).`);
      const r = await askPaystack("POST", "/refund", { transaction: p.reference, amount });
      p.refunded = (p.refunded || 0) + amount;
      p.status = p.refunded >= p.amount ? "refunded" : "partly refunded";
      p.refundStatus = String(r?.status || "pending");
      await ledger.save();
      return `refunded ${(amount / 100).toFixed(2)} ${p.currency} of payment …${p.reference.slice(-6)}`;
    },
  };

  return {
    on: paystackOn,
    publicStatus,
    getRates: rates,
    admin,
    async handle(req, res, path, ip) {
      if (path === "/api/paystack/webhook") return handleWebhook(req, res);
      if (path === "/api/pricing/currency" && req.method === "GET") {
        const query = new URL(req.url, "https://stylelift.org").searchParams;
        let currency = String(query.get("currency") || "").toUpperCase();
        // currency=auto: the visitor's own, from where they are (geo.mjs); tz is the browser's time zone
        const where = currency === "AUTO" ? whereIs(req.headers, query.get("tz") || "") : null;
        if (where) currency = currencyFor(where.country);
        if (!/^[A-Z]{3}$/.test(currency)) return reply(res, 400, { error: "Choose a valid currency code." });
        const place = where ? { country: where.country, from: where.from } : {};
        if (isExact(currency)) return reply(res, 200, { currency, approximate: false, ...place, prices: pricesIn(currency) });
        const exchange = await rates();
        const prices = pricesIn(currency, exchange?.rates);
        // no rate for their currency right now: a visitor who didn't choose one sees dollars, which need none
        if (!prices && where) return reply(res, 200, { currency: "USD", approximate: false, ...place, prices: pricesIn("USD") });
        if (!prices) return reply(res, 503, { error: "A conversion rate is not available right now." });
        return reply(res, 200, { currency, approximate: true, updatedAt: exchange.updatedAt, ...place, prices });
      }
      if (path === "/api/billing/status" && req.method === "GET") return reply(res, 200, publicStatus());
      if (!/^\/api\/billing\/(checkout|manage|subscription)$/.test(path)) return false;
      if (path.endsWith("/subscription")) {
        if (req.method !== "GET") return reply(res, 405, { error: "Not allowed." });
        if (!paystackOn()) return reply(res, 200, { enabled: false, active: false });
        const id = accounts.find(req);
        if (!id) return reply(res, 401, { error: "This StyleLift account isn't known here.", code: "account" });
        const account = await ledger.account(id), billing = account.billing || {};
        return reply(res, 200, { enabled: true, active: account.plan !== "free", plan: account.plan, status: billing.status || "free", interval: billing.interval || "", willCancel: !!billing.willCancel, manageAvailable: billing.provider === "paystack-test" && !!billing.subscriptionCode, provider: billing.provider || "paystack-test", currency: billing.currency || CURRENCY });
      }
      if (req.method !== "POST") return reply(res, 405, { error: "Not allowed." });
      if (!paystackOn()) return reply(res, 503, { error: "Paystack test checkout isn't configured yet.", code: "off" });
      if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return reply(res, 415, { error: "Bad request." });
      const id = accounts.find(req);
      if (!id) return reply(res, 401, { error: "This StyleLift account isn't known here.", code: "account" });
      let body;
      try { body = JSON.parse(await readBody(req, 4096)); } catch { return reply(res, 400, { error: "Bad request." }); }
      const account = await ledger.account(id);
      if (path.endsWith("/manage")) {
        if (account.billing?.provider !== "paystack-test" || !account.billing.subscriptionCode) return reply(res, 409, { error: "There isn't an active Paystack test subscription to manage." });
        try {
          const result = await api("GET", `/subscription/${encodeURIComponent(account.billing.subscriptionCode)}/manage/link`);
          if (!/^https:\/\/paystack\.com\/manage\/subscriptions\//.test(result.link || "")) throw new Error("Invalid management URL.");
          return reply(res, 200, { url: result.link });
        } catch { return reply(res, 502, { error: "Couldn't open the Paystack subscription manager." }); }
      }
      // the plan follows the person, not the browser: checkout is for a signed-in account, billed to its email
      const email = String(account.email || "").trim().toLowerCase();
      if (!email) return reply(res, 401, { error: "Sign in to StyleLift first, so your plan follows you to every device.", code: "signin" });
      const interval = String(body.interval || "");
      const currency = String(body.currency || CURRENCY).toUpperCase();
      const key = offerKey(String(body.plan || "pro"), interval);
      if (currency !== CURRENCY || !EMAIL.test(email) || email.length > 254 || !offers().includes(key)) return reply(res, 400, { error: "Paystack checkout is available for NGN plans. Choose a plan and interval." });
      if (account.plan !== "free" && account.billing?.status === "active") return reply(res, 409, { error: "This account already has a paid plan." });
      if (account.billing?.status === "pending" && data().pending[account.billing.reference] && now() - Date.parse(data().pending[account.billing.reference].createdAt) < 3600000) return reply(res, 409, { error: "A Paystack test checkout is already waiting for this account." });
      const tries = (checkoutAttempts.get(id) || []).filter((at) => now() - at < 3600000);
      if (tries.length >= 4) return reply(res, 429, { error: "Too many test checkouts. Try again later." });
      tries.push(now());
      checkoutAttempts.set(id, tries);
      const existing = ledger.findBillingEmail(email);
      if (existing && existing !== id) return reply(res, 409, { error: "That billing email is already linked to another StyleLift account." });
      const reference = `sl_${randomBytes(18).toString("hex")}`;
      const plan = configFor(key);
      data().pending[reference] = { accountId: id, email, plan: plan.plan, interval, createdAt: new Date(now()).toISOString() };
      account.billing = { ...(account.billing || {}), provider: "paystack-test", email, plan: plan.plan, interval, status: "pending", reference };
      await ledger.save();
      try {
        const result = await api("POST", "/transaction/initialize", {
          email,
          amount: plan.amount,
          currency: CURRENCY,
          plan: settings.plans[key],
          reference,
          callback_url: "https://stylelift.org/billing/complete",
          metadata: { stylelift_account: id, stylelift_plan: plan.plan, stylelift_interval: interval },
        });
        if (!/^https:\/\/checkout\.paystack\.com\//.test(result.authorization_url || "")) throw new Error("Invalid checkout URL.");
        return reply(res, 200, { url: result.authorization_url, reference, mode: "test" });
      } catch (e) {
        delete data().pending[reference];
        account.billing.status = "checkout-failed";
        await ledger.save();
        log(`Paystack test checkout could not start: ${e instanceof Error ? e.message : "unknown error"}`);
        return reply(res, 502, { error: "Paystack test checkout couldn't start. Check the test plan and key settings." });
      }
    },
  };
}
