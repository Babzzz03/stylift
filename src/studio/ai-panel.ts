// AI edits: the AI tab. Say what to change about the part of the page you picked ("make this section darker",
// "rewrite this for dentists"); the changes land as one step you can undo here or with ⌘Z. Credits come from
// StyleLift's server, which holds the AI service's key. Nothing is sent until you press Ask. See ai.ts.
import { icon, type IconName } from "../shared/icons";
import { posthog } from "../shared/posthog";
import { identifyAccount } from "./account";
import { codeField, resendLine } from "./code-field";
import { AI_SERVER, LOCAL_SERVER, MAX_ASK, priceOf, type AiPlan, type AiReply, type AiSize } from "./ai";

export interface AiTarget { id: string; name: string; icon: IconName; words: boolean }
export interface AiDone { layers: number; texts: number; fixed: number; missing: number; undo(): string; redo(): string }
export interface AiHost {
  el: HTMLElement;
  /** the AI tab is the one showing (an answer that comes back later never draws over another tab) */
  active(): boolean;
  target(): AiTarget | null;
  /** the breakpoint being edited, as a label ("Desktop") */
  scope(): string;
  /** the screen the part is seen on, for the AI ("Desktop, 1440 px wide") */
  screen(): string;
  /** the picked part, ready to send (null: nothing picked; "big": more than one edit can take) */
  plan(): AiPlan | null | "big";
  /** a stamp for the page that's open, so a reply that comes back after you've moved on isn't put on the wrong page */
  where(): string;
  apply(plan: AiPlan, reply: AiReply): Promise<AiDone>;
  select(id: string): void;
  toast(msg: string, error?: boolean): void;
}
interface View { plan: string; total: number; left: number; resets: string; sizes: AiSize[] }
interface Entry { ask: string; note: string; target: AiTarget; scope: string; done: AiDone | null; undone: boolean }
type Failure = Error & { status?: number; code?: string; account?: View };

const ACCOUNT = "aiAccount", CONSENT = "aiConsent", LOCAL = "aiServer";
const PAYSTACK_TEST_UI = import.meta.env.VITE_STYLELIFT_PAYSTACK_TEST === "1";
const store = () => (globalThis as unknown as { chrome?: typeof chrome }).chrome?.storage?.local;

/** Where the AI server is: the build's (an https address, or a local one), else a local test server set in Settings. */
export async function aiServer(): Promise<string> {
  if (AI_SERVER && (/^https:\/\//.test(AI_SERVER) || LOCAL_SERVER.test(AI_SERVER))) return AI_SERVER;
  const s = store();
  const local = s ? String(((await s.get(LOCAL)) as Record<string, unknown>)[LOCAL] || "").replace(/\/+$/, "") : "";
  return LOCAL_SERVER.test(local) ? local : "";
}

export function createAiPanel(host: AiHost) {
  let server = "";
  let token = "";
  let consent = false;
  let view: View | null = null;
  let loading = false;
  let billingTestAvailable = false;
  let billingBusy = false;
  let billingSubscription: { manageAvailable?: boolean; willCancel?: boolean; interval?: string; plan?: string } | null = null;
  let billingPlans: string[] = [];
  // sign-in (web/auth.mjs): what the server offers, who is signed in, and the form while it's open
  let auth: { email: boolean; google: string } = { email: false, google: "" };
  let signedIn = "";
  // (ref: a partner's referral code typed at sign-in, counted for that partner once the sign-in works: web/partners.mjs)
  let signin: { step: "email" | "code"; email: string; ref?: string; busy: boolean; note: string; bad?: boolean; sentAt?: number; then?: () => void } | null = null;
  let problem = "";
  let busy = "";
  let error: { text: string; plans?: boolean } | null = null;
  let draft = "";
  const log: Entry[] = [];
  let since = 0;
  let tick = 0;
  // the price of what's picked: worked out once per selection, and again while it's unknown (the artboards reload
  // after an undo, and the part can't be read until they're back)
  // (words: the part is too big to send whole, so only its words go)
  let priced: { price: AiSize | null; big: boolean; words: boolean } | null = null;
  const priceNow = (): { price: AiSize | null; big: boolean; words: boolean } => {
    if (priced && (priced.price || priced.big)) return priced;
    const plan = host.target() && view ? host.plan() : null;
    const price = plan && plan !== "big" && view ? priceOf(plan.part, view.sizes) : null;
    priced = { price, big: plan === "big" || (!!plan && !price), words: !!plan && plan !== "big" && plan.part.only === "words" };
    return priced;
  };

  const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const visible = () => host.el.querySelector(".ai") !== null;

  async function api(path: string, body?: unknown): Promise<Record<string, unknown>> {
    let r: Response;
    try {
      r = await fetch(server + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(135000), // longer than the server gives the biggest edit (web/ai.mjs budgetFor: 120 s)
      });
    } catch {
      throw Object.assign(new Error("Couldn't reach StyleLift's AI server. Check your connection, then try again."), { code: "offline" });
    }
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw Object.assign(new Error(String(data.error || `The AI server answered ${r.status}.`)), { status: r.status, code: data.code, account: data.account });
    return data;
  }

  /** The account (made the first time, once you've said yes), and its credits. */
  async function connect(): Promise<void> {
    if (loading) return;
    loading = true;
    problem = "";
    render();
    try {
      const s = store();
      const saved = s ? (((await s.get(ACCOUNT)) as Record<string, { server?: string; token?: string } | undefined>)[ACCOUNT] || {}) : {};
      token = saved.server === server ? saved.token || "" : "";
      for (let n = 0; n < 2; n++) {
        if (!token) {
          const made = await api("/api/ai/account", {});
          token = String(made.token);
          await s?.set({ [ACCOUNT]: { server, token } });
        }
        try {
          view = (await api("/api/ai/account")) as unknown as View;
          identifyAccount(token, view.plan);
          try {
            signedIn = String((await api("/api/account")).email || "");
            auth = (await api("/api/auth/config")) as typeof auth;
          } catch { /* an older server: no sign-in */ }
          try {
            const billing = await api("/api/billing/status");
            billingTestAvailable = PAYSTACK_TEST_UI && billing.enabled === true && billing.mode === "test";
            billingPlans = Array.isArray(billing.plans) ? (billing.plans as string[]) : [];
            billingSubscription = billingTestAvailable ? (await api("/api/billing/subscription") as typeof billingSubscription) : null;
          } catch { billingTestAvailable = false; }
          break;
        } catch (e) {
          if ((e as Failure).status !== 401) throw e;
          token = ""; // not known there (a new server): a new account
        }
      }
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
      render();
    }
  }

  window.addEventListener("focus", () => {
    if (PAYSTACK_TEST_UI && server && consent && token && !loading) void connect();
  });

  async function testCheckout(plan: "pro" | "team", interval: "monthly" | "annual"): Promise<void> {
    if (!billingTestAvailable || billingBusy) return;
    if (!signedIn) {
      // the plan belongs to the person: sign in first, then straight on to the checkout
      signin = { step: "email", email: "", busy: false, note: "Sign in first, so your plan follows you to every device.", then: () => void testCheckout(plan, interval) };
      return render();
    }
    billingBusy = true;
    error = null;
    render();
    try {
      const result = await api("/api/billing/checkout", { plan, interval });
      const url = new URL(String(result.url || ""));
      if (url.origin !== "https://checkout.paystack.com") throw new Error("Paystack returned an unexpected checkout address.");
      await chrome.tabs.create({ url: url.href, active: true });
      posthog.capture("checkout_started", { interval });
    } catch (e) {
      error = { text: e instanceof Error ? e.message : "Paystack test checkout couldn't start.", plans: true };
    } finally {
      billingBusy = false;
      render();
    }
  }

  async function manageTestSubscription(): Promise<void> {
    if (!billingTestAvailable || billingBusy) return;
    billingBusy = true;
    render();
    try {
      const result = await api("/api/billing/manage", {});
      const url = new URL(String(result.url || ""));
      if (url.origin !== "https://paystack.com") throw new Error("Paystack returned an unexpected management address.");
      await chrome.tabs.create({ url: url.href, active: true });
    } catch (e) {
      error = { text: e instanceof Error ? e.message : "Couldn't open subscription management." };
    } finally {
      billingBusy = false;
      render();
    }
  }

  // ── sign-in ──
  /** A sign-in worked: this browser keeps the new token (the same account on every device), then reloads. */
  async function signedInWith(result: Record<string, unknown>): Promise<void> {
    token = String(result.token || "");
    signedIn = String(result.email || "");
    await store()?.set({ [ACCOUNT]: { server, token } });
    const then = signin?.then, ref = signin?.ref || "";
    signin = null;
    host.toast(`Signed in as ${signedIn}`);
    await connect();
    if (ref) {
      try {
        const r = await api("/api/partners/claim", { code: ref, how: "code" });
        if (r.claimed) host.toast(`Referral code applied: ${String(r.partner || ref)}`);
        else if (r.reason === "unknown") host.toast("That referral code isn't one we know.", true);
      } catch { /* an older server, without partners: the sign-in still worked */ }
    }
    then?.();
  }
  async function sendCode(email: string): Promise<void> {
    if (!signin) return;
    signin = { ...signin, busy: true, note: "", bad: false, email };
    render();
    try {
      await api("/api/auth/start", { email });
      signin = { ...signin, step: "code", busy: false, sentAt: Date.now(), note: `We sent a 6-digit code to ${email}. It works for 10 minutes.` };
    } catch (e) {
      signin = { ...signin, busy: false, note: e instanceof Error ? e.message : String(e), bad: true };
    }
    render();
  }
  async function resendCode(): Promise<void> {
    if (!signin) return;
    const email = signin.email;
    try {
      await api("/api/auth/start", { email });
      signin = signin && { ...signin, sentAt: Date.now(), note: `We sent a new code to ${email}. It works for 10 minutes.`, bad: false };
    } catch (e) {
      signin = signin && { ...signin, note: e instanceof Error ? e.message : String(e), bad: true };
    }
    render();
  }
  async function verifyCode(code: string): Promise<void> {
    if (!signin) return;
    signin = { ...signin, busy: true, bad: false };
    render();
    try {
      await signedInWith(await api("/api/auth/verify", { email: signin.email, code }));
    } catch (e) {
      const f = e as Failure;
      signin = signin && { ...signin, busy: false, note: f.message, bad: true, ...(f.code === "expired" ? { step: "email" as const } : {}) };
      render();
    }
  }
  /** Google, in a window of its own (chrome.identity): its ID token goes to the server, which checks it. */
  async function googleSignIn(): Promise<void> {
    if (!signin || !auth.google) return;
    signin = { ...signin, busy: true, note: "", bad: false };
    render();
    try {
      const nonce = crypto.randomUUID();
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({ client_id: auth.google, response_type: "id_token", redirect_uri: chrome.identity.getRedirectURL(), scope: "openid email", nonce, prompt: "select_account" }).toString();
      const back = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true });
      const credential = new URLSearchParams(new URL(back || "").hash.slice(1)).get("id_token");
      if (!credential) throw new Error("Google didn't sign you in. Try again.");
      await signedInWith(await api("/api/auth/google", { credential, nonce }));
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      signin = signin && { ...signin, busy: false, note: /did not approve|canceled|cancelled|closed/i.test(text) ? "" : text, bad: !/did not approve|canceled|cancelled|closed/i.test(text) };
      render();
    }
  }
  async function signOut(): Promise<void> {
    try { await api("/api/auth/signout", {}); } catch { /* signed out here anyway */ }
    token = "";
    signedIn = "";
    view = null;
    await store()?.set({ [ACCOUNT]: {} });
    host.toast("Signed out. This browser starts a new free account.");
    await connect();
  }
  /** The month's credits: what's left, what's been used, how many the plan gives and when they start again. */
  function meter(v: View): HTMLElement {
    const used = Math.max(0, v.total - v.left);
    const box = h("div", "ai-meter" + (v.left <= Math.max(2, v.total * 0.1) ? " low" : ""));
    const row = (a: HTMLElement, b: string) => {
      const r = h("div", "ai-meter-row");
      r.append(a, h("span", "", b));
      return r;
    };
    const plan = PLAN_NAMES[v.plan] || v.plan.charAt(0).toUpperCase() + v.plan.slice(1);
    const bar = h("div", "ai-meter-bar");
    bar.setAttribute("role", "meter");
    bar.setAttribute("aria-label", "Credits left this month");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", String(v.total));
    bar.setAttribute("aria-valuenow", String(v.left));
    const fill = h("i");
    fill.style.width = `${v.total > 0 ? Math.min(100, (v.left / v.total) * 100) : 0}%`;
    bar.append(fill);
    box.append(
      row(h("b", "ai-credits", `${v.left} ${v.left === 1 ? "credit" : "credits"} left`), `${plan} plan · ${v.total} a month`),
      bar,
      row(h("span", "ai-used", `${used} used this month`), `More on ${fmtDate(v.resets)}`),
    );
    return box;
  }

  /** Who is signed in, or the way to sign in. */
  function accountBox(): HTMLElement | null {
    if (!view) return null;
    if (signedIn && !signin) {
      const row = h("div", "ai-acct");
      row.append(h("span", "", `Signed in as ${signedIn}`));
      const out = h("button", "ai-link", "Sign out");
      out.addEventListener("click", () => void signOut());
      row.append(out);
      return row;
    }
    if (!auth.email && !auth.google) return null;
    if (!signin) {
      const row = h("div", "ai-acct");
      row.append(h("span", "", "Sign in to keep your plan and credits on every device."));
      const b = h("button", "ai-link", "Sign in");
      b.addEventListener("click", () => { signin = { step: "email", email: "", busy: false, note: "" }; render(); });
      row.append(b);
      return row;
    }
    const box = h("form", "ai-signin");
    box.noValidate = true;
    const status = h("p", signin.bad ? "bad" : "", signin.note);
    if (signin.note) box.append(status);
    const field = h("input", "ai-field");
    let focusOn: HTMLInputElement = field;
    const links = h("div", "ai-signin-links");
    if (signin.step === "email") {
      field.type = "email";
      field.autocomplete = "email";
      field.placeholder = "you@example.com";
      field.value = signin.email;
      field.disabled = signin.busy;
      const ref = h("input", "ai-field");
      ref.placeholder = "Referral code (optional)";
      ref.autocomplete = "off";
      ref.maxLength = 32;
      ref.value = signin.ref || "";
      ref.disabled = signin.busy;
      ref.addEventListener("input", () => { if (signin) signin.ref = ref.value.trim().toLowerCase(); });
      if (auth.email) {
        const go = h("button", "tb-primary ai-wide", signin.busy ? "Sending…" : "Email me a code");
        go.type = "submit";
        go.disabled = signin.busy;
        box.append(field, ref, go);
        box.addEventListener("submit", (e) => { e.preventDefault(); void sendCode(field.value.trim()); });
      } else box.append(ref);
      if (auth.google) {
        const g = h("button", "ai-google ai-wide");
        g.type = "button";
        g.disabled = signin.busy;
        g.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9z"/></svg><span>Continue with Google</span>`;
        g.addEventListener("click", () => void googleSignIn());
        box.append(g);
      }
    } else {
      // six boxes over one real input (code-field.ts); a full code signs in by itself
      const code = codeField({ id: "ai-code", disabled: signin.busy, onComplete: (v) => void verifyCode(v) });
      const label = h("label", "ai-code-label", "6-digit code");
      label.htmlFor = "ai-code";
      const go = h("button", "tb-primary ai-wide", signin.busy ? "Checking…" : "Sign in");
      go.type = "submit";
      go.disabled = signin.busy;
      box.append(label, code.el, go);
      box.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = code.input.value;
        if (v.length === 6) return void verifyCode(v);
        Object.assign(status, { className: "bad", textContent: "Enter all 6 digits of the code from your email." });
        if (!status.isConnected) box.prepend(status);
        code.input.focus();
      });
      if (signin.sentAt && !signin.busy) box.append(resendLine(signin.sentAt, () => void resendCode()));
      const again = h("button", "ai-link", "Use another email");
      again.type = "button";
      again.addEventListener("click", () => { if (signin) { signin = { ...signin, step: "email", note: "", bad: false }; render(); } });
      links.append(again);
      focusOn = code.input;
    }
    const cancel = h("button", "ai-link", "Not now");
    cancel.type = "button";
    cancel.addEventListener("click", () => { signin = null; render(); });
    links.append(cancel);
    box.append(links);
    requestAnimationFrame(() => { if (!focusOn.disabled) focusOn.focus(); });
    return box;
  }

  async function show(): Promise<void> {
    if (!visible()) {
      server = await aiServer();
      const s = store();
      consent = s ? !!((await s.get(CONSENT)) as Record<string, unknown>)[CONSENT] : false;
      render();
      if (server && consent && !view && !loading) void connect();
      return;
    }
    renderTarget();
  }

  // ── asking ──
  async function ask(text: string): Promise<void> {
    const words = text.trim();
    if (!words || busy || !view) return;
    const plan = host.plan();
    const target = host.target();
    if (!plan || !target) return;
    if (plan === "big") {
      error = { text: "That's too much of the page for one edit. Pick a smaller part." };
      return render();
    }
    const price = priceOf(plan.part, view.sizes);
    if (!price) {
      error = { text: "That's too much of the page for one edit. Pick a smaller part." };
      return render();
    }
    const where = host.where();
    const scope = host.scope();
    error = null;
    busy = target.name;
    since = Date.now();
    render();
    tick = window.setInterval(() => {
      const el = host.el.querySelector(".ai-work small");
      if (el) el.textContent = `${Math.round((Date.now() - since) / 1000)} s`;
    }, 1000);
    const request = crypto.randomUUID();
    const body = { request, instruction: words, screen: host.screen(), part: plan.part };
    try {
      let reply: Record<string, unknown>;
      try {
        reply = await api("/api/ai/edit", body);
      } catch (e) {
        // the connection dropped: asked again with the same request, an answer that was already made is just sent back
        if ((e as Failure).code !== "offline") throw e;
        await new Promise((r) => setTimeout(r, 1500));
        reply = await api("/api/ai/edit", body);
      }
      if (reply.account) view = reply.account as View;
      const r = { note: String(reply.note || ""), changes: (reply.changes as AiReply["changes"]) || [] };
      if (host.where() !== where) {
        error = { text: "The AI finished after you moved to another page, so nothing was changed. Go back and ask again." };
        return;
      }
      const done = r.changes.length ? await host.apply(plan, r) : null;
      posthog.capture("ai_edit_completed", { credits: price.credits, changed: !!done, layers_changed: done?.layers ?? 0, texts_changed: done?.texts ?? 0 });
      log.unshift({ ask: words, note: r.note || (done ? "Done." : "Nothing changed."), target, scope, done, undone: false });
      draft = "";
      const ta = host.el.querySelector<HTMLTextAreaElement>(".ai-box textarea");
      if (ta) ta.value = "";
    } catch (e) {
      const f = e as Failure;
      if (f.account) view = f.account;
      posthog.capture("ai_edit_failed", { reason: f.code || (f.status ? String(f.status) : "error"), out_of_credits: f.code === "credits" });
      if (f.status === 401) { token = ""; view = null; void connect(); }
      error = { text: f.message, plans: f.code === "credits" };
    } finally {
      clearInterval(tick);
      busy = "";
      render();
    }
  }

  // ── drawing ──
  const PLAN_NAMES: Record<string, string> = { free: "Free", pro: "Pro", team: "Team" };
  const fmtDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  function render(): void {
    if (!host.active()) return;
    const root = h("div", "ai");
    const top = h("div", "ai-top");
    const title = h("span", "ai-title");
    title.innerHTML = `${icon("sparkles", 15)}<b>AI edits</b>`;
    top.append(title);
    root.append(top);
    if (view) root.append(meter(view));
    const acct = accountBox();
    if (acct) root.append(acct);
    if (billingTestAvailable && view?.plan === "free" && !signin) {
      const test = h("div", "ai-note");
      test.append(h("span", "", "Paystack sandbox only. These checkouts do not take real payments."));
      const PRICES: Record<string, string> = { "pro-monthly": "Pro monthly · ₦10,000 test", "pro-annual": "Pro yearly · ₦100,000 test", "team-monthly": "Team monthly · ₦20,000 test", "team-annual": "Team yearly · ₦200,000 test" } // web/prices.mjs;
      for (const offer of billingPlans.filter((p) => p in PRICES)) {
        const [plan, interval] = offer.split("-") as ["pro" | "team", "monthly" | "annual"];
        const b = h("button", "ai-link", billingBusy ? "Opening test checkout…" : PRICES[offer]);
        b.disabled = billingBusy;
        b.addEventListener("click", () => void testCheckout(plan, interval));
        test.append(b);
      }
      root.append(test);
    }
    if (billingTestAvailable && view && view.plan !== "free" && billingSubscription?.manageAvailable) {
      const manage = h("button", "ai-link", billingBusy ? "Opening Paystack…" : billingSubscription.willCancel ? "Manage test subscription · ending" : "Manage test subscription");
      manage.disabled = billingBusy;
      manage.addEventListener("click", () => void manageTestSubscription());
      root.append(manage);
    }

    if (!server) {
      root.append(note("AI edits aren't available in this version yet."));
      return host.el.replaceChildren(root);
    }
    if (!consent) {
      const card = h("div", "ai-intro");
      card.innerHTML = `<span class="ai-intro-ico">${icon("wand", 22)}</span><strong>Change a part of the page by saying how</strong>
<p>Pick a section or a piece of text, then ask, like “make this section darker” or “rewrite this for dentists”. Every change can be undone.</p>
<p class="ai-small">When you ask, the words and styles of the part you picked go to StyleLift's server, which passes them to DeepSeek's AI to work out the changes. DeepSeek is based in China and keeps data there. Nothing is sent until you press Ask, and our server doesn't keep what you send.</p>`;
      const go = h("button", "tb-primary ai-wide", "Turn on AI edits");
      go.addEventListener("click", async () => {
        consent = true;
        await store()?.set({ [CONSENT]: true });
        posthog.capture("ai_edits_enabled");
        void connect();
      });
      card.append(go);
      root.append(card);
      return host.el.replaceChildren(root);
    }
    if (loading && !view) {
      root.append(h("div", "ai-wait", "Getting your credits…"));
      return host.el.replaceChildren(root);
    }
    if (problem && !view) {
      const box = note(problem);
      const again = h("button", "mini", "Try again");
      again.addEventListener("click", () => void connect());
      box.append(again);
      root.append(box);
      return host.el.replaceChildren(root);
    }

    root.append(h("div", "ai-target"), h("p", "ai-hint"));
    const box = h("div", "ai-box");
    const ta = h("textarea");
    ta.rows = 3;
    ta.maxLength = MAX_ASK;
    ta.placeholder = "Say what to change";
    ta.value = draft;
    ta.disabled = !!busy;
    ta.setAttribute("aria-label", "What to change");
    ta.addEventListener("input", () => {
      draft = ta.value;
      syncGo();
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void ask(ta.value);
      }
    });
    const row = h("div", "ai-row");
    row.append(h("span", "ai-hint", "Enter to ask"));
    const go = h("button", "tb-primary ai-go");
    go.addEventListener("click", () => void ask(ta.value));
    row.append(go);
    box.append(ta, row);
    root.append(box, h("div", "ai-ideas"));
    if (busy) {
      const w = h("div", "ai-work");
      w.innerHTML = `<i></i><span>Working on <b></b></span><small>0 s</small>`;
      w.querySelector("b")!.textContent = busy;
      root.append(w);
    }
    if (error) {
      const e = note(error.text, true);
      if (error.plans) {
        if (!billingTestAvailable) {
          const a = h("a", "ai-link", "See the plans");
          a.href = `${server}/pricing`;
          a.target = "_blank";
          a.rel = "noreferrer";
          e.append(a);
        }
      }
      root.append(e);
    }
    const list = h("div", "ai-log");
    for (const entry of log) list.append(card(entry));
    root.append(list);
    const foot = h("p", "ai-foot");
    foot.textContent = "Changes are made by AI, so check them before you publish.";
    root.append(foot);
    host.el.replaceChildren(root);
    renderTarget();
  }
  const note = (text: string, bad = false) => {
    const n = h("div", "ai-note" + (bad ? " bad" : ""));
    n.append(h("span", "", text));
    return n;
  };
  /** What's picked, the price, and ideas for it: redrawn on every selection, keeping what you've typed. */
  function renderTarget(): void {
    const slot = host.el.querySelector(".ai-target");
    if (!slot) return;
    const t = host.target();
    if (!t) {
      slot.className = "ai-target empty";
      slot.innerHTML = `${icon("cursor", 14)}<span>Pick a section or some text on the page, or in Layers.</span>`;
    } else {
      slot.className = "ai-target";
      slot.innerHTML = `<span class="ai-chip">${icon(t.icon, 13)}<b></b></span><small></small>`;
      slot.querySelector("b")!.textContent = t.name;
      slot.querySelector("small")!.textContent = host.scope() === "Desktop" ? "on every size" : `on ${host.scope()}`;
    }
    priced = null;
    const ideas = host.el.querySelector(".ai-ideas")!;
    ideas.replaceChildren();
    const list = !t ? [] : t.words ? ["Make it shorter", "Make it friendlier", "Fix the spelling"] : priceNow().words ? ["Rewrite it for dentists", "Make it friendlier", "Fix the spelling"] : ["Make this section darker", "Rewrite it for dentists", "More space between things"];
    for (const idea of list) {
      const b = h("button", "ai-idea", idea);
      b.disabled = !!busy;
      b.addEventListener("click", () => {
        const ta = host.el.querySelector<HTMLTextAreaElement>(".ai-box textarea");
        if (!ta) return;
        ta.value = draft = idea;
        ta.focus();
        syncGo();
      });
      ideas.append(b);
    }
    syncGo();
  }
  function syncGo(): void {
    const go = host.el.querySelector<HTMLButtonElement>(".ai-go");
    if (!go) return;
    const t = host.target();
    const { price, big, words } = priceNow();
    const left = view?.left ?? 0;
    const hint = host.el.querySelector(".ai-hint");
    if (hint) hint.textContent = t && words ? "This part is big, so the AI gets only its words. It can reword it all, but not change how it looks. To restyle it, pick a smaller part." : "";
    go.disabled = !!busy || !t || !price || !draft.trim() || left < (price?.credits ?? 1);
    go.innerHTML = busy ? "Asking…" : left <= 0 ? "No credits left" : big ? "Too big for one edit" : `Ask<em>${price?.credits ?? 1} ${price?.credits === 1 || !price ? "credit" : "credits"}</em>`;
  }
  function card(e: Entry): HTMLElement {
    const c = h("article", "ai-entry" + (e.undone ? " undone" : "") + (e.done ? "" : " none"));
    const head = h("header");
    const badge = h("span", "ai-badge");
    badge.innerHTML = `${icon("sparkles", 11)}AI`;
    const who = h("button", "ai-who");
    who.innerHTML = `${icon(e.target.icon, 12)}<span></span>`;
    who.querySelector("span")!.textContent = e.target.name;
    who.dataset.tip = "Select it";
    who.addEventListener("click", () => host.select(e.target.id));
    head.append(badge, who, h("small", "", e.scope));
    c.append(head, h("q", "", e.ask), h("p", "", e.note));
    if (e.done) {
      const d = e.done;
      const bits = [d.layers ? `restyled ${d.layers} ${d.layers === 1 ? "layer" : "layers"}` : "", d.texts ? `new words in ${d.texts}` : "", d.fixed ? `${d.fixed} made easier to read` : "", d.missing ? `${d.missing} skipped (no longer there)` : ""].filter(Boolean).join(", ");
      if (bits) c.append(h("div", "ai-meta", bits[0].toUpperCase() + bits.slice(1) + "."));
      const acts = h("div", "ai-acts");
      const b = h("button", "mini", e.undone ? "Redo" : "Undo");
      b.prepend(document.createRange().createContextualFragment(icon(e.undone ? "redo" : "undo", 12)));
      b.addEventListener("click", () => {
        const msg = e.undone ? d.redo() : d.undo();
        e.undone = !e.undone;
        if (msg) host.toast(msg);
        render();
      });
      acts.append(b);
      c.append(acts);
    }
    return c;
  }

  return {
    show,
    /** Selection changed (or the breakpoint): what's picked and the price, without losing what you've typed. */
    refresh: () => visible() && renderTarget(),
    focus: () => host.el.querySelector<HTMLTextAreaElement>(".ai-box textarea")?.focus(),
    /** For the tests: ask straight away. */
    ask,
    available: async () => !!(await aiServer()),
  };
}
