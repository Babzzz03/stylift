// Studio: the sign-in code field (the AI tab's sign-in), the same as the website's (web/site/assets/code-field.js).
// One real input does the work, so paste, autofill from the email app and screen readers behave as with any field;
// six boxes on top of it show the digits and where the next one goes.

export interface CodeField {
  el: HTMLElement;
  input: HTMLInputElement;
}

export function codeField(opts: { id?: string; length?: number; disabled?: boolean; onComplete?: (code: string) => void } = {}): CodeField {
  const length = opts.length || 6;
  const wrap = document.createElement("div");
  wrap.className = "ai-code";
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.autocomplete = "one-time-code";
  input.name = "code";
  input.spellcheck = false;
  input.disabled = !!opts.disabled;
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("pattern", `\\d{${length}}`);
  if (opts.id) input.id = opts.id;
  const boxes = document.createElement("div");
  boxes.className = "ai-code-boxes";
  boxes.setAttribute("aria-hidden", "true");
  const cells: HTMLElement[] = [];
  for (let i = 0; i < length; i++) {
    const c = document.createElement("span");
    c.className = "ai-code-box";
    boxes.append(c);
    cells.push(c);
  }
  wrap.append(boxes, input);

  let sent = "";
  const draw = () => {
    const v = input.value;
    const on = document.activeElement === input;
    cells.forEach((c, i) => {
      c.textContent = v[i] || "";
      c.classList.toggle("filled", i < v.length);
      c.classList.toggle("here", on && i === Math.min(v.length, length - 1));
    });
  };
  // the caret always sits after the last digit: the boxes have no other place to show it
  const toEnd = () => {
    const n = input.value.length;
    try { input.setSelectionRange(n, n); } catch { /* not focused */ }
  };
  input.addEventListener("input", () => {
    const v = input.value.replace(/\D/g, "").slice(0, length);
    if (v !== input.value) input.value = v;
    toEnd();
    draw();
    if (v.length < length) sent = "";
    else if (v !== sent) {
      sent = v;
      opts.onComplete?.(v);
    }
  });
  // "Your code is 123 456" pastes as 123456
  input.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text") || "";
    const run = text.match(new RegExp(`\\d{${length}}`));
    const digits = run ? run[0] : text.replace(/\D/g, "");
    e.preventDefault();
    if (!digits) return;
    input.value = digits.slice(0, length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const type of ["focus", "click", "keyup", "select"]) input.addEventListener(type, () => { toEnd(); draw(); });
  input.addEventListener("blur", draw);
  draw();
  return { el: wrap, input };
}

/** "Didn't get it? Send a new code", which waits `wait` seconds after `sentAt` (when the last code went out). */
export function resendLine(sentAt: number, send: () => void, wait = 30): HTMLElement {
  const p = document.createElement("p");
  p.className = "ai-resend";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ai-link";
  p.append("Didn't get it? ", btn);
  const left = () => Math.max(0, Math.ceil(wait - (Date.now() - sentAt) / 1000));
  const show = () => {
    const s = left();
    btn.disabled = s > 0;
    btn.textContent = s > 0 ? `Send a new code in ${s}s` : "Send a new code";
  };
  show();
  // (the panel redraws often: a line no longer shown stops counting)
  const timer = setInterval(() => {
    if (p.isConnected) show();
    if (!p.isConnected || left() === 0) clearInterval(timer);
  }, 1000);
  btn.addEventListener("click", () => {
    if (left() > 0) return;
    btn.disabled = true;
    btn.textContent = "Sending…";
    send();
  });
  return p;
}
