// Scouts (web/scouts.mjs). First on a server of its own (sign-in emails and notices go to a test outbox, never sent):
// the admin adds a scout, visits through the scout's link are counted, a creator applies through it and is marked as
// the scout's, the admin makes the application a partner with the scout filled in, links and unlinks other partners,
// and the scout's dashboard shows their creators and the names of who applied (never emails). Then the counting, on an
// account store of its own: what counts for a scout ($2 a verified subscriber of their creators, no cap, the $5 bonus
// once, only from when the creator was linked, none after the scout ended, test payments, refunds, rejects), and asking
// for a payout from the minimum up, answered by recording it.
//   node web/verify-scouts.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ledger } from "./ai.mjs";
import { createScouts, scoutDealText, scoutSummary } from "./scouts.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

const dir = mkdtempSync(join(tmpdir(), "sl-scouts-"));
const outbox = join(dir, "outbox.jsonl");
const ADMIN = "admin-key-for-scout-tests-0123456789ab";
const port = 8690 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", STRIPE_TEST_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", GOOGLE_CLIENT_ID: "", STYLELIFT_PARTNERS_COUNT_TEST: "",
    POSTHOG_PROJECT_TOKEN: "", DEEPSEEK_API_KEY: "", BROWSERLESS_TOKEN: "", INDEXNOW_KEY: "",
    STYLELIFT_DATA_DIR: dir, STYLELIFT_AUTH_OUTBOX: outbox, STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_SITE_URL: "https://stylelift.org", STYLELIFT_NOTIFY_EMAIL: "team@stylelift.test" },
});
const base = `http://127.0.0.1:${port}`;
const done = (c) => { server.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(c); };
setTimeout(() => { console.log("timeout"); done(2); }, 90000);
for (let i = 0; i < 80; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const call = async (path, { method = "GET", body, key, ua = BROWSER, ip } = {}) => {
  const r = await fetch(base + path, { method, headers: { "user-agent": ua, ...(ip ? { "x-forwarded-for": ip } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
};
const admin = (path, body) => call(path, { method: body === undefined ? "GET" : "POST", body, key: ADMIN });
const mail = () => (existsSync(outbox) ? readFileSync(outbox, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const signIn = async (email) => {
  await call("/api/auth/start", { method: "POST", body: { email } });
  const code = mail().filter((m) => m.to === email).at(-1)?.code;
  return (await call("/api/auth/verify", { method: "POST", body: { email, code } })).json?.token;
};

console.log("The admin adds a scout");
let r = await call("/api/admin/scouts", { key: "not-the-admin-key-at-all-0000" });
ok(r.status === 401, "without the admin key the scout list is refused");
r = await admin("/api/admin/scouts", { name: "Tolu", email: "Tolu@Scout.test", code: "tolu" });
const tolu = r.json;
ok(r.status === 201 && tolu.code === "tolu" && tolu.email === "tolu@scout.test" && tolu.per === 200 && tolu.bonus === 500 && tolu.minPayout === 500,
  `a scout with the agreed deal by default: ${tolu?.dealText}`);
ok(tolu.link === "https://stylelift.org/partners/apply?via=tolu", `their link opens the partner application: ${tolu.link}`);
r = await admin("/api/admin/scouts", { name: "Other", email: "other@scout.test", code: "tolu" });
ok(r.status === 409, "a code belongs to one scout");
r = await admin("/api/admin/scouts", { name: "Other", email: "other@scout.test", code: "Not A Code" });
ok(r.status === 400, "a code with spaces or capitals is refused");
r = await admin("/api/admin/scouts", { name: "Bisi", email: "bisi@scout.test", code: "bisi", per: 3, bonus: 0, minPayout: 10 });
const bisi = r.json;
ok(r.status === 201 && bisi.dealText === "$3 for every verified subscriber your creators bring", `a second scout with a deal of their own, no bonus: ${bisi?.dealText}`);

console.log("A creator comes through the scout's link and applies");
r = await call("/api/scouts/check?code=tolu");
ok(r.status === 200 && r.json.name === "Tolu", "the application page can say who introduced the creator");
await call("/api/scouts/visit", { method: "POST", body: { code: "tolu" } });
await call("/api/scouts/visit", { method: "POST", body: { code: "tolu" } });
await call("/api/scouts/visit", { method: "POST", body: { code: "tolu" }, ua: "WhatsApp/2.23" });
r = await call("/api/scouts/visit", { method: "POST", body: { code: "nobody" } });
ok(r.status === 404, "an unknown code isn't counted");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "", email: "ada@creator.test", where: "https://youtube.com/@ada" } });
ok(r.status === 400, "an application needs a name");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "Ada Obi", email: "not an email", where: "https://youtube.com/@ada" } });
ok(r.status === 400, "and an email to reply to");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "Ada Obi", email: "ada@creator.test", where: "https://youtube.com/@ada", audience: "m", note: "A tutorial series", via: "tolu" } });
ok(r.status === 200 && r.json.ok && r.json.name === "Ada", "Ada applies through Tolu's link");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "Ada Obi", email: "ADA@creator.test", where: "https://youtube.com/@ada_obi", audience: "m", via: "" } });
ok(r.status === 200, "applying again changes her open application");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "Bot", email: "bot@spam.test", where: "x", company: "Spam Inc" } });
ok(r.status === 200 && r.json.ok, "a bot that fills the hidden field is told it worked");
r = await call("/api/scouts/apply", { method: "POST", body: { name: "Kemi", email: "kemi@creator.test", where: "@kemi on X" } });
ok(r.status === 200, "a creator can apply without a scout");
const notices = mail().filter((m) => m.to === "team@stylelift.test");
ok(notices.length === 2 && /Ada Obi/.test(notices[0].subject) && /Introduced by Tolu/.test(notices[0].text) && /\/admin/.test(notices[0].text), `StyleLift gets an email for each new application (${notices.length})`);
r = await admin("/api/admin/scouts");
const apps = r.json.applications;
const adaApp = apps.find((x) => x.email === "ada@creator.test");
ok(apps.length === 2 && !apps.some((x) => x.email === "bot@spam.test"), "two applications kept, the bot's isn't");
ok(adaApp.scout?.name === "Tolu" && adaApp.where === "https://youtube.com/@ada_obi" && adaApp.audience === "5,000 to 50,000" && adaApp.status === "new", "Ada's application is Tolu's, with her latest details (the first scout keeps it)");
ok(r.json.scouts.find((s) => s.code === "tolu").stats.visits === 2 && r.json.scouts.find((s) => s.code === "tolu").stats.visitors === 1 && r.json.totals.waiting === 2,
  "Tolu's link: 2 visits, 1 visitor (the preview bot isn't counted); 2 applications wait");

console.log("The admin makes the application a partner");
r = await admin("/api/admin/partners", { name: "Ada Obi", email: "ada@creator.test", code: "ada", pays: "paid", type: "per", amount: 8, holdDays: 14, access: "pro", scout: tolu.id, application: adaApp.id });
const ada = r.json;
ok(r.status === 201 && ada.scout?.name === "Tolu" && ada.dealText === "$8 for every verified subscriber", `Ada is a partner at $8, brought by ${ada?.scout?.name}`);
r = await admin("/api/admin/partners", { name: "Ada Again", email: "ada2@creator.test", code: "ada-two", amount: 8, application: adaApp.id });
ok(r.status === 409, "an application makes one partner only");
r = await admin("/api/admin/scouts");
ok(r.json.applications.find((x) => x.id === adaApp.id).status === "partner" && r.json.applications.find((x) => x.id === adaApp.id).partner?.code === "ada", "her application says she's a partner now");
r = await admin("/api/admin/partners", { name: "Tolu", email: "tolu@scout.test", code: "tolu-p", amount: 8, scout: tolu.id });
ok(r.status === 400, "a scout isn't paid for their own partnership");
r = await admin("/api/admin/partners", { name: "Kai", email: "kai@creator.test", code: "kai", amount: 10 });
const kai = r.json;
r = await admin(`/api/admin/scouts/${tolu.id}/creators`, { partner: kai.id, action: "add" });
ok(r.status === 200 && r.json.creators.length === 2, "an existing partner can be linked to a scout by hand");
r = await admin(`/api/admin/scouts/${bisi.id}/creators`, { partner: kai.id, action: "add" });
ok(r.status === 409, "but not to two scouts");
r = await admin(`/api/admin/scouts/${tolu.id}/creators`, { partner: kai.id, action: "remove" });
ok(r.status === 200 && r.json.creators.length === 1, "and unlinked");
r = await admin(`/api/admin/partners/${ada.id}`, { name: "Ada Obi", status: "active" });
ok(r.json.scout?.id === tolu.id, "changing a partner without saying the scout keeps it");
r = await admin("/api/admin/partners");
ok(r.json.scouts.length === 2 && r.json.partners.find((p) => p.code === "ada").scout?.code === "tolu", "the partner list has the scouts to choose from, and who brought whom");

console.log("The scout's dashboard");
const toluKey = await signIn("tolu@scout.test");
r = await call("/api/scouts/me", { key: toluKey });
const me = r.json;
ok(r.status === 200 && me.scout.code === "tolu" && me.creators.length === 1 && me.creators[0].name === "Ada Obi", "Tolu sees Ada among his creators");
ok(me.applications.length === 1 && me.applications[0].name === "Ada Obi" && me.applications[0].status === "partner", "and who applied through his link, by name");
ok(!JSON.stringify(me).includes("ada@creator.test") && !JSON.stringify(me).includes("youtube") && !JSON.stringify(me).includes("kemi"), "never their emails, details, or anyone else's applications");
ok(me.stats.visits === 2 && me.stats.subscribers === 0 && me.stats.earned === 0 && me.stats.canAsk === false && me.alsoPartner === false, "no subscribers yet: nothing earned, nothing to ask for");
r = await call("/api/scouts/payout", { method: "POST", body: {}, key: toluKey });
ok(r.status === 400 && /start at \$5/.test(r.json.error), `asking for a payout below the minimum is refused: ${r.json?.error}`);
const adaKey = await signIn("ada@creator.test");
r = await call("/api/scouts/me", { key: adaKey });
ok(r.status === 404 && r.json.code === "not_scout", "a creator has no scout dashboard");
r = await call("/api/partners/me", { key: adaKey });
ok(r.status === 200 && r.json.alsoScout === false && !JSON.stringify(r.json).includes("Tolu"), "Ada's own partner dashboard doesn't show her scout");

console.log("Pausing a scout");
await admin(`/api/admin/scouts/${tolu.id}`, { status: "paused" });
ok((await call("/api/scouts/check?code=tolu")).status === 404, "a paused scout's link stops naming them");
await call("/api/scouts/apply", { method: "POST", body: { name: "Late", email: "late@creator.test", where: "https://late.test", via: "tolu" } });
r = await admin("/api/admin/scouts");
ok(!r.json.applications.find((x) => x.email === "late@creator.test").scout, "and new applications through it aren't theirs");
r = await admin(`/api/admin/scouts/applications/${r.json.applications.find((x) => x.email === "late@creator.test").id}`, { action: "decline" });
ok(r.status === 200, "the admin can decline an application");

console.log("The pages");
let page = await fetch(base + "/scouts").then((x) => x.text());
ok(/<meta name="robots" content="noindex, nofollow">/.test(page) && /scouts\.js/.test(page) && /dash\.js/.test(page), "/scouts is served, kept out of search engines");
page = await fetch(base + "/partners/apply?via=tolu").then((x) => x.text());
ok(/id="apply"/.test(page) && /apply\.js/.test(page) && /class="foot"/.test(page), "/partners/apply is served in the site's layout");
page = await fetch(base + "/admin").then((x) => x.text());
ok(/data-tab="scouts"/.test(page) && /admin-scouts\.js/.test(page) && /id="i-scan-eye"/.test(page), "the admin dashboard has a Scouts tab");
server.kill();

// ── the counting, on an account store of its own ──
console.log("Counting");
const day = 86400000;
let clock = Date.parse("2026-12-01T12:00:00Z");
const now = () => clock;
const t0 = clock;
const ledger = new Ledger({ dir: mkdtempSync(join(tmpdir(), "sl-scouts-count-")), plans: { free: 15, pro: 300, team: 1500 }, daily: 5, freeDaily: 1, now });
const s1 = { id: "scout01", name: "Tolu", email: "tolu@scout.test", code: "tolu", per: 200, bonus: 500, minPayout: 500, status: "active", createdAt: new Date(t0).toISOString(), payouts: [], request: null };
const partner = (id, scoutAt, deal = { type: "per", amount: 800, target: 0, cap: 0 }) => ({ id, code: id, name: id, email: `${id}@creator.test`, status: "active", pays: "paid", deal, holdDays: 14, access: "", createdAt: new Date(t0).toISOString(), payouts: [], ...(scoutAt === null ? {} : { scout: { id: "scout01", at: new Date(t0 + scoutAt * day).toISOString() } }) });
ledger.data.partners = { list: { p1: partner("p1", 0, { type: "per", amount: 800, target: 0, cap: 1 }), p2: partner("p2", 5), p3: partner("p3", null) }, days: {} };
ledger.data.scouts = { list: { scout01: s1 }, applications: {}, days: {} };
const person = async (email, to, { paid, refunded = 0, provider = "paystack-test", rejected = false, claimed = 0 } = {}) => {
  const { id } = await ledger.create();
  const a = ledger.data.accounts[id];
  Object.assign(a, { email, emailSince: new Date(t0 + claimed * day).toISOString(), referral: { partner: to, at: new Date(t0 + claimed * day).toISOString(), how: "link", signup: true, ip: "", ...(rejected ? { rejected: true } : {}) } });
  if (paid !== undefined) a.payments = [{ amount: 1500000, paidAt: new Date(t0 + paid * day).toISOString(), refunded, provider }];
  return id;
};
await person("one@x.test", "p1", { paid: 1 });
await person("two@x.test", "p1", { paid: 2 });
await person("three@x.test", "p1", { paid: 2, refunded: 1500000 });
await person("four@x.test", "p1", { paid: 2, rejected: true });
await person("five@x.test", "p2", { paid: 1 });
await person("six@x.test", "p2", { paid: 6, claimed: 1 });
await person("seven@x.test", "p3", { paid: 1 });
await person("eight@x.test", "p1", { paid: 3, provider: "paystack" });
await person("nine@x.test", "p1");
let s = scoutSummary(ledger, s1, { now: t0 + 7 * day, countTest: true });
ok(s.stats.creators === 2 && s.stats.subscribers === 4 && s.stats.verified === 0 && s.stats.pending === 4 && s.stats.earned === 0,
  `on hold: ${s.stats.subscribers} subscribers (a full refund, a rejected referral, one before the creator was linked and another scout's partner don't count)`);
ok(s.stats.pendingEarnings === 4 * 200 + 500 && s.stats.bonusWaiting === 500 && !s.stats.canAsk, `$${s.stats.pendingEarnings / 100} waiting: $2 each and the $5 bonus once the first is verified`);
ok(s.stats.signups === 5, `sign-ups through his creators, from when each was linked to him: ${s.stats.signups}`);
s = scoutSummary(ledger, s1, { now: t0 + 16 * day, countTest: true });
ok(s.stats.verified === 2 && s.stats.pending === 2 && s.stats.commission === 400 && s.stats.bonus === 500 && s.stats.earned === 900 && s.stats.owed === 900,
  `16 days on: ${s.stats.verified} verified, $${s.stats.commission / 100} plus the $5 bonus = $${s.stats.earned / 100}`);
ok(s.creators.find((c) => c.id === "p1").verified === 2, "the creator's own cap of 1 doesn't limit the scout");
ok(s.stats.canAsk === true, "from $5 owed he can ask for a payout");
s = scoutSummary(ledger, s1, { now: t0 + 30 * day, countTest: false });
ok(s.stats.verified === 1 && s.stats.earned === 700, `with test payments left out (the real site), only the live payment counts: $${s.stats.earned / 100}`);
ok(scoutDealText(s1) === "$2 for every verified subscriber your creators bring, plus $5 with your first payout", "the deal in a line");

console.log("Asking for a payout");
clock = t0 + 16 * day;
const { id: toluAccount } = await ledger.create();
ledger.data.accounts[toluAccount].email = "tolu@scout.test";
const sent = [];
const scouts = createScouts({
  send: (res, status, body) => { res.status = status; res.body = body; }, readBody: async (req) => req.body || "", ledger,
  accounts: { find: () => toluAccount, adminOn: () => true, isAdmin: (req) => req.headers.authorization === "Bearer admin" },
  settings: { site: "https://stylelift.org", countTest: true, mail: { to: "team@stylelift.test", outbox: "", key: "re_testkey123456", from: "StyleLift <hi@stylelift.test>" } },
  now, fetcher: async (url, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; }, log: () => {},
});
const hit = async (path, body, auth = "") => {
  const res = {};
  await scouts.handle({ method: body === undefined ? "GET" : "POST", url: path, headers: { "content-type": "application/json", "user-agent": BROWSER, ...(auth ? { authorization: auth } : {}) }, body: body === undefined ? "" : JSON.stringify(body) }, res, path, "10.0.0.1");
  return res;
};
let x = await hit("/api/scouts/payout", {});
ok(x.status === 200 && x.body.request?.amount === 900 && x.body.stats.canAsk === false, `he asks for $${x.body.request?.amount / 100}`);
await sleep(20);
ok(sent.length === 1 && /Payout request: Tolu, \$9/.test(sent[0].subject) && sent[0].to[0] === "team@stylelift.test", `StyleLift gets an email: "${sent[0]?.subject}"`);
x = await hit("/api/scouts/payout", {});
ok(x.status === 409, "asking again before it's paid is answered with the first request");
x = await hit("/api/admin/scouts/scout01/payouts", { amount: 9, method: "Payoneer" }, "Bearer admin");
ok(x.status === 200 && x.body.request === null && x.body.stats.owed === 0 && x.body.stats.paid === 900, "recording the payout answers the request; nothing is owed");
x = await hit("/api/scouts/me");
ok(x.body.payouts.length === 1 && x.body.payouts[0].method === "Payoneer" && !("note" in x.body.payouts[0]), "the scout sees the payout");

console.log("Ending a scout");
x = await hit("/api/admin/scouts/scout01", { status: "ended" }, "Bearer admin");
ok(x.status === 200 && x.body.endedAt, "the admin ends the scout partnership");
await person("ten@x.test", "p2", { paid: 17 });
clock = t0 + 40 * day;
s = scoutSummary(ledger, s1, { now: clock, countTest: true });
ok(s.stats.subscribers === 4 && s.stats.verified === 4, `a subscriber after it ended doesn't count for him (${s.stats.subscribers} subscribers)`);
x = await hit("/api/admin/scouts/scout01", { status: "active" }, "Bearer admin");
ok(!x.body.endedAt && scoutSummary(ledger, s1, { now: clock, countTest: true }).stats.subscribers === 5, "started again, they all count");

console.log(failed ? `${failed} failed` : "all passed");
done(failed ? 1 : 0);
