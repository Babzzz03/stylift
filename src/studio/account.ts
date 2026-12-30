// Your StyleLift account on the server (web/ai.mjs, /api/account): free, Pro or Team. The AI tab and the Review tab
// share it. Its token is kept in this browser only; making one sends nothing about you or your pages.
import { posthog } from "../shared/posthog";
import { AI_SERVER, LOCAL_SERVER } from "./ai";

export interface AccountView { id?: string; plan: string; total: number; left: number; resets: string }
/** What's kept in this browser: the account's token for a server and, on a paid plan, when the server last said so. */
interface Saved { server?: string; token?: string; paid?: { plan: string; at: number } }
const KEY = "aiAccount"; // (named before there was more than AI on it)
const LOCAL = "aiServer";
const store = () => (globalThis as unknown as { chrome?: typeof chrome }).chrome?.storage?.local;
const readSaved = async (): Promise<Saved> => {
  const s = store();
  return s ? (((await s.get(KEY)) as Record<string, Saved | undefined>)[KEY] || {}) : {};
};

/** Where StyleLift's server is: the build's (an https address, or a local one), else a local test server set in Settings. */
export async function aiServer(): Promise<string> {
  if (AI_SERVER && (/^https:\/\//.test(AI_SERVER) || LOCAL_SERVER.test(AI_SERVER))) return AI_SERVER;
  const s = store();
  const local = s ? String(((await s.get(LOCAL)) as Record<string, unknown>)[LOCAL] || "").replace(/\/+$/, "") : "";
  return LOCAL_SERVER.test(local) ? local : "";
}

/**
 * Tell PostHog who this is: the account's id (the part of its token before the first dot; the token itself is a secret
 * and is never sent). Called whenever the account becomes known; only identifies when the id is new to this browser,
 * and a replaced account (a new server) starts clean.
 */
export function identifyAccount(token: string, plan?: string): void {
  const id = token.split(".")[0];
  if (!id) return;
  if (posthog.get_distinct_id() !== id) {
    if (posthog.get_property("$user_state") === "identified") posthog.reset();
    posthog.identify(id, plan ? { plan } : undefined);
  } else if (plan) posthog.setPersonProperties({ plan });
}

/** The account's token for this server, made the first time it's needed. */
export async function accountToken(server: string, make = true): Promise<string> {
  const s = store();
  const saved = await readSaved();
  if (saved.server === server && saved.token) return saved.token;
  if (!make) return "";
  const r = await fetch(`${server}/api/account`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const d = (await r.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!r.ok || !d.token) throw new Error(d.error || "Couldn't reach StyleLift's server. Check your connection, then try again.");
  await s?.set({ [KEY]: { server, token: d.token } });
  return d.token;
}
/** The account's plan and credits (a token the server doesn't know is replaced by a new account). */
export async function accountView(server: string): Promise<{ token: string; view: AccountView }> {
  for (let n = 0; n < 2; n++) {
    const token = await accountToken(server);
    let r: Response;
    try {
      r = await fetch(`${server}/api/account`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
    } catch {
      throw new Error("Couldn't reach StyleLift's server. Check your connection, then try again.");
    }
    if (r.status === 401) { await store()?.set({ [KEY]: {} }); continue; }
    const d = (await r.json().catch(() => ({}))) as AccountView & { error?: string };
    if (!r.ok) throw new Error(d.error || `The server answered ${r.status}.`);
    identifyAccount(token, d.plan);
    return { token, view: d };
  }
  throw new Error("Couldn't set up your StyleLift account. Please try again.");
}
export const paidPlan = (plan: string | undefined) => plan === "pro" || plan === "team";

// ── what the plan allows (shared/pro-gate.ts asks before a Pro export) ──
/** open: this build has no server, so there are no plans to check (local builds and tests); unknown: it couldn't be asked. */
export interface PlanCheck { state: "paid" | "free" | "open" | "unknown"; id: string; email: string; error?: string }
const FRESH = 10 * 60000; // a paid plan is asked about again after this long, without holding the export up
const KEEP = 7 * 86400000; // and counts for this long when the server can't be reached

/**
 * The plan this browser's account is on. Never makes an account: without one, it's Free and nothing is sent. A paid
 * plan the server confirmed lately is trusted straight away (now: ask anyway), so paying customers don't wait and can
 * export while offline.
 */
export async function planCheck(server: string, now = false): Promise<PlanCheck> {
  if (!server) return { state: "open", id: "", email: "" };
  const saved = await readSaved();
  const token = saved.server === server ? saved.token || "" : "";
  if (!token) return { state: "free", id: "", email: "" };
  const id = token.split(".")[0];
  const age = saved.paid && paidPlan(saved.paid.plan) ? Date.now() - saved.paid.at : Infinity;
  if (!now && age < KEEP) {
    if (age > FRESH) void askPlan(server, token, id, true).catch(() => {});
    return { state: "paid", id, email: "" };
  }
  return askPlan(server, token, id, age < KEEP);
}
async function askPlan(server: string, token: string, id: string, wasPaid: boolean): Promise<PlanCheck> {
  let d: AccountView & { email?: string; error?: string };
  try {
    const r = await fetch(`${server}/api/account`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(12000) });
    d = await r.json();
    if (r.status === 401) d = { plan: "free", total: 0, left: 0, resets: "" }; // not an account there (signed out elsewhere)
    else if (!r.ok) throw new Error(d.error || `The server answered ${r.status}.`);
  } catch {
    if (wasPaid) return { state: "paid", id, email: "" };
    return { state: "unknown", id, email: "", error: "StyleLift couldn't check your plan. Check your connection, then try again." };
  }
  const paid = paidPlan(d.plan);
  const cur = await readSaved(); // (someone may have signed in while this was on its way)
  if (cur.token === token && (paid || cur.paid)) await store()?.set({ [KEY]: { server, token, ...(paid ? { paid: { plan: d.plan, at: Date.now() } } : {}) } });
  identifyAccount(token, d.plan);
  return { state: paid ? "paid" : "free", id, email: d.email || "" };
}
/** Sign in with a code from an email: ask for one, then trade it for this account's token on this browser. */
export async function emailCode(server: string, email: string): Promise<void> {
  await authPost(server, "/api/auth/start", { email });
}
export async function signInWithCode(server: string, email: string, code: string): Promise<string> {
  const d = await authPost(server, "/api/auth/verify", { email, code });
  await store()?.set({ [KEY]: { server, token: String(d.token) } });
  return String(d.email || email);
}
async function authPost(server: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  const token = await accountToken(server, false); // (a browser's nameless account becomes the person's own, credits and all)
  let r: Response;
  try {
    r = await fetch(server + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  } catch {
    throw new Error("Couldn't reach StyleLift's server. Check your connection, then try again.");
  }
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw Object.assign(new Error(String(d.error || `The server answered ${r.status}.`)), { code: d.code });
  return d;
}
