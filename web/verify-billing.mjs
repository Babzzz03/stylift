// Billing (paystack.mjs), run in this process against a stand-in Paystack (no network, no real account): checkout
// needs a signed-in account and offers Team once its plans exist; the first payment and renewals are kept on the
// account; cancelling keeps what was paid for until its end; the admin's sync, cancel and refund reach Paystack's API.
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "./ai.mjs";
import { createPaystack } from "./paystack.mjs";

let failed = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? "✓" : "✗"} ${msg}`); if (!cond) failed++; };
const dir = mkdtempSync(join(tmpdir(), "sl-billing-"));
let clock = Date.parse("2026-12-10T10:00:00Z");
const now = () => clock;
const ledger = new Ledger({ dir, plans: { free: 15, pro: 300, team: 1500 }, daily: 5, freeDaily: 1, now });
ledger.persistent = true; // (billing stays off without durable storage; the file stands in for it here)

// the stand-in Paystack: remembers what it was asked
const KEY = "sk_test_abc123";
const calls = [];
const subs = { SUB_1: { status: "active", email_token: "tok_1", next_payment_date: "2027-01-10T10:00:00.000Z" } };
const transactions = {};
const fetcher = async (url, init = {}) => {
  const path = url.replace("https://api.paystack.co", ""), body = init.body ? JSON.parse(init.body) : null;
  calls.push({ method: init.method || "GET", path, body });
  const okJson = (data) => ({ ok: true, status: 200, json: async () => ({ status: true, data }) });
  if (path === "/transaction/initialize") return okJson({ authorization_url: "https://checkout.paystack.com/abc", reference: body.reference });
  let m = /^\/transaction\/verify\/(.+)$/.exec(path);
  if (m) return okJson(transactions[decodeURIComponent(m[1])]);
  m = /^\/subscription\/(SUB_\w+)$/.exec(path);
  if (m) return okJson(subs[m[1]]);
  if (path === "/subscription/disable") { subs[body.code].status = body.token === subs[body.code].email_token ? "cancelled" : "active"; return okJson({}); }
  if (path === "/refund") return okJson({ status: "pending", transaction: { reference: body.transaction } });
  return { ok: false, status: 404, json: async () => ({ status: false, message: "Not found" }) };
};
const PLANS = { PAYSTACK_TEST_SECRET_KEY: KEY, PAYSTACK_TEST_PLAN_PRO_MONTHLY_NGN: "PLN_pm", PAYSTACK_TEST_PLAN_PRO_ANNUAL_NGN: "PLN_pa" };
const { paystackTestSettings } = await import("./paystack.mjs");
const sent = [];
const send = (res, status, body) => { res.status = status; res.body = body; sent.push(res); };
let bodyOf = new Map();
const readBody = async (req) => bodyOf.get(req) || "";
const accounts = { find: (req) => (req.headers.authorization || "").replace("Bearer ", "") || null };
const make = (env) => createPaystack({ send, readBody, ledger, accounts, settings: paystackTestSettings(env), now, fetcher, log: () => {} });
const request = async (billing, path, { method = "POST", account = "", body = null, headers = {} } = {}) => {
  const req = { method, headers: { "content-type": "application/json", ...(account ? { authorization: "Bearer " + account } : {}), ...headers } };
  if (body !== null) bodyOf.set(req, typeof body === "string" ? body : JSON.stringify(body));
  const res = {};
  await billing.handle(req, res, path, "1.2.3.4");
  return res;
};
const webhook = async (billing, event) => {
  const raw = JSON.stringify(event);
  const sig = createHmac("sha512", KEY).update(raw).digest("hex");
  return request(billing, "/api/paystack/webhook", { body: raw, headers: { "x-paystack-signature": sig } });
};

const a = (await ledger.create()).id;
let billing = make(PLANS);

console.log("Checkout");
let r = await request(billing, "/api/billing/checkout", { account: a, body: { interval: "monthly" } });
ok(r.status === 401 && r.body.code === "signin", "an account that hasn't signed in is asked to sign in first");
ledger.data.accounts[a].email = "maya@example.com";
r = await request(billing, "/api/billing/checkout", { account: a, body: { plan: "team", interval: "monthly" } });
ok(r.status === 400, "Team isn't offered until its plans exist in Paystack");
r = await request(billing, "/api/billing/status", { method: "GET" });
ok(JSON.stringify(r.body.plans) === JSON.stringify(["pro-monthly", "pro-annual"]), `offers: ${r.body.plans.join(", ")}`);
billing = make({ ...PLANS, PAYSTACK_TEST_PLAN_TEAM_MONTHLY_NGN: "PLN_tm", PAYSTACK_TEST_PLAN_TEAM_ANNUAL_NGN: "PLN_ta" });
r = await request(billing, "/api/billing/status", { method: "GET" });
ok(r.body.plans.includes("team-monthly") && r.body.plans.includes("team-annual"), "with Team's plans set, Team is offered");
r = await request(billing, "/api/billing/checkout", { account: a, body: { plan: "team", interval: "monthly", email: "someone-else@example.com" } });
const init = calls.find((c) => c.path === "/transaction/initialize");
ok(r.status === 200 && init.body.email === "maya@example.com" && init.body.plan === "PLN_tm" && init.body.amount === 4500000 && init.body.currency === "NGN", "Team checkout is billed to the signed-in email, at ₦45,000 on Team's plan");

console.log("Payments");
const ref = r.body.reference;
transactions[ref] = { reference: ref, status: "success", amount: 4500000, currency: "NGN", paid_at: "2026-12-10T10:01:00Z", plan_object: { plan_code: "PLN_tm", interval: "monthly" }, subscription: { subscription_code: "SUB_1", next_payment_date: "2027-01-10T10:00:00.000Z" } };
r = await webhook(billing, { event: "charge.success", data: { domain: "test", reference: ref, status: "success" } });
let acc = ledger.data.accounts[a];
ok(r.status === 200 && acc.plan === "team" && acc.billing.plan === "team" && acc.billing.status === "active", "the first payment makes the account Team, active");
ok(acc.payments?.length === 1 && acc.payments[0].amount === 4500000 && acc.payments[0].currency === "NGN" && acc.payments[0].plan === "team", "and the payment is kept on the account");
const ref2 = "renewal_1";
transactions[ref2] = { reference: ref2, status: "success", amount: 4500000, currency: "NGN", paid_at: "2027-01-10T10:00:00Z", plan_object: { plan_code: "PLN_tm" } };
acc.billing.subscriptionCode = "SUB_1";
clock = Date.parse("2027-01-10T10:05:00Z");
r = await webhook(billing, { event: "charge.success", data: { domain: "test", reference: ref2, status: "success", subscription: { subscription_code: "SUB_1", next_payment_date: "2027-02-10T10:00:00.000Z" } } });
acc = ledger.data.accounts[a];
ok(acc.payments.length === 2 && acc.billing.expiresAt === "2027-02-10T10:00:00.000Z" && acc.plan === "team", "a renewal is kept too, and moves the paid-until date");

console.log("Admin");
subs.SUB_1.next_payment_date = "2027-02-10T10:00:00.000Z";
let said = await billing.admin.sync(a);
ok(/active/.test(said) && ledger.data.accounts[a].billing.status === "active", `sync asks Paystack (${said})`);
said = await billing.admin.cancel(a);
const disable = calls.find((c) => c.path === "/subscription/disable");
acc = ledger.data.accounts[a];
ok(disable?.body.code === "SUB_1" && disable.body.token === "tok_1" && acc.plan === "team" && acc.billing.willCancel && acc.billing.status === "cancelled", `cancel stops renewals with Paystack and keeps what was paid for (${said})`);
said = await billing.admin.refund(a, { reference: ref2, amount: 1000 });
acc = ledger.data.accounts[a];
const refund = calls.find((c) => c.path === "/refund");
ok(refund?.body.transaction === ref2 && refund.body.amount === 1000 && acc.payments[1].status === "partly refunded", `a partial refund reaches Paystack (${said})`);
let threw = "";
try { await billing.admin.refund(a, { reference: ref2, amount: 5000000 }); } catch (e) { threw = e.message; }
ok(/between 1 and 4499000/.test(threw), "a refund larger than what's left is refused");
await billing.admin.refund(a, { reference: ref2 });
ok(ledger.data.accounts[a].payments[1].status === "refunded", "the rest of it, refunded");
try { await billing.admin.refund(a, { reference: "nope" }); threw = ""; } catch (e) { threw = e.message; }
ok(/isn't on this account/.test(threw), "a payment from elsewhere can't be refunded here");

console.log("Ending");
r = await webhook(billing, { event: "subscription.disable", data: { domain: "test", subscription_code: "SUB_1", status: "cancelled" } });
acc = ledger.data.accounts[a];
ok(acc.plan === "team" && acc.billing.expiresAt === "2027-02-10T10:00:00.000Z", "Paystack's 'disabled' keeps the paid month");
clock = Date.parse("2027-02-11T00:00:00Z");
await ledger.account(a);
ok(ledger.data.accounts[a].plan === "free", "and the day after it ends, the account is free");

rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
