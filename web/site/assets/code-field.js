// StyleLift: the sign-in code field, shared by the account and partner pages.
// One real input does the work, so paste, autofill from the email app and screen readers behave as
// with any field; six boxes on top of it show the digits and where the next one goes.
(function () {
  "use strict";

  /** opts: { length = 6, id, onComplete(code) } → { el, input, value(), focus() } */
  function codeField(opts) {
    opts = opts || {};
    const length = opts.length || 6;
    const wrap = document.createElement("div");
    wrap.className = "code-field";
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "one-time-code";
    input.name = "code";
    input.required = true;
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("pattern", `\\d{${length}}`);
    if (opts.id) input.id = opts.id;
    const boxes = document.createElement("div");
    boxes.className = "code-boxes";
    boxes.setAttribute("aria-hidden", "true");
    const cells = [];
    for (let i = 0; i < length; i++) {
      const c = document.createElement("span");
      c.className = "code-box";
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
        if (opts.onComplete) opts.onComplete(v);
      }
    });
    // "Your code is 123 456" pastes as 123456
    input.addEventListener("paste", (e) => {
      const text = (e.clipboardData && e.clipboardData.getData("text")) || "";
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
    return { el: wrap, input, value: () => input.value, focus: () => input.focus({ preventScroll: true }) };
  }

  /** "Didn't get it? … send a new code", which waits `wait` seconds between sends. send() resolves once sent. */
  function resendLine(send, wait) {
    wait = wait || 30;
    const p = document.createElement("p");
    p.className = "code-resend";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "code-link";
    p.append("Didn't get it? Check your spam folder, or ", btn);
    let left = 0;
    let timer = 0;
    const show = () => {
      btn.disabled = left > 0;
      btn.textContent = left > 0 ? `send a new code in ${left}s` : "send a new code";
    };
    const count = (s) => {
      left = s;
      show();
      clearInterval(timer);
      timer = setInterval(() => {
        left -= 1;
        show();
        if (left <= 0 || !p.isConnected) clearInterval(timer);
      }, 1000);
    };
    btn.addEventListener("click", async () => {
      if (left > 0) return;
      btn.disabled = true;
      btn.textContent = "sending…";
      try {
        await send();
        count(wait);
      } catch {
        left = 0;
        show();
      }
    });
    count(wait); // a code was just sent
    return p;
  }

  window.StyleLiftCodeField = codeField;
  window.StyleLiftCodeField.resendLine = resendLine;
})();
