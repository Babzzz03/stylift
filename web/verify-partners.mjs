// Partners (web/partners.mjs). First on a server of its own (sign-in emails go to a test outbox, never sent): the admin
// adds a partner, visits through the link are counted (bots left out, a browser once a day), a visitor who signs in is
// counted for the partner once, a partner can't refer themselves and gets the access their deal includes, each partner's
// dashboard shows only their own numbers with masked emails, and the admin's payouts, rejects and pauses show there.
// Then the counting itself, on an account store of its own: holds, refunds, test payments, caps, fixed targets, one
// sign-up per person, and accounts that had already paid.
//   node web/verify-partners.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger } from "./ai.mjs";
import { createPartners, earnings, maskEmail, samePerson, summarize } from "./partners.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

const dir = mkdtempSync(join(tmpdir(), "sl-partners-"));
const outbox = join(dir, "outbox.jsonl");
const ADMIN = "admin-key-for-partner-tests-0123456789";
const port = 8600 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", STRIPE_TEST_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", GOOGLE_CLIENT_ID: "", STYLELIFT_PARTNERS_COUNT_TEST: "",
    STYLELIFT_DATA_DIR: dir, STYLELIFT_AUTH_OUTBOX: outbox, STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_SITE_URL: "https://stylelift.org" },
});
const base = `http://127.0.0.1:${port}`;
const done = (c) => { server.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(c); };
setTimeout(() => { console.log("timeout"); done(2); }, 60000);
for (let i = 0; i < 80; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const call = async (path, { method = "GET", body, key, ua = BROWSER } = {}) => {
  const r = await fetch(base + path, { method, headers: { "user-agent": ua, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
};
const admin = (path, body) => call(path, { method: body === undefined ? "GET" : "POST", body, key: ADMIN });
const signIn = async (email) => {
  await call("/api/auth/start", { method: "POST", body: { email } });
  const code = existsSync(outbox) ? readFileSync(outbox, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((m) => m.to === email).at(-1)?.code : "";
  return (await call("/api/auth/verify", { method: "POST", body: { email, code } })).json?.token;
};

console.log("The admin adds partners");
let r = await call("/api/admin/partners", { key: "not-the-admin-key-at-all-0000" });
ok(r.status === 401, "without the admin key the partner list is refused");
r = await admin("/api/admin/partners", { name: "Ada Designs", email: "Ada@Partner.test", code: "ada", pays: "paid", type: "fixed", amount: 150, target: 15, holdDays: 14, access: "pro" });
const ada = r.json;
ok(r.status === 201 && ada.code === "ada" && ada.email === "ada@partner.test" && ada.deal.amount === 15000 && ada.deal.target === 15 && ada.link === "https://stylelift.org/?ref=ada", `a partner with a fixed deal: ${ada?.dealText}`);
r = await admin("/api/admin/partners", { name: "Kai", email: "kai@partner.test", code: "ada", amount: 10 });
ok(r.status === 409, "a code can belong to one partner only");
r = await admin("/api/admin/partners", { name: "Kai", email: "kai@partner.test", code: "Not A Code!", amount: 10 });
ok(r.status === 400, "a code with spaces or capitals is refused");
r = await admin("/api/admin/partners", { name: "Kai", email: "kai@partner.test", code: "kai", pays: "paid", type: "per", amount: 10, holdDays: 14, access: "" });
const kai = r.json;
ok(r.status === 201 && kai.dealText === "$10 for every verified subscriber", `a second partner, paid per subscriber: ${kai?.dealText}`);

console.log("Visits through the link");
r = await call("/api/partners/click", { method: "POST", body: { code: "ada" } });
ok(r.status === 200 && r.json.ok && r.json.name === "Ada Designs" && r.json.days === 60, "a visit through ada's link is counted, and the site is told to remember it for 60 days");
await call("/api/partners/click", { method: "POST", body: { code: "ada" } });
await call("/api/partners/click", { method: "POST", body: { code: "ada" }, ua: "facebookexternalhit/1.1" });
r = await call("/api/partners/click", { method: "POST", body: { code: "nobody" } });
ok(r.status === 404 && r.json.ok === false, "an unknown code isn't counted (and isn't remembered)");
r = await call("/api/partners/check?code=kai");
ok(r.status === 200 && r.json.name === "Kai", "Studio can check a typed code");

console.log("Sign-ups");
const maya = await signIn("maya@example.com");
r = await call("/api/partners/claim", { method: "POST", body: { code: "ada", how: "link" }, key: maya });
ok(r.status === 200 && r.json.claimed && r.json.partner === "Ada Designs", "a visitor who signs in is counted for ada");
r = await call("/api/partners/claim", { method: "POST", body: { code: "kai", how: "code" }, key: maya });
ok(r.status === 200 && !r.json.claimed && r.json.reason === "taken", "the first partner keeps a customer");
const leo = await signIn("leo@example.com");
r = await call("/api/partners/claim", { method: "POST", body: { code: "KAI", how: "code" }, key: leo });
ok(r.json?.claimed, "a code typed in Studio counts too (any case)");
r = await call("/api/partners/claim", { method: "POST", body: { code: "ada" } });
ok(r.status === 401, "claiming needs a signed-in account");
const anon = (await call("/api/account", { method: "POST", body: {} })).json.token;
r = await call("/api/partners/claim", { method: "POST", body: { code: "ada" }, key: anon });
ok(r.status === 401 && r.json.code === "signin", "an account without an email is asked to sign in first");

console.log("The partner");
const adaKey = await signIn("ada@partner.test");
r = await call("/api/account", { key: adaKey });
ok(r.json?.plan === "pro", "ada's account gets the Pro access her deal includes when she signs in");
r = await call("/api/partners/claim", { method: "POST", body: { code: "ada" }, key: adaKey });
ok(!r.json.claimed && r.json.reason === "self", "a partner can't refer themselves");
r = await call("/api/partners/me", { key: adaKey });
const me = r.json;
ok(r.status === 200 && me.partner.code === "ada" && me.partner.links.pricing === "https://stylelift.org/pricing?ref=ada", "ada's dashboard has her link, and links to other pages");
ok(me.stats.clicks === 2 && me.stats.visitors === 1 && me.series.at(-1).clicks === 2, `clicks ${me.stats.clicks}, visitors ${me.stats.visitors}: the preview bot isn't counted, one browser is one visitor`);
ok(me.stats.signups === 1 && me.stats.subscribers === 0 && me.stats.verified === 0 && me.stats.target === 15 && me.stats.earned === 0, "one sign-up, no subscriber yet, nothing earned toward 15");
ok(me.referrals.length === 1 && me.referrals[0].who === "m•••@e•••.com" && !JSON.stringify(me).includes("maya@"), `the people she referred are masked (${me.referrals[0]?.who}), never their emails`);
ok(!JSON.stringify(me).includes("leo@") && !("note" in me.partner), "she sees nothing of Kai's referrals, nor the admin's note");
r = await call("/api/partners/me", { key: maya });
ok(r.status === 404 && r.json.code === "not_partner", "someone who isn't a partner has no dashboard");
const kaiKey = await signIn("kai@partner.test");
r = await call("/api/partners/me", { key: kaiKey });
ok(r.status === 200 && r.json.stats.signups === 1 && r.json.stats.clicks === 0 && r.json.referrals[0].how === "code", "Kai's dashboard shows only Kai's numbers: his own dashboard");
ok((await call("/api/account", { key: kaiKey })).json.plan === "free", "Kai's deal gives no access, so his plan is untouched");

console.log("The admin's view");
r = await admin("/api/admin/partners");
const row = r.json.partners.find((p) => p.code === "ada");
ok(r.status === 200 && r.json.partners.length === 2 && row.stats.signups === 1 && r.json.totals.signups === 2, "the list has both partners and the totals");
r = await admin(`/api/admin/partners/${ada.id}`);
ok(r.json.referrals[0].email === "maya@example.com", "the admin sees the referred account's email");
const mayaId = r.json.referrals[0].account;
r = await admin(`/api/admin/partners/${ada.id}/referrals/${mayaId}`, { action: "reject" });
ok(r.json.stats.signups === 0 && r.json.stats.rejected === 1, "a referral the admin rejects stops counting");
r = await call("/api/partners/me", { key: adaKey });
ok(r.json.referrals[0].status === "not-counted", "and the partner sees it as not counted");
await admin(`/api/admin/partners/${ada.id}/referrals/${mayaId}`, { action: "restore" });
const zoe = await signIn("zoe@example.com");
r = await admin(`/api/admin/partners/${ada.id}/referrals`, { email: "zoe@example.com" });
ok(r.status === 200 && r.json.stats.referred === 2, "the admin can count an account by hand");
r = await admin(`/api/admin/partners/${ada.id}/referrals`, { email: "leo@example.com" });
ok(r.status === 409, "but not one that's already another partner's");
r = await admin(`/api/admin/partners/${ada.id}/payouts`, { amount: 20, method: "Payoneer", note: "advance" });
ok(r.status === 200 && r.json.payouts.length === 1 && r.json.stats.paid === 2000, "a payout made outside StyleLift is recorded");
r = await call("/api/partners/me", { key: adaKey });
ok(r.json.payouts.length === 1 && r.json.payouts[0].amount === 2000 && r.json.payouts[0].method === "Payoneer" && !("note" in r.json.payouts[0]), "the partner sees the payout (without the admin's note)");
r = await admin(`/api/admin/users/${mayaId}`);
ok(r.json.referral?.partner === "Ada Designs" && r.json.referral.how === "link", "an account's details say which partner brought it");

console.log("Pausing and ending");
await admin(`/api/admin/partners/${ada.id}`, { status: "paused" });
r = await call("/api/partners/click", { method: "POST", body: { code: "ada" } });
ok(r.status === 404, "a paused partner's link stops counting visits");
r = await call("/api/partners/claim", { method: "POST", body: { code: "ada" }, key: zoe });
ok(!r.json.claimed, "and new sign-ups");
ok((await call("/api/partners/me", { key: adaKey })).json.stats.referred === 2, "what was counted stays on the dashboard");
r = await admin(`/api/admin/partners/${ada.id}`, { status: "ended" });
ok(r.status === 200 && (await call("/api/account", { key: adaKey })).json.plan === "free", "ending the partnership takes the access back");

console.log("The page");
const page = await fetch(base + "/partners").then((x) => x.text());
ok(/<meta name="robots" content="noindex, nofollow">/.test(page) && /partners\.js/.test(page), "/partners is served, kept out of search engines");
const home = await fetch(base + "/").then((x) => x.text());
ok(/<meta name="robots" content="index, follow/.test(home), "other pages are still indexed");
server.kill();

// ── the counting, on an account store of its own ──
console.log("Counting");
const day = 86400000;
let clock = Date.parse("2026-12-01T12:00:00Z");
const now = () => clock;
const ledger = new Ledger({ dir: mkdtempSync(join(tmpdir(), "sl-partners-count-")), plans: { free: 15, pro: 300, team: 1500 }, daily: 5, freeDaily: 1, now });
const accounts = { find: () => null, adminOn: () => false, isAdmin: () => false };
const make = (countTest) => createPartners({ send: () => {}, readBody: async () => "", ledger, accounts, settings: { site: "https://stylelift.org", countTest }, now, log: () => {} });
const partners = make(true);
const p = { id: "p1", code: "ada", name: "Ada", email: "ada@partner.test", status: "active", pays: "paid", deal: { type: "per", amount: 1000, target: 0, cap: 3 }, holdDays: 14, access: "", createdAt: new Date(clock).toISOString(), payouts: [] };
ledger.data.partners = { list: { p1: p }, days: {} };
const person = async (email, { paid, refunded = 0, provider = "paystack-test", before = false } = {}) => {
  const { id } = await ledger.create();
  const a = ledger.data.accounts[id];
  a.email = email;
  a.emailSince = new Date(clock).toISOString();
  if (before) a.payments = [{ amount: 1500000, paidAt: new Date(clock - day).toISOString(), refunded: 0, provider }];
  const c = await partners.claim(id, "ada", { ip: "10.0.0.9" });
  if (paid !== undefined) a.payments = [...(a.payments || []), { amount: 1500000, paidAt: new Date(clock + paid * day).toISOString(), refunded, provider }];
  return { id, c };
};
const one = await person("one@example.com", { paid: 0 });
await person("two@example.com", { paid: 1 });
await person("three@example.com", { paid: 0, refunded: 1500000 });
await person("four@example.com", { paid: 0, refunded: 500 });
await person("five@example.com", { paid: 0, provider: "paystack" });
const old = await person("six@example.com", { before: true });
ok(old.c.reason === "customer", "an account that had already paid can't be claimed");
ok(one.c.claimed && ledger.data.accounts[one.id].referral.signup === true, "a fresh sign-in is a sign-up");
let s = summarize(ledger, p, { now: clock + 3 * day, countTest: true }).stats;
ok(s.subscribers === 4 && s.verified === 0 && s.pending === 4 && s.refunded === 1 && s.earned === 0 && s.pendingEarnings === 3000, `paid, still on hold: ${s.subscribers} subscribers (a full refund isn't one), $${s.pendingEarnings / 100} waiting, capped at 3`);
s = summarize(ledger, p, { now: clock + 15 * day, countTest: true }).stats;
ok(s.verified === 4 && s.earned === 3000 && s.owed === 3000, `after the 14 day hold: ${s.verified} verified, earned $${s.earned / 100} (the cap is 3)`);
s = summarize(ledger, p, { now: clock + 15 * day, countTest: false }).stats;
ok(s.subscribers === 1 && s.verified === 1, "with test payments left out (the real site), only the live payment counts");
const flags = summarize(ledger, p, { now: clock, countTest: true }).rows.filter((x) => x.flags.length);
ok(flags.length === 5 && /from one network/.test(flags[0].flags[0]), "many referrals from one network are flagged for the admin");
p.deal = { type: "fixed", amount: 15000, target: 5, cap: 0 };
ok(summarize(ledger, p, { now: clock + 15 * day, countTest: true }).stats.earned === 0, "a fixed deal pays nothing below its target");
p.deal.target = 4;
ok(summarize(ledger, p, { now: clock + 15 * day, countTest: true }).stats.earned === 15000, "and its amount once the target is reached");
p.pays = "signup";
await person("Seven.Person+a@gmail.com");
await person("sevenperson@googlemail.com");
s = summarize(ledger, p, { now: clock, countTest: true }).stats;
ok(s.signups === 7 && s.verified === 6, `paying for sign-ups: one per person (${s.signups} sign-ups, ${s.verified} people)`);
ok(samePerson("Seven.Person+a@gmail.com") === "sevenperson@gmail.com" && maskEmail("maya@example.com") === "m•••@e•••.com", "emails are compared as people and shown masked");
ok(earnings({ type: "per", amount: 1000, cap: 0 }, 23) === 23000, "$10 each, no limit: 23 verified earn $230");
const late = await ledger.create();
ledger.data.accounts[late.id].email = "late@example.com";
ledger.data.accounts[late.id].emailSince = new Date(clock - 10 * day).toISOString();
await partners.claim(late.id, "ada");
ok(ledger.data.accounts[late.id].referral.signup === false, "someone who signed up before the link isn't a new sign-up (a purchase still counts)");

console.log(failed ? `${failed} failed` : "all passed");
done(failed ? 1 : 0);
