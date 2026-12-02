// Your StyleLift account on the server (web/ai.mjs, /api/account): free, Pro or Team. The AI tab and the Review tab
// share it. Its token is kept in this browser only; making one sends nothing about you or your pages.
export interface AccountView { id?: string; plan: string; total: number; left: number; resets: string }
const KEY = "aiAccount"; // (named before there was more than AI on it)
const store = () => (globalThis as unknown as { chrome?: typeof chrome }).chrome?.storage?.local;

/** The account's token for this server, made the first time it's needed. */
export async function accountToken(server: string, make = true): Promise<string> {
  const s = store();
  const saved = s ? ((((await s.get(KEY)) as Record<string, { server?: string; token?: string } | undefined>)[KEY]) || {}) : {};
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
    return { token, view: d };
  }
  throw new Error("Couldn't set up your StyleLift account. Please try again.");
}
export const paidPlan = (plan: string | undefined) => plan === "pro" || plan === "team";
