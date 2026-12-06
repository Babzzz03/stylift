// Paystack subscription checkout for development only. This module deliberately accepts test keys only;
// live billing must wait for durable storage, reviewed billing terms, and a separate live-mode implementation.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const API = "https://api.paystack.co";
const CURRENCY = "USD";
const PLAN_PRICES = {
  monthly: { amount: 900, env: "PAYSTACK_TEST_PLAN_PRO_MONTHLY" },
  annual: { amount: 9000, env: "PAYSTACK_TEST_PLAN_PRO_ANNUAL" },
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function paystackTestSettings(env = process.env) {
  const key = String(env.PAYSTACK_TEST_SECRET_KEY || "");
  const plans = Object.fromEntries(Object.entries(PLAN_PRICES).map(([interval, plan]) => [interval, String(env[plan.env] || "")]));
  const validKey = /^sk_test_[A-Za-z0-9]+$/.test(key);
  return {
    key: validKey ? key : "",
    webhookSecret: String(env.PAYSTACK_TEST_WEBHOOK_SECRET || ""),
    plans,
    enabled: validKey && Object.values(plans).every(Boolean),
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
  const data = () => {
    ledger.data.paystack ||= { pending: {}, events: {} };
    ledger.data.paystack.pending ||= {};
    ledger.data.paystack.events ||= {};
    return ledger.data.paystack;
  };
  const reply = (res, status, body) => send(res, status, body, undefined, { "cache-control": "no-store" });
  const api = async (method, path, body) => {
    const response = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${settings.key}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.status) throw new Error("Paystack test request failed.");
    return result.data;
  };
  const paystackOn = () => settings.enabled && !!ledger;
  const updateAccount = (id, plan, billing) => {
    if (!id || !ledger.data.accounts[id]) return false;
    const account = ledger.account(id);
    account.plan = plan;
    account.billing = { ...(account.billing || {}), ...billing };
    ledger.save();
    return true;
  };

  async function activate(reference, verified, eventData) {
    const store = data();
    const pending = store.pending[reference];
    if (!pending || verified?.reference !== reference || verified?.status !== "success") return false;
    const config = PLAN_PRICES[pending.interval];
    const planCode = settings.plans[pending.interval];
    const verifiedPlan = verified.plan_object?.plan_code || eventData?.plan?.plan_code || "";
    const planInterval = pending.interval === "annual" ? "annually" : "monthly";
    if (!config || verified.amount !== config.amount || verified.currency !== CURRENCY || verifiedPlan !== planCode || (verified.plan_object?.interval && verified.plan_object.interval !== planInterval) || (verified.plan_object?.currency && verified.plan_object.currency !== CURRENCY)) return false;
    const sub = verified.subscription || eventData?.subscription || {};
    const expiresAt = sub.next_payment_date || addCycle(verified.paid_at || now(), pending.interval);
    const account = ledger.data.accounts[pending.accountId];
    if (!account) return false;
    account.plan = "pro";
    account.billing = {
      ...(account.billing || {}),
      provider: "paystack-test",
      email: pending.email,
      interval: pending.interval,
      status: "active",
      reference,
      subscriptionCode: sub.subscription_code || account.billing?.subscriptionCode || "",
      expiresAt,
      willCancel: false,
    };
    delete store.pending[reference];
    ledger.save();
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
          const expected = PLAN_PRICES[interval];
          const verified = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
          const expectedPlan = settings.plans[interval];
          if (verified?.reference !== reference || verified?.status !== "success" || verified.amount !== expected.amount || verified.currency !== CURRENCY || verified.plan_object?.plan_code !== expectedPlan) throw new Error("Recurring test transaction did not match its configured plan.");
          const sub = d.subscription || {};
          updateAccount(knownId, "pro", { status: "active", expiresAt: sub.next_payment_date || addCycle(verified.paid_at || now(), interval), willCancel: false });
        }
      } else if (event.event === "subscription.create") {
        const email = String(d.customer?.email || "").toLowerCase();
        const id = ledger.findBillingEmail(email);
        const code = String(d.plan?.plan_code || "");
        const interval = Object.keys(settings.plans).find((k) => settings.plans[k] === code);
        const pending = Object.entries(store.pending).find(([, p]) => p.accountId === id && p.interval === interval);
        if (pending) {
          const [reference] = pending;
          const verified = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
          await activate(reference, verified, d);
        } else if (id && interval) {
          const existing = ledger.data.accounts[id].billing || {};
          if (existing.provider === "paystack-test" && existing.status === "active" && existing.email === email && existing.interval === interval && (!existing.subscriptionCode || existing.subscriptionCode === d.subscription_code)) {
            updateAccount(id, "pro", { provider: "paystack-test", email, interval, status: "active", subscriptionCode: d.subscription_code || existing.subscriptionCode || "", expiresAt: d.next_payment_date || existing.expiresAt || addCycle(now(), interval), willCancel: false });
          }
        }
      } else {
        const sub = d.subscription || d;
        const code = String(sub.subscription_code || "");
        const id = ledger.findBillingSubscription(code) || ledger.findBillingEmail(String(d.customer?.email || ""));
        if (id) {
          const account = ledger.data.accounts[id];
          if (event.event === "subscription.not_renew") updateAccount(id, account.plan, { status: "non-renewing", willCancel: true, expiresAt: sub.next_payment_date || account.billing?.expiresAt || "" });
          else if (event.event === "subscription.disable") updateAccount(id, "free", { status: String(sub.status || "cancelled"), willCancel: true, expiresAt: "" });
          else if (event.event === "invoice.update" && (d.paid === true || d.status === "success")) updateAccount(id, "pro", { status: "active", expiresAt: d.period_end || sub.next_payment_date || account.billing?.expiresAt || "" });
          else if (event.event === "invoice.payment_failed") {
            const ended = !account.billing?.expiresAt || Date.parse(account.billing.expiresAt) <= now();
            updateAccount(id, ended ? "free" : account.plan, { status: "attention" });
          }
        }
      }
      store.events[digest] = now();
      const entries = Object.entries(store.events);
      if (entries.length > 2000) store.events = Object.fromEntries(entries.slice(-1500));
      ledger.save();
      return reply(res, 200, { received: true });
    } catch (e) {
      log(`Paystack test webhook processing failed: ${e instanceof Error ? e.message : "unknown error"}`);
      return reply(res, 500, { error: "Could not process webhook." });
    }
  }

  return {
    on: paystackOn,
    async handle(req, res, path, ip) {
      if (path === "/api/paystack/webhook") return handleWebhook(req, res);
      if (path === "/api/billing/status" && req.method === "GET") return reply(res, 200, { enabled: paystackOn(), mode: "test", plans: paystackOn() ? ["pro-monthly", "pro-annual"] : [], currency: CURRENCY });
      if (!/^\/api\/billing\/(checkout|manage|subscription)$/.test(path)) return false;
      if (path.endsWith("/subscription")) {
        if (req.method !== "GET") return reply(res, 405, { error: "Not allowed." });
        if (!paystackOn()) return reply(res, 200, { enabled: false, active: false });
        const id = accounts.find(req);
        if (!id) return reply(res, 401, { error: "This StyleLift account isn't known here.", code: "account" });
        const account = ledger.account(id), billing = account.billing || {};
        return reply(res, 200, { enabled: true, active: account.plan === "pro", status: billing.status || "free", interval: billing.interval || "", willCancel: !!billing.willCancel, manageAvailable: billing.provider === "paystack-test" && !!billing.subscriptionCode });
      }
      if (req.method !== "POST") return reply(res, 405, { error: "Not allowed." });
      if (!paystackOn()) return reply(res, 503, { error: "Paystack test checkout isn't configured yet.", code: "off" });
      if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return reply(res, 415, { error: "Bad request." });
      const id = accounts.find(req);
      if (!id) return reply(res, 401, { error: "This StyleLift account isn't known here.", code: "account" });
      let body;
      try { body = JSON.parse(await readBody(req, 4096)); } catch { return reply(res, 400, { error: "Bad request." }); }
      const account = ledger.account(id);
      if (path.endsWith("/manage")) {
        if (account.billing?.provider !== "paystack-test" || !account.billing.subscriptionCode) return reply(res, 409, { error: "There isn't an active Paystack test subscription to manage." });
        try {
          const result = await api("GET", `/subscription/${encodeURIComponent(account.billing.subscriptionCode)}/manage/link`);
          if (!/^https:\/\/paystack\.com\/manage\/subscriptions\//.test(result.link || "")) throw new Error("Invalid management URL.");
          return reply(res, 200, { url: result.link });
        } catch { return reply(res, 502, { error: "Couldn't open the Paystack subscription manager." }); }
      }
      const email = String(body.email || "").trim().toLowerCase();
      const interval = String(body.interval || "");
      if (!EMAIL.test(email) || email.length > 254 || !(interval in PLAN_PRICES)) return reply(res, 400, { error: "Enter a valid email and choose a Pro billing interval." });
      if (account.plan === "pro" && account.billing?.status === "active") return reply(res, 409, { error: "This account already has Pro access." });
      if (account.billing?.status === "pending" && data().pending[account.billing.reference] && now() - Date.parse(data().pending[account.billing.reference].createdAt) < 3600000) return reply(res, 409, { error: "A Paystack test checkout is already waiting for this account." });
      const tries = (checkoutAttempts.get(id) || []).filter((at) => now() - at < 3600000);
      if (tries.length >= 4) return reply(res, 429, { error: "Too many test checkouts. Try again later." });
      tries.push(now());
      checkoutAttempts.set(id, tries);
      const existing = ledger.findBillingEmail(email);
      if (existing && existing !== id) return reply(res, 409, { error: "That billing email is already linked to another StyleLift account." });
      const reference = `sl_${randomBytes(18).toString("hex")}`;
      const plan = PLAN_PRICES[interval];
      data().pending[reference] = { accountId: id, email, interval, createdAt: new Date(now()).toISOString() };
      account.billing = { ...(account.billing || {}), provider: "paystack-test", email, interval, status: "pending", reference };
      ledger.save();
      try {
        const result = await api("POST", "/transaction/initialize", {
          email,
          amount: plan.amount,
          currency: CURRENCY,
          plan: settings.plans[interval],
          reference,
          callback_url: "https://stylelift.org/billing/complete",
          metadata: { stylelift_account: id, stylelift_plan: "pro", stylelift_interval: interval },
        });
        if (!/^https:\/\/checkout\.paystack\.com\//.test(result.authorization_url || "")) throw new Error("Invalid checkout URL.");
        return reply(res, 200, { url: result.authorization_url, reference, mode: "test" });
      } catch (e) {
        delete data().pending[reference];
        account.billing.status = "checkout-failed";
        ledger.save();
        log(`Paystack test checkout could not start: ${e instanceof Error ? e.message : "unknown error"}`);
        return reply(res, 502, { error: "Paystack test checkout couldn't start. Check the test plan and key settings." });
      }
    },
  };
}
