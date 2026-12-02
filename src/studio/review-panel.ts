// Review links: the Review tab. Share the open page at a link; clients click anything on it and leave a comment
// (web/review.mjs, the review page on StyleLift's site); the comments come back here, each one pinned to its layer.
// The link's key stays in this project: only you can update the page, mark comments done or stop sharing.
import { icon, type IconName } from "../shared/icons";
import { aiServer } from "./ai-panel";
import { accountView, paidPlan, type AccountView } from "./account";

export interface ReviewRef { server: string; id: string; key: string; link: string; version: number; at: number; expires: number }
export interface ReviewComment { id: string; n: number; at: number; version: number; page: number; name: string; text: string; layer: string; label: string; width: number; done: boolean }
export interface ReviewHost {
  el: HTMLElement;
  active(): boolean;
  /** the open page's link, if it's shared */
  current(): ReviewRef | undefined;
  /** keep (or forget) the open page's link in the project */
  keep(ref: ReviewRef | undefined): Promise<void>;
  /** the open page, as it's shared: one file with its pictures and fonts in it, layer ids kept */
  page(say: (msg: string) => void): Promise<{ title: string; url: string; name: string; html: string }>;
  /** the layer a comment is about: selected and shown (false: it isn't on the page any more) */
  show(layer: string): boolean;
  toast(msg: string, error?: boolean): void;
  /** the number of open comments, for the tab */
  count(n: number): void;
}
type Failure = Error & { status?: number; code?: string };

export function createReviewPanel(host: ReviewHost) {
  let server = "";
  let busy = "";
  let problem = "";
  let comments: ReviewComment[] = [];
  let version = 0;
  let loaded = "";
  let showDone = false;
  let timer = 0;
  let account: { token: string; view: AccountView } | null = null; // review links come with Pro and Team
  let checking = false;
  const saving = new Map<string, boolean>(); // done or not, still on its way to the server (a check that crosses it doesn't undo it)
  const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const mine = () => {
    const r = host.current();
    return r && r.server === server ? r : undefined;
  };

  async function api(path: string, method = "GET", body?: unknown, key = ""): Promise<Record<string, unknown>> {
    let r: Response;
    try {
      r = await fetch(server + path, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
      });
    } catch {
      throw Object.assign(new Error("Couldn't reach StyleLift's server. Check your connection, then try again."), { code: "offline" });
    }
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) throw Object.assign(new Error(String(data.error || `The server answered ${r.status}.`)), { status: r.status, code: data.code });
    return data;
  }

  /** The comments on the open page's link (and whether it's still there). */
  async function refresh(): Promise<void> {
    const ref = mine();
    if (!ref) { comments = []; host.count(0); return; }
    try {
      const d = await api(`/api/review/${ref.id}`, "GET", undefined, ref.key);
      comments = ((d.comments as ReviewComment[]) || []).map((c) => (saving.has(c.id) ? { ...c, done: saving.get(c.id)! } : c));
      version = Number(d.version) || ref.version;
      loaded = ref.id;
      problem = "";
    } catch (e) {
      const f = e as Failure;
      if (f.status === 404) {
        await host.keep(undefined);
        comments = [];
        problem = "That review link has expired or was removed. Share the page again for a new one.";
      } else problem = f.message;
    }
    host.count(comments.filter((c) => !c.done).length);
    render();
  }

  async function share(update: boolean): Promise<void> {
    if (busy) return;
    const ref = mine();
    busy = "Packing the page with its pictures and fonts…";
    problem = "";
    render();
    try {
      const p = await host.page((msg) => { busy = msg; render(); });
      busy = update ? "Sending your latest changes…" : "Creating the link…";
      render();
      const body = { title: p.title, url: p.url, pages: [{ name: p.name, html: p.html }] };
      if (update && ref) {
        const d = await api(`/api/review/${ref.id}`, "PUT", body, ref.key);
        await host.keep({ ...ref, version: Number(d.version), at: Date.now(), expires: Number(d.expires) });
        host.toast("Your latest changes are on the review link.");
      } else {
        account ||= await accountView(server);
        const d = await api("/api/review", "POST", body, account.token);
        await host.keep({ server, id: String(d.id), key: String(d.key), link: String(d.link), version: 1, at: Date.now(), expires: Number(d.expires) });
        host.toast("Review link ready. Copy it and send it to your client.");
      }
    } catch (e) {
      const f = e as Failure;
      if (update && (f.status === 404 || f.status === 403)) await host.keep(undefined);
      if (f.code === "plan") void checkPlan(); // (the card that offers the plans says it better)
      else problem = f.message;
    } finally {
      busy = "";
    }
    await refresh();
  }

  /** The account's plan (once per opening, and again when asked). */
  async function checkPlan(): Promise<void> {
    if (checking || !server) return;
    checking = true;
    try {
      account = await accountView(server);
      if (account.view.plan === "free") problem = "";
    } catch (e) {
      problem = (e as Error).message;
    } finally {
      checking = false;
    }
    render();
  }

  async function stop(): Promise<void> {
    const ref = mine();
    if (!ref || busy) return;
    if (!confirm("Stop sharing this page? The link stops working, and the page and its comments are deleted from StyleLift's server.")) return;
    busy = "Stopping…";
    render();
    try {
      await api(`/api/review/${ref.id}`, "DELETE", undefined, ref.key);
    } catch (e) {
      if ((e as Failure).status !== 404) { problem = (e as Error).message; busy = ""; return render(); }
    }
    await host.keep(undefined);
    busy = "";
    comments = [];
    host.count(0);
    host.toast("Stopped sharing. The link no longer works.");
    render();
  }

  async function markDone(c: ReviewComment): Promise<void> {
    const ref = mine();
    if (!ref) return;
    const was = c.done;
    const set = (done: boolean) => comments.forEach((x) => { if (x.id === c.id) x.done = done; });
    saving.set(c.id, !was);
    set(!was);
    host.count(comments.filter((x) => !x.done).length);
    render();
    try {
      await api(`/api/review/${ref.id}/comments/${c.id}`, "PATCH", { done: !was }, ref.key);
    } catch (e) {
      set(was);
      host.toast((e as Error).message, true);
    } finally {
      saving.delete(c.id);
    }
    host.count(comments.filter((x) => !x.done).length);
    render();
  }

  // ── drawing ──
  const ago = (t: number) => {
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    const [n, u] = s < 60 ? [s, "second"] : s < 3600 ? [Math.round(s / 60), "minute"] : s < 86400 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"];
    return `${n} ${u}${n === 1 ? "" : "s"} ago`;
  };
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const btn = (label: string, ic: IconName | null, cls: string, fn: () => void) => {
    const b = h("button", cls);
    b.innerHTML = `${ic ? icon(ic, 13) : ""}<span></span>`;
    b.querySelector("span")!.textContent = label;
    b.disabled = !!busy;
    b.addEventListener("click", fn);
    return b;
  };
  function render(): void {
    if (!host.active()) return;
    const root = h("div", "rv");
    const top = h("div", "ai-top");
    const title = h("span", "ai-title");
    title.innerHTML = `${icon("message", 15)}<b>Review</b>`;
    top.append(title);
    root.append(top);
    if (!server) {
      root.append(h("div", "ai-note", "Review links aren't available in this version yet."));
      return host.el.replaceChildren(root);
    }
    const ref = mine();
    if (!ref && account && !paidPlan(account.view.plan)) {
      const card = h("div", "ai-intro rv-intro rv-upgrade");
      card.innerHTML = `<span class="ai-intro-ico">${icon("message", 22)}</span><strong>Review links come with Pro and Team</strong>
<p>Send your client a link. They click anything on the page and say what they think, and their comments show up here, each one on the layer it's about.</p>`;
      const plans = h("a", "tb-primary ai-wide rv-plans", "See the plans");
      plans.href = `${server}/pricing`;
      plans.target = "_blank";
      plans.rel = "noreferrer";
      card.append(plans, btn(checking ? "Checking…" : "I've upgraded: check again", null, "mini ai-wide rv-check", () => void checkPlan()));
      const code = h("p", "ai-small", `Your account code: ${account.view.id || ""}`);
      code.title = "If you've paid and it doesn't show, send us this code";
      card.append(code);
      root.append(card);
    } else if (!ref) {
      const card = h("div", "ai-intro rv-intro");
      card.innerHTML = `<span class="ai-intro-ico">${icon("message", 22)}</span><strong>Share this page for review</strong>
<p>Send your client a link. They click anything on the page and say what they think, and their comments show up here, each one on the layer it's about.</p>
<p class="ai-small">The page as you've edited it is kept on StyleLift's server until 30 days after your last update. Anyone with the link can see it and comment.</p>`;
      card.append(btn("Create review link", "link", "tb-primary ai-wide", () => void share(false)));
      root.append(card);
    } else {
      const box = h("div", "rv-link");
      const url = h("div", "rv-url", ref.link);
      url.tabIndex = 0;
      url.setAttribute("aria-label", "Review link");
      const row = h("div", "rv-link-row");
      row.append(btn("Copy link", "copy", "mini", async () => {
        try { await navigator.clipboard.writeText(ref.link); host.toast("Link copied."); } catch { getSelection()?.selectAllChildren(url); host.toast("Press ⌘C to copy the link."); }
      }), btn("Open", "external", "mini", () => window.open(ref.link, "_blank", "noopener")));
      box.append(url, row, h("small", "", `Version ${version || ref.version} · shared ${ago(ref.at)} · until ${day(ref.expires)}`));
      const acts = h("div", "btn-row");
      acts.append(btn("Send my latest changes", "upload", "mini", () => void share(true)), btn("Stop sharing", "close", "mini danger", () => void stop()));
      box.append(acts);
      root.append(box);
    }
    if (busy) {
      const w = h("div", "ai-work");
      w.innerHTML = `<i></i><span></span>`;
      w.querySelector("span")!.textContent = busy;
      root.append(w);
    }
    if (problem) root.append(h("div", "ai-note bad", problem));
    if (ref) {
      const head = h("div", "rv-head");
      const open = comments.filter((c) => !c.done).length;
      head.append(h("b", "", "Comments"), h("span", "rv-count", String(open)));
      const t = h("label", "rv-toggle");
      const cb = h("input");
      cb.type = "checkbox";
      cb.checked = showDone;
      cb.addEventListener("change", () => { showDone = cb.checked; render(); });
      t.append(cb, document.createTextNode(" Show done"));
      head.append(t, btn("", "rotate", "mini rv-refresh", () => void refresh()));
      head.lastElementChild!.setAttribute("aria-label", "Check for new comments");
      head.lastElementChild!.setAttribute("data-tip", "Check for new comments");
      root.append(head);
      const list = h("ol", "rv-list");
      const shown = comments.filter((c) => showDone || !c.done).slice().reverse();
      for (const c of shown) {
        const li = h("li", "rv-item" + (c.done ? " done" : ""));
        const top2 = h("div", "rv-item-head");
        top2.append(h("span", "rv-n", String(c.n)), h("b", "", c.name), h("time", "", ago(c.at)));
        const tick = h("button", "rv-done" + (c.done ? " on" : ""));
        tick.innerHTML = icon("check", 12);
        tick.setAttribute("aria-label", c.done ? "Mark as not done" : "Mark as done");
        tick.dataset.tip = c.done ? "Done (click to reopen)" : "Mark as done";
        tick.addEventListener("click", (e) => { e.stopPropagation(); void markDone(c); });
        top2.append(tick);
        li.append(top2, h("p", "", c.text));
        const where = [c.label ? `On “${c.label}”` : "", c.width < 600 ? "on a phone" : c.width < 1100 ? "on a tablet" : "", c.version < (version || ref.version) ? `version ${c.version}` : ""].filter(Boolean).join(" · ");
        if (where) li.append(h("small", "", where));
        li.addEventListener("click", () => { if (c.layer && !host.show(c.layer)) host.toast("That part isn't on the page any more.", true); });
        list.append(li);
      }
      if (!shown.length) list.append(h("li", "rv-empty", comments.length ? "Everything's done." : "No comments yet. Send the link to your client, and their comments will show up here."));
      root.append(list);
    }
    host.el.replaceChildren(root);
  }

  return {
    async show(): Promise<void> {
      server = await aiServer();
      if (mine()?.id !== loaded) { comments = []; version = 0; }
      render();
      if (mine()) void refresh();
      else if (server && !account) void checkPlan();
      clearInterval(timer);
      timer = window.setInterval(() => { if (host.active() && !document.hidden && mine() && !busy) void refresh(); else if (!host.active()) clearInterval(timer); }, 30000);
    },
    /** The open page changed (or the project): its own link and comments. */
    async reload(): Promise<void> {
      server = await aiServer();
      comments = [];
      version = 0;
      loaded = "";
      if (mine()) await refresh();
      else { host.count(0); render(); }
    },
    available: async () => !!(await aiServer()),
  };
}
