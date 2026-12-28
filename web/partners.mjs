// Partners: creators and affiliates who bring StyleLift customers. Each partner has a link of their own
// (https://stylelift.org/?ref=<code>, on any page of the site) and a dashboard of their own (/partners, after signing in
// with the partner's email) with their clicks, sign-ups, subscribers, verified subscribers, what they've earned and what
// has been paid. The admin adds partners, sets each one's deal and records payouts (/admin, Partners tab). Many partners,
// many dashboards: each partner sees only their own numbers, and the people they referred only as masked emails.
//
//   POST /api/partners/click   { code }                a visit through a partner's link (site.js sends it once a visit)
//   GET  /api/partners/check?code=<code>             → { ok, name }: is this a partner's code (Studio's referral field)
//   POST /api/partners/claim   { code, how } (Bearer)  this signed-in account came through that partner (link or code)
//   GET  /api/partners/me      (Bearer)                the signed-in partner's own dashboard
//   Admin (Authorization: Bearer STYLELIFT_ADMIN_KEY):
//   GET  /api/admin/partners                          every partner, with its numbers
//   POST /api/admin/partners   { name, email, code, pays, type, amount, target, cap, holdDays, access, note, scout,
//                                application }: scout, the id of the scout who brought them (scouts.mjs); application,
//                                the creator's application this partner is made from
//   GET  /api/admin/partners/<id>                     one partner: numbers, referrals (with emails), payouts
//   POST /api/admin/partners/<id>                     change it (the same fields but application, and status: active,
//                                                     paused or ended)
//   POST /api/admin/partners/<id>/payouts             { amount, method, note }: a payout made outside StyleLift; { remove }
//   POST /api/admin/partners/<id>/referrals           { email }: count an existing account for this partner by hand
//   POST /api/admin/partners/<id>/referrals/<account> { action: "reject" | "restore" }
//
// What counts:
//   click       a visit through the link (link preview bots left out); "visitors" counts each browser once a day.
//   sign-up     an account that signed in with its email for the first time, through the partner's link or code.
//   subscriber  a referred account that paid for Pro or Team after it was referred, and wasn't refunded in full.
//   verified    what the deal pays for. pays "paid" (the default): a subscriber whose first payment is older than the
//               partner's hold (14 days unless set), so a refund can still come first. pays "signup": a sign-up, one per
//               person (Gmail dots and +tags don't make a new one).
//   earned      deal "per": amount for each verified subscriber (up to cap, when one is set). Deal "fixed": the amount,
//               once the verified count reaches the target.
// A customer belongs to one partner, the first that claims it; a partner can't refer themselves; an account that had
// already paid can't be claimed. Test-mode payments (Paystack and Stripe test keys) count only off Render, or with
// STYLELIFT_PARTNERS_COUNT_TEST=1: on the real site a test card would otherwise make a "subscriber" for nothing.
// Kept: each partner's deal, payouts and clicks counted per day; on a referred account, which partner, when, how, and a
// salted hash of the connection it was claimed from (to spot many sign-ups from one network). No IP addresses are kept.
// Settings: STYLELIFT_SITE_URL (https://stylelift.org) for the links, STYLELIFT_PARTNERS_COUNT_TEST.
import { createHash, randomBytes } from "node:crypto";
import { localEnv } from "./browserless.mjs";

const DAY = 86400000;
const CODE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FRESH_MS = 2 * 3600000; // a sign-up: the account's email came this recently before the claim
const SLACK_MS = 10 * 60000; // a payment this long before the claim still counts (the claim and the checkout race)
export const WINDOW_DAYS = 60; // how long a browser remembers a partner's link (site.js and billing.js)
export const BOT = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|skype|headless|lighthouse|curl\/|wget|python|node-fetch|axios|go-http/i;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const problem = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });
const iso = (t) => new Date(t).toISOString();
const dayOf = (t) => iso(t).slice(0, 10);

export function partnerSettings(env = { ...localEnv(), ...process.env }) {
  const site = String(env.STYLELIFT_SITE_URL || "").replace(/\/+$/, "");
  const flag = String(env.STYLELIFT_PARTNERS_COUNT_TEST ?? "");
  return {
    site: /^https?:\/\/[^\s/?#]+$/.test(site) ? site : "https://stylelift.org",
    countTest: flag ? /^(1|true|yes)$/i.test(flag) : !env.RENDER,
  };
}

/** One person's email however it's written: lower case, no +tag, and Gmail's dots don't make another address. */
export function samePerson(email) {
  const [user = "", domain = ""] = String(email || "").trim().toLowerCase().split("@");
  const base = user.split("+")[0];
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return `${gmail ? base.replace(/\./g, "") : base}@${gmail ? "gmail.com" : domain}`;
}
/** j•••@g•••.com: enough for a partner to tell their referrals apart, not enough to know who they are. */
export function maskEmail(email) {
  const [user = "", domain = ""] = String(email || "").split("@");
  const dot = domain.lastIndexOf(".");
  const name = dot > 0 ? domain.slice(0, dot) : domain, tld = dot > 0 ? domain.slice(dot) : "";
  return user ? `${user[0]}•••@${name ? name[0] + "•••" : ""}${tld}` : "•••";
}
/** A payment made with a test key (all of them until live billing exists; one without a provider is taken as test). */
const testPayment = (p, a) => /-test$/.test(String(p.provider || a.billing?.provider || "paystack-test"));
/** What a deal has earned for this many verified subscribers, in cents. */
export const earnings = (deal, n) => (deal.type === "fixed" ? (n >= deal.target ? deal.amount : 0) : deal.amount * (deal.cap ? Math.min(n, deal.cap) : n));

/** One referred account, as its partner's deal sees it. */
export function referralState(a, partner, { now, countTest }) {
  const r = a.referral;
  // payments from when it was referred; one counted by hand (how "admin") counts from when the partnership began
  const since = r.how === "admin" ? Date.parse(partner.createdAt) : Date.parse(r.at) - SLACK_MS;
  const after = (a.payments || []).filter((p) => (p.amount || 0) > 0 && Date.parse(p.paidAt) >= since && (countTest || !testPayment(p, a)));
  const kept = after.filter((p) => (p.refunded || 0) < p.amount);
  const first = kept.map((p) => Date.parse(p.paidAt)).sort((x, y) => x - y)[0];
  const subscribed = first !== undefined;
  const verifiesAt = subscribed ? first + partner.holdDays * DAY : 0;
  const signup = !!r.signup;
  return {
    signup,
    subscribed,
    refunded: !subscribed && after.length > 0,
    verified: !r.rejected && (partner.pays === "signup" ? signup : subscribed && now >= verifiesAt),
    subscribedAt: subscribed ? iso(first) : "",
    verifiesOn: subscribed && partner.pays !== "signup" ? iso(verifiesAt) : "",
  };
}

/** Everything about one partner's referrals: each referred account, the totals, the earnings and the last 30 days. */
export function summarize(ledger, partner, { now, countTest }) {
  const t = now;
  const list = Object.entries(ledger.data.accounts)
    .filter(([, a]) => a.referral?.partner === partner.id)
    .sort((x, y) => String(x[1].referral.at).localeCompare(String(y[1].referral.at)));
  const nets = new Map();
  for (const [, a] of list) if (a.referral.ip) nets.set(a.referral.ip, (nets.get(a.referral.ip) || 0) + 1);
  const people = new Set();
  const rows = list.map(([id, a]) => {
    const s = referralState(a, partner, { now: t, countTest });
    const flags = [];
    const person = samePerson(a.email);
    if (a.email && people.has(person)) {
      flags.push("same person as an earlier referral");
      if (partner.pays === "signup") s.verified = false; // one sign-up per person
    }
    if (a.email) people.add(person);
    const shared = a.referral.ip ? nets.get(a.referral.ip) || 0 : 0;
    if (shared >= 3) flags.push(`${shared} referrals from one network`);
    const rejected = !!a.referral.rejected;
    const status = rejected ? "not-counted" : s.verified ? "verified" : s.subscribed ? "subscribed" : s.refunded ? "refunded" : s.signup ? (partner.pays === "signup" ? "not-counted" : "signed-up") : "linked";
    return { id, a, ...s, flags, rejected, status };
  });
  const live = rows.filter((r) => !r.rejected);
  const count = (f) => live.filter(f).length;
  const verified = count((r) => r.verified);
  const pending = partner.pays === "signup" ? 0 : count((r) => r.subscribed && !r.verified);
  const earned = earnings(partner.deal, verified);
  const paid = (partner.payouts || []).reduce((n, x) => n + (x.amount || 0), 0);
  const days = ledger.data.partners?.days?.[partner.id] || {};
  let clicks = 0, visitors = 0, clicks30 = 0, visitors30 = 0;
  const from = dayOf(t - 29 * DAY);
  for (const [d, c] of Object.entries(days)) {
    clicks += c.clicks || 0;
    visitors += c.visitors || 0;
    if (d >= from) { clicks30 += c.clicks || 0; visitors30 += c.visitors || 0; }
  }
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const d = dayOf(t - i * DAY);
    series.push({ day: d, clicks: days[d]?.clicks || 0, visitors: days[d]?.visitors || 0, signups: 0, subscribers: 0 });
  }
  const at = new Map(series.map((s) => [s.day, s]));
  for (const r of live) {
    if (r.signup) { const s = at.get(String(r.a.referral.at).slice(0, 10)); if (s) s.signups++; }
    if (r.subscribed) { const s = at.get(r.subscribedAt.slice(0, 10)); if (s) s.subscribers++; }
  }
  const subscribers = count((r) => r.subscribed);
  return {
    rows,
    series,
    stats: {
      clicks, visitors, clicks30, visitors30,
      referred: live.length,
      signups: count((r) => r.signup),
      subscribers,
      verified,
      pending,
      refunded: count((r) => r.refunded),
      rejected: rows.length - live.length,
      flagged: rows.filter((r) => r.flags.length).length,
      conversion: visitors ? subscribers / visitors : 0,
      target: partner.deal.type === "fixed" ? partner.deal.target : 0,
      earned,
      pendingEarnings: Math.max(0, earnings(partner.deal, verified + pending) - earned),
      paid,
      owed: Math.max(0, earned - paid),
      currency: "USD",
    },
  };
}

export function createPartners({ send, readBody, ledger, accounts, settings = partnerSettings(), now = Date.now, log = (m) => console.error(m) }) {
  const seen = new Map();
  const limit = (key, most, ms) => {
    const t = (seen.get(key) || []).filter((x) => now() - x < ms);
    seen.set(key, t);
    if (t.length >= most) return false;
    t.push(now());
    return true;
  };
  setInterval(() => { for (const [k, t] of seen) if (t.every((x) => now() - x > DAY)) seen.delete(k); }, 3600000).unref();
  // a visitor is counted once a day per partner, by a hash that's forgotten with the day (and never written down)
  const visits = { day: "", keys: new Set(), salt: randomBytes(16).toString("hex") };
  // clicks are saved in batches (a busy post shouldn't write the whole account store once per visit)
  let later = null;
  const saveSoon = () => {
    if (later) return;
    later = setTimeout(() => { later = null; Promise.resolve(ledger.save()).catch((e) => log("Partner clicks weren't saved: " + (e?.message || e))); }, 10000);
    later.unref?.();
  };
  const flush = async () => { if (later) { clearTimeout(later); later = null; await ledger.save(); } };

  const data = () => {
    const d = (ledger.data.partners ||= {});
    d.list ||= {};
    d.days ||= {};
    d.salt ||= randomBytes(16).toString("hex"); // for the network hashes on referrals (kept, so they can be compared)
    return d;
  };
  const all = () => Object.values(data().list);
  const byCode = (code) => {
    const c = String(code || "").trim().toLowerCase();
    return CODE.test(c) ? all().find((p) => p.code === c) || null : null;
  };
  const byEmail = (email) => {
    const e = String(email || "").trim().toLowerCase();
    return e ? all().find((p) => p.email === e) || null : null;
  };
  const netOf = (ip) => (ip ? sha(`${data().salt}:${ip}`).slice(0, 16) : "");
  const link = (p, path = "/") => `${settings.site}${path}?ref=${p.code}`;
  const dealText = (p) => {
    const usd = (c) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 })}`;
    const what = p.pays === "signup" ? "verified sign-up" : "verified subscriber";
    if (p.deal.type === "fixed") return `${usd(p.deal.amount)} for ${p.deal.target} ${what}s`;
    return `${usd(p.deal.amount)} for every ${what}${p.deal.cap ? `, up to ${p.deal.cap}` : ""}`;
  };
  const sum = (p) => summarize(ledger, p, { now: now(), countTest: settings.countTest });
  const card = (p) => ({
    id: p.id, name: p.name, code: p.code, status: p.status, pays: p.pays, deal: p.deal, holdDays: p.holdDays, access: p.access,
    dealText: dealText(p), link: link(p), createdAt: p.createdAt,
  });
  // the scout who brought a partner (scouts.mjs), for the admin
  const scouts = () => ledger.data.scouts?.list || {};
  const scoutCard = (p) => {
    const s = p.scout && Object.hasOwn(scouts(), p.scout.id) ? scouts()[p.scout.id] : null;
    return s ? { id: s.id, name: s.name, code: s.code, at: p.scout.at } : null;
  };
  /** The admin's choice of scout for a partner: { id, at } (kept when it's the same scout), null for none. */
  function readScout(b, old, email) {
    if (!("scout" in b)) return old?.scout || null;
    const id = String(b.scout || "");
    if (!id) return null;
    const s = Object.hasOwn(scouts(), id) ? scouts()[id] : null;
    if (!s) throw problem(400, "That scout isn't one we have.");
    if (samePerson(s.email) === samePerson(email)) throw problem(400, "A scout isn't paid for their own partnership: choose no scout.");
    return old?.scout?.id === id ? old.scout : { id, at: iso(now()) };
  }

  /** The plan a partner's deal gives them (premium access to make content with), on their own account. Only a free
   *  account, or one this gave access to before, is changed: a paying customer's plan is never touched. */
  async function grant(p) {
    const id = p?.email ? ledger.findEmail(p.email) : null;
    if (!id) return;
    const a = await ledger.account(id);
    const want = p.status === "ended" ? "" : p.access;
    if (want && a.plan !== want && (a.plan === "free" || a.planSource === "partner")) {
      a.plan = want;
      a.planSource = "partner";
      await ledger.save();
      await ledger.logAdmin("partner access", id, `${want} (partner ${p.code})`);
    } else if (!want && a.planSource === "partner") {
      a.plan = "free";
      delete a.planSource;
      await ledger.save();
      await ledger.logAdmin("partner access", id, `removed (partner ${p.code})`);
    }
  }

  /** This account came through the partner with this code. The first partner keeps a customer. */
  async function claim(id, code, { how = "link", ip = "" } = {}) {
    const p = byCode(code);
    if (!p || p.status !== "active") return { claimed: false, reason: "unknown" };
    const a = ledger.data.accounts[id];
    if (!a?.email) return { claimed: false, reason: "signin" };
    if (a.referral) return a.referral.partner === p.id ? { claimed: true, partner: p.name, already: true } : { claimed: false, reason: "taken" };
    if (samePerson(a.email) === samePerson(p.email)) return { claimed: false, reason: "self" };
    if ((a.payments || []).some((x) => (x.amount || 0) > 0)) return { claimed: false, reason: "customer" };
    const signup = !!a.emailSince && now() - Date.parse(a.emailSince) < FRESH_MS;
    a.referral = { partner: p.id, at: iso(now()), how: how === "code" ? "code" : "link", signup, ip: netOf(ip) };
    await ledger.save();
    return { claimed: true, partner: p.name };
  }

  // ── the admin's side ──
  const money = (v, what) => {
    const n = Math.round(Number(v) * 100);
    if (!Number.isFinite(n) || n < 0 || n > 100000000) throw problem(400, `Enter ${what} in dollars, like 10 or 150.`);
    return n;
  };
  const whole = (v, low, high, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < low || n > high) throw problem(400, `${what} must be a whole number from ${low} to ${high}.`);
    return n;
  };
  /** A partner from the admin's form (every field, or the ones changed on an existing partner). */
  function readPartner(b, old = null) {
    const text = (k, max, or = "") => (k in b ? String(b[k] ?? "").trim().slice(0, max) : or);
    const name = text("name", 80, old?.name);
    if (!name) throw problem(400, "Give the partner a name.");
    const email = text("email", 254, old?.email).toLowerCase();
    if (!EMAIL.test(email)) throw problem(400, "Enter the partner's email: it's how they sign in to their dashboard.");
    const code = text("code", 32, old?.code).toLowerCase();
    if (!CODE.test(code)) throw problem(400, "A code is 3 to 32 lower case letters, numbers or dashes, like ada or ada-designs.");
    const pays = ("pays" in b ? b.pays : old?.pays) === "signup" ? "signup" : "paid";
    const type = ("type" in b ? b.type : old?.deal?.type) === "fixed" ? "fixed" : "per";
    const amount = "amount" in b ? money(b.amount, "the amount") : old?.deal?.amount ?? 1000;
    if (!amount) throw problem(400, "Enter the amount the deal pays.");
    const target = type === "fixed" ? ("target" in b ? whole(b.target, 1, 100000, "The target") : old?.deal?.target || 15) : 0;
    const cap = type !== "per" ? 0 : !("cap" in b) ? old?.deal?.cap || 0 : b.cap === "" || b.cap === null ? 0 : whole(b.cap, 0, 100000, "The most paid for");
    const holdDays = "holdDays" in b ? whole(b.holdDays, 0, 120, "The hold") : old?.holdDays ?? 14;
    const access = ["pro", "team"].includes("access" in b ? b.access : old?.access) ? ("access" in b ? b.access : old.access) : "";
    const status = old ? (["active", "paused", "ended"].includes(b.status) ? b.status : old.status) : "active";
    const note = text("note", 500, old?.note || "");
    const other = (p) => !old || p.id !== old.id;
    if (all().some((p) => other(p) && p.code === code)) throw problem(409, `The code ${code} belongs to another partner.`);
    if (all().some((p) => other(p) && p.email === email)) throw problem(409, "Another partner already uses that email.");
    return { name, email, code, pays, deal: { type, amount, target, cap }, holdDays, access, status, note };
  }
  /** One partner in full, for the admin: its numbers, every referral (with emails, flags) and its payouts. */
  function adminDetail(p) {
    const s = sum(p);
    return {
      ...card(p), email: p.email, note: p.note, scout: scoutCard(p),
      stats: s.stats, series: s.series,
      payouts: [...(p.payouts || [])].reverse(),
      referrals: s.rows.slice().reverse().slice(0, 500).map((r) => ({
        account: r.id, email: r.a.email || "", at: r.a.referral.at, how: r.a.referral.how, plan: r.a.plan, status: r.status,
        signup: r.signup, subscribed: r.subscribed, subscribedAt: r.subscribedAt, verifiesOn: r.verifiesOn, flags: r.flags, rejected: r.rejected,
      })),
      settings: { countTest: settings.countTest },
    };
  }
  async function adminRoute(req, path, ip) {
    if (!accounts.adminOn()) throw problem(503, "The admin dashboard isn't configured on this server.", { code: "admin_off" });
    if (!accounts.isAdmin(req, ip)) throw problem(401, "Admin access wasn't accepted.", { code: "admin_auth" });
    const body = async () => {
      try { return JSON.parse((await readBody(req, 4000)) || "{}"); } catch { throw problem(400, "Bad request."); }
    };
    const list = data().list;
    if (path === "/api/admin/partners") {
      if (req.method === "GET") {
        const partners = all().sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).map((p) => ({ ...card(p), email: p.email, note: p.note, scout: scoutCard(p), stats: sum(p).stats }));
        const total = (k) => partners.reduce((n, p) => n + (p.stats[k] || 0), 0);
        const choices = Object.values(scouts()).map((s) => ({ id: s.id, name: s.name, code: s.code, status: s.status }));
        return [200, { partners, scouts: choices, totals: { partners: partners.length, active: partners.filter((p) => p.status === "active").length, clicks30: total("clicks30"), visitors30: total("visitors30"), signups: total("signups"), subscribers: total("subscribers"), verified: total("verified"), earned: total("earned"), owed: total("owed"), paid: total("paid") }, settings: { countTest: settings.countTest, site: settings.site } }];
      }
      if (req.method === "POST") {
        const b = await body();
        const fields = readPartner(b);
        const scout = readScout(b, null, fields.email);
        const apps = ledger.data.scouts?.applications || {};
        const from = b.application && Object.hasOwn(apps, String(b.application)) ? apps[String(b.application)] : null;
        if (b.application && !from) throw problem(404, "That application isn't there any more.");
        if (from?.partner && list[from.partner]) throw problem(409, `That application is already the partner ${list[from.partner].name}.`);
        const id = randomBytes(6).toString("base64url");
        list[id] = { id, ...fields, ...(scout ? { scout } : {}), createdAt: iso(now()), payouts: [] };
        if (from) Object.assign(from, { status: "partner", partner: id, decidedAt: iso(now()) });
        await ledger.save();
        await ledger.logAdmin("partner", "partner:" + id, `added ${fields.code}: ${dealText(list[id])}`);
        await grant(list[id]);
        return [201, adminDetail(list[id])];
      }
      throw problem(405, "Not allowed.");
    }
    const m = /^\/api\/admin\/partners\/([\w-]{6,16})(?:\/(payouts|referrals)(?:\/([\w-]{8,24}))?)?$/.exec(path);
    if (!m || !Object.hasOwn(list, m[1])) throw problem(404, "No such partner.");
    const p = list[m[1]];
    if (!m[2]) {
      if (req.method === "GET") return [200, adminDetail(p)];
      if (req.method !== "POST") throw problem(405, "Not allowed.");
      const before = dealText(p), code = p.code, status = p.status;
      const b = await body();
      const fields = readPartner(b, p);
      const scout = readScout(b, p, fields.email);
      Object.assign(p, fields);
      if (scout) p.scout = scout;
      else delete p.scout;
      await ledger.save();
      const changes = [code !== p.code ? `code ${code} → ${p.code}` : "", before !== dealText(p) ? dealText(p) : "", status !== p.status ? p.status : ""].filter(Boolean).join(", ");
      await ledger.logAdmin("partner", "partner:" + p.id, `changed ${p.code}${changes ? `: ${changes}` : ""}`);
      await grant(p);
      return [200, adminDetail(p)];
    }
    if (req.method !== "POST") throw problem(405, "Not allowed.");
    const b = await body();
    if (m[2] === "payouts" && !m[3]) {
      if (b.remove) {
        const was = (p.payouts || []).find((x) => x.id === String(b.remove));
        if (!was) throw problem(404, "That payout isn't on this partner.");
        p.payouts = p.payouts.filter((x) => x !== was);
        await ledger.save();
        await ledger.logAdmin("partner payout", "partner:" + p.id, `removed $${(was.amount / 100).toFixed(2)}`);
        return [200, adminDetail(p)];
      }
      const amount = money(b.amount, "the payout");
      if (!amount) throw problem(400, "Enter how much was paid.");
      const on = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || "")) && Date.parse(b.date) <= now() + DAY ? iso(Date.parse(b.date)) : iso(now());
      p.payouts = [...(p.payouts || []), { id: randomBytes(6).toString("base64url"), amount, at: on, method: String(b.method || "").trim().slice(0, 40), note: String(b.note || "").trim().slice(0, 200) }];
      await ledger.save();
      await ledger.logAdmin("partner payout", "partner:" + p.id, `paid $${(amount / 100).toFixed(2)}${b.method ? ` by ${String(b.method).slice(0, 40)}` : ""}`);
      return [200, adminDetail(p)];
    }
    if (m[2] === "referrals" && !m[3]) {
      // someone who came through the partner but didn't use the link or code (they say so): the admin counts them
      const email = String(b.email || "").trim().toLowerCase();
      const id = ledger.findEmail(email);
      if (!id) throw problem(404, "No signed-in StyleLift account has that email.");
      const a = ledger.data.accounts[id];
      if (a.referral && a.referral.partner !== p.id) throw problem(409, `That account already counts for ${list[a.referral.partner]?.name || "another partner"}.`);
      if (samePerson(email) === samePerson(p.email)) throw problem(400, "A partner can't refer themselves.");
      a.referral = { partner: p.id, at: iso(now()), how: "admin", signup: !!a.emailSince && Date.parse(a.emailSince) >= Date.parse(p.createdAt), ip: "" };
      await ledger.save();
      await ledger.logAdmin("partner referral", id, `counted for ${p.code} by hand`);
      return [200, adminDetail(p)];
    }
    const a = ledger.data.accounts[m[3]];
    if (!a?.referral || a.referral.partner !== p.id) throw problem(404, "That account isn't one of this partner's referrals.");
    if (b.action !== "reject" && b.action !== "restore") throw problem(400, "Choose reject or restore.");
    if (b.action === "reject") a.referral.rejected = true;
    else delete a.referral.rejected;
    await ledger.save();
    await ledger.logAdmin("partner referral", m[3], `${b.action === "reject" ? "not counted" : "counted again"} for ${p.code}`);
    return [200, adminDetail(p)];
  }

  // ── the partner's own dashboard ──
  const LABEL = { verified: "Verified", subscribed: "Subscribed", refunded: "Refunded", "signed-up": "Signed up", linked: "Came through your link", "not-counted": "Not counted" };
  function partnerView(p) {
    const s = sum(p);
    return {
      partner: { ...card(p), windowDays: WINDOW_DAYS, links: { home: link(p), pricing: link(p, "/pricing"), start: link(p, "/get-started") } },
      stats: s.stats,
      series: s.series,
      referrals: s.rows.slice().reverse().slice(0, 300).map((r) => ({
        who: maskEmail(r.a.email), at: r.a.referral.at, how: r.a.referral.how === "admin" ? "added by StyleLift" : r.a.referral.how,
        status: r.status, label: LABEL[r.status], subscribed: r.subscribed, verifiesOn: r.status === "subscribed" ? r.verifiesOn : "",
      })),
      payouts: [...(p.payouts || [])].reverse().map(({ amount, at, method }) => ({ amount, at, method })),
      alsoScout: Object.values(scouts()).some((s) => s.email === p.email),
    };
  }

  return {
    flush,
    claim,
    /** A sign-in (auth.mjs): a partner's account gets the access its deal includes. Never fails a sign-in. */
    async signedIn(id, email) {
      try { const p = byEmail(email); if (p) await grant(p); } catch (e) { log("Partner access wasn't given: " + (e?.message || e)); }
    },
    async handle(req, res, path, ip) {
      const admin = path === "/api/admin/partners" || path.startsWith("/api/admin/partners/");
      if (!admin && !path.startsWith("/api/partners/")) return false;
      const reply = (status, body) => { send(res, status, body, undefined, { "cache-control": "no-store" }); return true; };
      try {
        if (!ledger) throw problem(503, "Accounts aren't set up on this server.", { code: "off" });
        if (req.method === "POST" && !/^application\/json\b/i.test(req.headers["content-type"] || "")) throw problem(415, "Bad request.");
        if (admin) { const [status, body] = await adminRoute(req, path, ip); return reply(status, body); }
        if (path === "/api/partners/click" && req.method === "POST") {
          if (!limit("click:" + ip, 60, 3600000)) return reply(429, { ok: false, error: "Too many visits from this connection." });
          let b;
          try { b = JSON.parse(await readBody(req, 500)); } catch { throw problem(400, "Bad request."); }
          const p = byCode(b?.code);
          if (!p || p.status !== "active") return reply(404, { ok: false });
          if (!BOT.test(String(req.headers["user-agent"] || ""))) {
            const day = dayOf(now());
            if (visits.day !== day) Object.assign(visits, { day, keys: new Set() });
            const days = (data().days[p.id] ||= {});
            const c = (days[day] ||= { clicks: 0, visitors: 0 });
            c.clicks++;
            const who = sha(`${visits.salt}:${p.id}:${ip}:${req.headers["user-agent"] || ""}`);
            if (!visits.keys.has(who)) { visits.keys.add(who); c.visitors++; }
            const keys = Object.keys(days);
            if (keys.length > 400) for (const k of keys.sort().slice(0, keys.length - 400)) delete days[k];
            saveSoon();
          }
          return reply(200, { ok: true, name: p.name, days: WINDOW_DAYS });
        }
        if (path === "/api/partners/check" && req.method === "GET") {
          if (!limit("check:" + ip, 30, 60000)) throw problem(429, "Too many tries. Wait a minute.");
          const p = byCode(new URL(req.url || path, "http://local").searchParams.get("code"));
          return p && p.status === "active" ? reply(200, { ok: true, name: p.name }) : reply(404, { ok: false, error: "That referral code isn't one we know." });
        }
        const id = accounts.find(req);
        if (!id) throw problem(401, "Sign in to StyleLift first.", { code: "account" });
        if (path === "/api/partners/claim" && req.method === "POST") {
          if (!limit("claim:" + id, 10, 3600000)) throw problem(429, "Too many tries. Try again in an hour.");
          let b;
          try { b = JSON.parse(await readBody(req, 500)); } catch { throw problem(400, "Bad request."); }
          const done = await claim(id, b?.code, { how: b?.how, ip });
          if (done.reason === "signin") throw problem(401, "Sign in with your email first.", { code: "signin" });
          return reply(200, done);
        }
        if (path === "/api/partners/me" && req.method === "GET") {
          const email = ledger.data.accounts[id]?.email;
          if (!email) throw problem(401, "Sign in with your email first.", { code: "signin" });
          const p = byEmail(email);
          if (!p) throw problem(404, "This email isn't set up as a StyleLift partner.", { code: "not_partner", email });
          await grant(p);
          return reply(200, partnerView(p));
        }
        throw problem(404, "Not found.");
      } catch (e) {
        if (!e?.status) log("Partner request failed: " + (e?.stack || e));
        return reply(e?.status || 500, { error: e?.status ? e.message : "Something went wrong. Please try again.", ...(e?.extra || {}) });
      }
    },
  };
}
