// Stripe Checkout subscriptions for non-NGN visitor currencies. This module accepts test keys only.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const API = "https://api.stripe.com/v1";
const NGN = "NGN";
const PLAN_AMOUNTS = {
  "pro:monthly": { plan: "pro", interval: "monthly", naira: 15000 },
  "pro:annual": { plan: "pro", interval: "annual", naira: 150000 },
  "team:monthly": { plan: "team", interval: "monthly", naira: 45000 },
  "team:annual": { plan: "team", interval: "annual", naira: 450000 },
};
const offerKey = (plan, interval) => `${plan === "team" ? "team" : "pro"}:${interval}`;
const positiveInt = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0;

export function stripeTestSettings(env = process.env) {
  const secretKey = String(env.STRIPE_TEST_SECRET_KEY || "");
  const webhookSecret = String(env.STRIPE_TEST_WEBHOOK_SECRET || "");
  const validKey = /^sk_test_[A-Za-z0-9]+$/.test(secretKey);
  return { key: validKey ? secretKey : "", webhookSecret: /^whsec_[A-Za-z0-9]+$/.test(webhookSecret) ? webhookSecret : "", enabled: validKey && /^whsec_[A-Za-z0-9]+$/.test(webhookSecret) };
}

export function verifyStripeTestSignature(raw, header, secret, now = Math.floor(Date.now() / 1000)) {
  const parts = String(header || "").split(",").map((part) => part.split("=", 2));
  const timestamp = Number(parts.find(([key]) => key === "t")?.[1]);
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!secret || !Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(raw).digest();
  return signatures.some((value) => {
    if (!/^[0-9a-f]{64}$/i.test(value || "")) return false;
    const supplied = Buffer.from(value, "hex");
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  });
}

function addCycle(at, interval) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return "";
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (interval === "annual") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

export function createStripe({ send, readBody, ledger, accounts, paystack, settings = stripeTestSettings(), now = Date.now, fetcher = fetch, log = (m) => console.error(m) }) {
  const attempts = new Map();
  const enabled = () => !!(settings.enabled && settings.key && settings.webhookSecret && ledger?.persistent);
  const data = () => {
    ledger.data.stripe ||= { pending: {}, events: {} };
    ledger.data.stripe.pending ||= {};
    ledger.data.stripe.events ||= {};
    return ledger.data.stripe;
  };
  const reply = (res, status, body) => { send(res, status, body, undefined, { "cache-control": "no-store" }); return true; };
  const problem = (status, message) => Object.assign(new Error(message), { status });
  const request = async (method, path, body, idempotencyKey = "") => {
    const headers = { authorization: `Bearer ${settings.key}` };
    if (body) headers["content-type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    const response = await fetcher(`${API}${path}`, { method, headers, ...(body ? { body: body.toString() } : {}), signal: AbortSignal.timeout(15000) });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.error) throw new Error(`Stripe: ${String(result?.error?.message || `answered ${response.status}`).slice(0, 220)}`);
    return result;
  };
  const updateAccount = async (id, plan, billing) => {
    if (!id || !ledger.data.accounts[id]) return false;
    const account = await ledger.account(id);
    account.plan = plan;
    delete account.planSource;
    account.billing = { ...(account.billing || {}), ...billing };
    await ledger.save();
    return true;
  };
  const locate = (id) => ledger.data.accounts[id];
  const amountFor = async (key, currency) => {
    const spec = PLAN_AMOUNTS[key];
    if (!spec) throw problem(400, "Choose a valid StyleLift plan.");
    if (currency === NGN) return Math.round(spec.naira * 100);
    const exchange = await paystack.getRates();
    const rate = Number(exchange?.rates?.[currency]);
    if (!Number.isFinite(rate) || rate <= 0) throw problem(400, "That currency isn't available for checkout. Choose another currency or NGN.");
    const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
    const amount = Math.round(Number((spec.naira * rate).toFixed(digits)) * (10 ** digits));
    if (!positiveInt(amount)) throw problem(400, "That plan price isn't valid in the selected currency.");
    return amount;
  };
  const recordPayment = async (account, { id, amount, currency, created, paymentIntent, invoiceId, status = "paid" }, plan, interval) => {
    if (!id || !positiveInt(amount)) return;
    const list = account.payments || (account.payments = []);
    const reference = paymentIntent || id;
    if (list.some((payment) => payment.reference === reference)) return;
    list.push({ reference, amount: Number(amount), currency: String(currency || "usd").toUpperCase(), paidAt: created ? new Date(created * 1000).toISOString() : new Date(now()).toISOString(), plan, interval, provider: "stripe-test", paymentIntent: paymentIntent || "", invoiceId: invoiceId || "", status, refunded: 0 });
    if (list.length > 60) account.payments = list.slice(-60);
  };
  const subscriptionPeriodEnd = (subscription) => {
    const itemEnd = subscription?.items?.data?.map((item) => Number(item.current_period_end || 0)).filter(Boolean).sort((a, b) => b - a)[0];
    const seconds = itemEnd || Number(subscription?.current_period_end || 0);
    return seconds ? new Date(seconds * 1000).toISOString() : "";
  };
  const syncAccountFromSubscription = async (id, subscription) => {
    const account = locate(id);
    if (!account || account.billing?.provider !== "stripe-test") return false;
    const end = subscriptionPeriodEnd(subscription) || account.billing.expiresAt || "";
    const status = String(subscription.status || "unknown");
    const canceling = !!subscription.cancel_at_period_end;
    const ended = ["canceled", "incomplete_expired", "unpaid"].includes(status) && (!end || Date.parse(end) <= now());
    await updateAccount(id, ended ? "free" : account.plan, { status: ended ? status : canceling ? "non-renewing" : status, willCancel: canceling || ended, expiresAt: end, subscriptionCode: subscription.id, stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || account.billing.stripeCustomerId || "" });
    return true;
  };
  const activateCheckout = async (session) => {
    const checkoutRef = String(session.metadata?.stylelift_checkout || "");
    const pending = data().pending[checkoutRef];
    if (!pending || (pending.sessionId && pending.sessionId !== session.id) || session.mode !== "subscription" || session.payment_status !== "paid") return false;
    if (session.client_reference_id !== pending.accountId || session.metadata?.stylelift_account !== pending.accountId || session.metadata?.stylelift_plan !== pending.plan || session.metadata?.stylelift_interval !== pending.interval || String(session.currency || "").toUpperCase() !== pending.currency || Number(session.amount_total) !== pending.amount) return false;
    const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    if (!subscriptionId) return false;
    const subscription = await request("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}?expand%5B%5D=items.data.price`);
    const item = subscription.items?.data?.[0], price = item?.price;
    const expectedInterval = pending.interval === "annual" ? "year" : "month";
    if (!item || !["active", "trialing"].includes(subscription.status) || subscription.metadata?.stylelift_account !== pending.accountId || price?.currency?.toUpperCase() !== pending.currency || Number(price.unit_amount) !== pending.amount || price.recurring?.interval !== expectedInterval) return false;
    const account = locate(pending.accountId);
    if (!account) return false;
    const until = subscriptionPeriodEnd(subscription) || addCycle(new Date(now()).toISOString(), pending.interval);
    account.plan = pending.plan;
    delete account.planSource;
    account.billing = { ...(account.billing || {}), provider: "stripe-test", email: pending.email, plan: pending.plan, interval: pending.interval, currency: pending.currency, status: subscription.status, reference: session.id, subscriptionCode: subscription.id, stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer?.id || "", expiresAt: until, willCancel: false };
    delete data().pending[checkoutRef];
    await ledger.save();
    return true;
  };
  const invoicePaid = async (invoice) => {
    const subscriptionId = typeof invoice.subscription === "string" ? invoice.subscription : invoice.subscription?.id || invoice.parent?.subscription_details?.subscription;
    if (!subscriptionId) return true;
    let id = ledger.findBillingSubscription(subscriptionId);
    let subscription;
    if (!id) {
      subscription = await request("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}?expand%5B%5D=items.data.price`);
      id = String(subscription.metadata?.stylelift_account || "");
    }
    const account = id && locate(id);
    if (!account) return false;
    subscription ||= await request("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}?expand%5B%5D=items.data.price`);
    if (subscription.metadata?.stylelift_account !== id || account.billing?.provider !== "stripe-test") return false;
    const plan = account.billing.plan, interval = account.billing.interval;
    const pi = typeof invoice.payment_intent === "string" ? invoice.payment_intent : invoice.payment_intent?.id || "";
    await recordPayment(account, { id: String(invoice.id || ""), amount: Number(invoice.amount_paid), currency: String(invoice.currency || account.billing.currency || "usd").toUpperCase(), created: invoice.created, paymentIntent: pi, invoiceId: invoice.id }, plan, interval);
    const endSeconds = invoice.lines?.data?.map((line) => Number(line.period?.end || 0)).filter(Boolean).sort((a, b) => b - a)[0];
    await updateAccount(id, plan, {
      provider: "stripe-test", status: "active", subscriptionCode: subscription.id,
      stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id || account.billing.stripeCustomerId || "",
      currency: String(invoice.currency || account.billing.currency || "usd").toUpperCase(),
      expiresAt: endSeconds ? new Date(endSeconds * 1000).toISOString() : subscriptionPeriodEnd(subscription) || account.billing.expiresAt,
      willCancel: !!subscription.cancel_at_period_end,
    });
    return true;
  };
  async function webhook(req, res) {
    if (!enabled() || req.method !== "POST") return reply(res, 404, { error: "Not found." });
    let raw;
    try { raw = Buffer.from(await readBody(req, 128000), "utf8"); }
    catch { return reply(res, 413, { error: "Webhook too large." }); }
    if (!verifyStripeTestSignature(raw, req.headers["stripe-signature"], settings.webhookSecret, Math.floor(now() / 1000))) return reply(res, 401, { error: "Invalid Stripe webhook signature." });
    let event;
    try { event = JSON.parse(raw.toString("utf8")); } catch { return reply(res, 400, { error: "Bad webhook body." }); }
    if (event.livemode !== false) return reply(res, 200, { received: true });
    const store = data(), eventId = String(event.id || "");
    if (!eventId) return reply(res, 400, { error: "Missing Stripe event ID." });
    if (store.events[eventId]) return reply(res, 200, { received: true, duplicate: true });
    try {
      const object = event.data?.object || {};
      if (event.type === "checkout.session.completed") {
        if (!await activateCheckout(object)) throw new Error("Stripe Checkout session did not match its pending account and plan.");
      } else if (event.type === "invoice.paid" || event.type === "invoice.payment_succeeded") {
        if (!await invoicePaid(object)) throw new Error("Stripe invoice did not match a StyleLift subscription.");
      } else if (event.type === "invoice.payment_failed") {
        const subId = typeof object.subscription === "string" ? object.subscription : object.subscription?.id || object.parent?.subscription_details?.subscription;
        const id = ledger.findBillingSubscription(subId);
        if (id) await updateAccount(id, Date.parse(ledger.data.accounts[id].billing?.expiresAt || "") > now() ? ledger.data.accounts[id].plan : "free", { status: "attention" });
      } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
        const id = ledger.findBillingSubscription(String(object.id || "")) || String(object.metadata?.stylelift_account || "");
        if (id && locate(id)?.billing?.provider === "stripe-test") await syncAccountFromSubscription(id, object);
      }
      store.events[eventId] = now();
      const events = Object.entries(store.events);
      if (events.length > 2000) store.events = Object.fromEntries(events.slice(-1500));
      await ledger.save();
      return reply(res, 200, { received: true });
    } catch (error) {
      log(`Stripe test webhook processing failed: ${error instanceof Error ? error.message : "unknown error"}`);
      return reply(res, 500, { error: "Could not process Stripe webhook." });
    }
  }
  const stripeApi = (method, path, body) => request(method, path, body).catch((error) => { throw problem(502, error instanceof Error ? error.message : "Stripe didn't answer."); });
  const admin = {
    on: enabled,
    async sync(id) {
      const account = locate(id), subscriptionId = account?.billing?.provider === "stripe-test" ? account.billing.subscriptionCode : "";
      if (!subscriptionId) throw problem(409, "This account has no Stripe subscription.");
      const subscription = await stripeApi("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}?expand%5B%5D=items.data.price`);
      await syncAccountFromSubscription(id, subscription);
      return `Stripe: ${subscription.status}${subscriptionPeriodEnd(subscription) ? `, paid until ${subscriptionPeriodEnd(subscription).slice(0, 10)}` : ""}`;
    },
    async cancel(id) {
      const account = locate(id), subscriptionId = account?.billing?.provider === "stripe-test" ? account.billing.subscriptionCode : "";
      if (!subscriptionId) throw problem(409, "This account has no Stripe subscription.");
      const subscription = await stripeApi("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}`, new URLSearchParams({ cancel_at_period_end: "true" }));
      await syncAccountFromSubscription(id, subscription);
      return `Stripe subscription will cancel at period end${subscriptionPeriodEnd(subscription) ? ` (${subscriptionPeriodEnd(subscription).slice(0, 10)})` : ""}`;
    },
    async refund(id, body) {
      const account = locate(id), payment = (account?.payments || []).find((entry) => entry.reference === String(body?.reference || ""));
      if (!payment || payment.provider !== "stripe-test") throw problem(404, "That Stripe payment isn't on this account.");
      if (!payment.paymentIntent && payment.invoiceId) {
        const invoice = await stripeApi("GET", `/invoices/${encodeURIComponent(payment.invoiceId)}`);
        payment.paymentIntent = typeof invoice.payment_intent === "string" ? invoice.payment_intent : invoice.payment_intent?.id || "";
        if (payment.paymentIntent) await ledger.save();
      }
      if (!payment.paymentIntent) throw problem(409, "Stripe hasn't provided a refundable payment reference for that invoice yet.");
      const left = payment.amount - (payment.refunded || 0), amount = body?.amount === undefined ? left : Math.round(Number(body.amount));
      if (!(amount > 0 && amount <= left)) throw problem(400, `Refund between 1 and ${left} in ${payment.currency}'s smallest unit.`);
      const result = await stripeApi("POST", "/refunds", new URLSearchParams({ payment_intent: payment.paymentIntent, amount: String(amount) }));
      payment.refunded = (payment.refunded || 0) + amount;
      payment.refundStatus = String(result.status || "pending");
      payment.status = payment.refunded >= payment.amount ? "refunded" : "partly refunded";
      await ledger.save();
      return `Stripe refund ${payment.refundStatus} for ${payment.currency} ${payment.refunded}`;
    },
  };

  return {
    on: enabled,
    admin,
    async handle(req, res, path) {
      if (path === "/api/stripe/webhook") return webhook(req, res);
      if (path === "/api/billing/status" && req.method === "GET") {
        const base = paystack.publicStatus();
        const plans = [...new Set([...base.plans, ...(enabled() ? Object.keys(PLAN_AMOUNTS).map((key) => key.replace(":", "-")) : [])])];
        return reply(res, 200, { ...base, enabled: base.enabled || enabled(), plans, providers: { paystack: base.enabled, stripe: enabled() } });
      }
      if (path === "/api/billing/subscription" && req.method === "GET") {
        const id = accounts.find(req);
        if (!id) return false;
        const account = await ledger.account(id), billing = account.billing || {};
        if (billing.provider !== "stripe-test") return false;
        return reply(res, 200, { enabled: enabled(), active: account.plan !== "free", plan: account.plan, status: billing.status || "free", interval: billing.interval || "", willCancel: !!billing.willCancel, manageAvailable: enabled() && !!billing.stripeCustomerId, provider: "stripe-test", currency: billing.currency || "" });
      }
      if (!path.startsWith("/api/billing/")) return false;
      if (path === "/api/billing/checkout" && req.method === "POST") {
        if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return reply(res, 415, { error: "Bad request." });
        const id = accounts.find(req);
        if (!id) return reply(res, 401, { error: "Sign in to StyleLift before choosing a plan.", code: "signin" });
        let body;
        try { body = JSON.parse(await readBody(req, 4096)); } catch { return reply(res, 400, { error: "Bad request." }); }
        const currency = String(body.currency || "").toUpperCase();
        if (currency === NGN) return false;
        if (!enabled()) return reply(res, 503, { error: "Stripe test checkout isn't configured yet. Add the Stripe test key and webhook secret in Render.", code: "stripe_off" });
        const interval = body.interval === "annual" ? "annual" : body.interval === "monthly" ? "monthly" : "";
        const plan = body.plan === "team" ? "team" : body.plan === "pro" ? "pro" : "";
        const key = plan && interval ? offerKey(plan, interval) : "";
        if (!key || !/^[A-Z]{3}$/.test(currency) || currency === NGN) return reply(res, 400, { error: "Choose a supported currency, plan and billing interval." });
        const account = await ledger.account(id), email = String(account.email || "").trim().toLowerCase();
        if (!email) return reply(res, 401, { error: "Sign in with your email first, so your subscription follows you to other devices.", code: "signin" });
        if (account.plan !== "free" && account.billing?.status === "active") return reply(res, 409, { error: "This account already has an active paid plan." });
        const nowList = (attempts.get(id) || []).filter((time) => now() - time < 3600000);
        if (nowList.length >= 4) return reply(res, 429, { error: "Too many Stripe test checkouts. Try again later." });
        const reference = `sl_${randomBytes(18).toString("hex")}`;
        let amount;
        try { amount = await amountFor(key, currency); }
        catch (error) { return reply(res, error?.status || 503, { error: error instanceof Error ? error.message : "Couldn't calculate this currency." }); }
        const pending = { accountId: id, email, plan, interval, currency, amount, createdAt: new Date(now()).toISOString(), sessionId: "" };
        data().pending[reference] = pending;
        account.billing = { ...(account.billing || {}), provider: "stripe-test", email, plan, interval, currency, status: "pending", reference };
        await ledger.save();
        nowList.push(now()); attempts.set(id, nowList);
        const form = new URLSearchParams({
          mode: "subscription",
          success_url: "https://stylelift.org/billing/complete?provider=stripe&payment=return",
          cancel_url: "https://stylelift.org/account?payment=cancelled",
          customer_email: email,
          client_reference_id: id,
          "line_items[0][quantity]": "1",
          "line_items[0][price_data][currency]": currency.toLowerCase(),
          "line_items[0][price_data][unit_amount]": String(amount),
          "line_items[0][price_data][product_data][name]": `StyleLift ${plan === "pro" ? "Pro" : "Team"}`,
          "line_items[0][price_data][recurring][interval]": interval === "annual" ? "year" : "month",
          "metadata[stylelift_account]": id,
          "metadata[stylelift_plan]": plan,
          "metadata[stylelift_interval]": interval,
          "metadata[stylelift_currency]": currency,
          "metadata[stylelift_amount]": String(amount),
          "metadata[stylelift_checkout]": reference,
          "subscription_data[metadata][stylelift_account]": id,
          "subscription_data[metadata][stylelift_plan]": plan,
          "subscription_data[metadata][stylelift_interval]": interval,
          "subscription_data[metadata][stylelift_currency]": currency,
          "subscription_data[metadata][stylelift_amount]": String(amount),
          "subscription_data[metadata][stylelift_checkout]": reference,
        });
        try {
          const session = await request("POST", "/checkout/sessions", form, reference);
          if (!/^https:\/\/checkout\.stripe\.com\//.test(session.url || "") || session.livemode !== false) throw new Error("Stripe didn't return a test checkout URL.");
          pending.sessionId = session.id;
          await ledger.save();
          return reply(res, 200, { url: session.url, reference, mode: "test", provider: "stripe-test", currency });
        } catch (error) {
          delete data().pending[reference];
          account.billing.status = "checkout-failed";
          await ledger.save();
          log(`Stripe test checkout could not start: ${error instanceof Error ? error.message : "unknown error"}`);
          return reply(res, 502, { error: "Stripe test checkout couldn't start. Check that your Stripe test account supports the selected currency." });
        }
      }
      if ((path === "/api/billing/manage" || path === "/api/billing/cancel") && req.method === "POST") {
        const id = accounts.find(req);
        if (!id) return reply(res, 401, { error: "Sign in to StyleLift first." });
        const account = await ledger.account(id), billing = account.billing || {};
        if (billing.provider !== "stripe-test") return false;
        if (!enabled()) return reply(res, 503, { error: "Stripe test billing isn't available right now." });
        if (path === "/api/billing/cancel") {
          const subscription = await stripeApi("POST", `/subscriptions/${encodeURIComponent(billing.subscriptionCode)}`, new URLSearchParams({ cancel_at_period_end: "true" }));
          await syncAccountFromSubscription(id, subscription);
          return reply(res, 200, { cancelled: true });
        }
        if (!billing.stripeCustomerId) return reply(res, 409, { error: "This account has no Stripe customer portal yet." });
        try {
          const session = await stripeApi("POST", "/billing_portal/sessions", new URLSearchParams({ customer: billing.stripeCustomerId, return_url: "https://stylelift.org/account" }));
          if (!/^https:\/\/billing\.stripe\.com\//.test(session.url || "")) throw new Error("Invalid Stripe portal URL.");
          return reply(res, 200, { url: session.url, provider: "stripe-test" });
        } catch (error) {
          log(`Stripe test billing portal could not open: ${error instanceof Error ? error.message : "unknown error"}`);
          return reply(res, 502, { error: "Stripe's customer portal isn't configured yet. Enable it in the Stripe Dashboard and try again." });
        }
      }
      return false;
    },
  };
}
