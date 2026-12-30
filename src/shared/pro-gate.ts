// What Pro and Team add (web/site/partials/plans.html, the pricing page's table), checked before it runs. Free keeps
// single pages as HTML, Studio for single pages, the design system and the component inspector. The panel and Studio
// both ask here: allowed on a paid plan; on Free a dialog shows the plans, or signs in to an account that has one, and
// the export then carries on. A build without StyleLift's server (local builds, tests) has no plans, so nothing is locked.
import { aiServer, emailCode, planCheck, signInWithCode, type PlanCheck } from "../studio/account";
import { codeField, resendLine } from "../studio/code-field";
import { icon } from "./icons";
import { posthog } from "./posthog";

export type ProFeature = "code" | "wordpress" | "figma" | "figma-open" | "site" | "publish";
const TITLES: Record<ProFeature, string> = {
  code: "React and Next.js exports come with Pro and Team",
  wordpress: "Elementor and WordPress come with Pro and Team",
  figma: "Figma layers come with Pro and Team",
  "figma-open": "Opening Figma designs comes with Pro and Team",
  site: "Whole sites come with Pro and Team",
  publish: "One click publishing comes with Pro and Team",
};

const mark = (p: PlanCheck) => {
  if (p.state !== "unknown") document.documentElement.classList.toggle("pro-locked", p.state === "free");
  return p;
};
/** Shows (or takes away) the small Pro labels, now and whenever the account changes. */
export function watchPlan(): void {
  const look = async () => void mark(await planCheck(await aiServer()));
  void look();
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.aiAccount || changes.aiServer)) void look();
  });
}

/**
 * May this run? True on a paid plan. On Free: `say` gets a line for the status, the dialog opens, and the answer is
 * true once the account turns out to have a paid plan, or false when the dialog is closed.
 */
export async function allowPro(feature: ProFeature, say: (msg: string, error: boolean) => void): Promise<boolean> {
  const server = await aiServer();
  const p = mark(await planCheck(server));
  if (p.state === "paid" || p.state === "open") return true;
  if (p.state === "unknown") {
    say(p.error || "StyleLift couldn't check your plan. Try again.", true);
    return false;
  }
  say(`${TITLES[feature]}.`, false);
  posthog.capture("pro_gate_shown", { feature });
  return openGate(server, feature, p);
}

let closeOpen: (() => void) | null = null;
function openGate(server: string, feature: ProFeature, first: PlanCheck): Promise<boolean> {
  closeOpen?.();
  const dlg = document.createElement("dialog");
  dlg.className = "pro-gate";
  dlg.setAttribute("aria-labelledby", "pg-title");
  let plan = first;
  let step: "plans" | "email" | "code" = "plans";
  let email = "", note = "", bad = false, busy = false, sentAt = 0, allowed = false;

  // answered straight away: Chrome holds a dialog's close event back while its page isn't on screen
  let answer: (ok: boolean) => void = () => {};
  const finish = () => {
    if (closeOpen === finish) closeOpen = null;
    if (dlg.open) dlg.close();
    dlg.remove();
    answer(allowed);
  };
  const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const button = (text: string, cls: string, fn?: () => void) => {
    const b = h("button", cls, text);
    b.type = fn ? "button" : "submit";
    b.disabled = busy;
    if (fn) b.addEventListener("click", fn);
    return b;
  };
  const go = (to: typeof step, text = "") => { step = to; note = text; bad = false; draw(); };
  /** Runs one request with the buttons off; a failure is shown where the note goes. */
  const work = async (fn: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    note = "";
    bad = false;
    draw();
    try { await fn(); } catch (e) {
      note = e instanceof Error ? e.message : String(e);
      bad = true;
      if ((e as { code?: string }).code === "expired") step = "email";
    }
    busy = false;
    if (allowed) finish();
    else if (dlg.isConnected) draw();
  };
  const check = async () => {
    const p = mark(await planCheck(server, true));
    if (p.state === "unknown") throw new Error(p.error);
    plan = p;
    allowed = p.state === "paid";
    if (!allowed) note = p.email ? `${p.email} is on the Free plan.` : "This account is still on the Free plan.";
  };
  const verify = (code: string) => work(async () => {
    await signInWithCode(server, email, code);
    step = "plans";
    await check();
  });

  function draw(): void {
    const box = h("div", "pg-in");
    const ico = h("span", "pg-ico");
    ico.innerHTML = icon("sparkles", 22);
    const title = h("h2", "", step === "plans" ? TITLES[feature] : "Sign in to your account");
    title.id = "pg-title";
    box.append(ico, title);
    const status = h("p", bad ? "pg-bad" : "", note);
    status.setAttribute("role", "status");
    let focus: HTMLElement | null = null;
    if (step === "plans") {
      box.append(h("p", "", "Your Free plan exports single pages as HTML, animations included, and edits them in Studio."));
      if (note) box.append(status);
      const plans = h("a", "pg-btn main", "See the plans");
      plans.href = `${server}/pricing`;
      plans.target = "_blank";
      plans.rel = "noreferrer";
      box.append(plans);
      focus = plans;
      if (plan.id) box.append(button(busy ? "Checking…" : "I've upgraded: check again", "pg-btn", () => void work(check)));
      if (!plan.email) box.append(button("Already have Pro? Sign in", plan.id ? "pg-link" : "pg-btn", () => go("email")));
      else box.append(button("Use another account", "pg-link", () => go("email")));
      if (plan.id && !plan.email) {
        const code = h("p", "pg-code", `Your account code: ${plan.id}`);
        code.title = "If you've paid and it doesn't show, send us this code";
        box.append(code);
      }
    } else {
      const form = h("form");
      form.noValidate = true;
      if (step === "email") {
        box.append(h("p", "", "Use the email your plan is on. We'll send you a code."));
        const label = h("label", "", "Email");
        label.htmlFor = "pg-email";
        const field = h("input", "pg-field");
        Object.assign(field, { id: "pg-email", type: "email", autocomplete: "email", placeholder: "you@example.com", value: email, disabled: busy });
        form.append(label, field, ...(note ? [status] : []), button(busy ? "Sending…" : "Email me a code", "pg-btn main"));
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          email = field.value.trim();
          void work(async () => {
            await emailCode(server, email);
            step = "code";
            sentAt = Date.now();
          });
        });
        focus = field;
      } else {
        box.append(h("p", "", `We sent a 6-digit code to ${email}. It works for 10 minutes.`));
        const label = h("label", "", "6-digit code");
        label.htmlFor = "pg-code";
        const code = codeField({ id: "pg-code", disabled: busy, onComplete: (v) => void verify(v) });
        form.append(label, code.el, ...(note ? [status] : []), button(busy ? "Checking…" : "Sign in", "pg-btn main"));
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          if (code.input.value.length === 6) return void verify(code.input.value);
          note = "Enter all 6 digits of the code from your email.";
          bad = true;
          draw();
        });
        if (!busy) form.append(resendLine(sentAt, () => void work(async () => {
          await emailCode(server, email);
          sentAt = Date.now();
          note = "A new code is on its way.";
        })));
        focus = code.input;
      }
      box.append(form, button(step === "code" ? "Use another email" : "Back", "pg-link", () => go(step === "code" ? "email" : "plans")));
    }
    const close = h("button", "pg-link", "Not now");
    close.type = "button";
    close.addEventListener("click", finish);
    box.append(close);
    dlg.replaceChildren(box);
    if (!busy) focus?.focus();
  }

  draw();
  document.body.append(dlg);
  dlg.showModal();
  dlg.addEventListener("close", finish, { once: true }); // (Esc)
  closeOpen = finish;
  return new Promise((done) => { answer = done; });
}
