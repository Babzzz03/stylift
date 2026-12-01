// StyleLift: the Exports section. On a big enough screen it stays pinned while you scroll through the five formats:
// each window tilts up from below as the one before steps back into the stack, its code arrives line by line, and a
// highlight reads down it with the scroll. Everything is worked out from the scroll position, so it plays backwards
// too. On phones, short screens and with reduced motion it's a plain set of tabs.
(() => {
  const root = document.querySelector("[data-xs]");
  if (!root) return;
  const all = (s, r = root) => [...r.querySelectorAll(s)];
  const tabs = all("[role=tab]");
  const cards = all(".xs-card");
  const washes = all(".xs-bg i");
  const marks = all(".xs-marks span");
  const list = root.querySelector(".xs-list");
  const stage = root.querySelector(".xs-stage");
  const deck = root.querySelector(".xs-deck");
  const n = cards.length;
  const HOLD = 0.6; // the part of each step where its window rests, before the next one comes up
  const roomy = matchMedia("(min-width: 1061px) and (min-height: 640px) and (prefers-reduced-motion: no-preference)");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const codes = cards.map((c) => c.querySelector(".xs-code"));
  const lines = codes.map((c) => (c ? c.querySelectorAll(".l").length : 0));

  let active = -1;
  let pinned = false;
  let at = 0; // where the deck is, 0 to n - 1 (eased towards the scroll position)
  let raf = 0;

  function select(i) {
    if (i === active) return;
    active = i;
    root.dataset.step = String(i);
    tabs.forEach((t, k) => {
      t.setAttribute("aria-selected", String(k === i));
      t.tabIndex = k === i ? 0 : -1;
    });
    cards.forEach((c, k) => {
      c.classList.toggle("on", k === i);
      c.classList.toggle("read", k <= i); // its code has arrived (and stays while it's in the stack)
      c.inert = k !== i;
      c.hidden = !pinned && k !== i;
    });
    // the chosen format stays in view where the tabs scroll sideways (never moves the page itself)
    if (!pinned && list.scrollWidth > list.clientWidth) {
      const t = tabs[i];
      list.scrollTo({ left: t.offsetLeft - (list.clientWidth - t.offsetWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
    }
  }

  /** Where the page's scroll puts us: the step, how far through it, and the deck's position. */
  function measure() {
    const r = root.getBoundingClientRect();
    const p = clamp(-r.top / Math.max(1, r.height - innerHeight));
    const raw = Math.min(p * n, n - 0.0001);
    const step = Math.floor(raw);
    const t = raw - step;
    return { step, t, to: step < n - 1 ? step + ease(clamp((t - HOLD) / (1 - HOLD))) : n - 1 };
  }

  function draw(step, t) {
    select(Math.round(at));
    cards.forEach((c, k) => {
      const d = at - k;
      const s = c.style;
      if (d <= 0) {
        // still to come: waits under the stage, then tilts up into place
        const away = Math.min(1, -d);
        s.transform = `translate3d(0, ${(away * 112).toFixed(2)}%, 0) rotateX(${(away * -18).toFixed(2)}deg) scale(${(1 - away * 0.06).toFixed(4)})`;
        s.filter = "none";
        s.visibility = away >= 1 ? "hidden" : "visible";
        s.opacity = "1";
      } else {
        // been and gone: a step back for each window in front of it
        s.transform = `translate3d(0, ${(d * -4.6).toFixed(2)}%, 0) scale(${(1 - d * 0.06).toFixed(4)})`;
        s.filter = `brightness(${(1 - Math.min(d, 2) * 0.24).toFixed(3)})`;
        s.opacity = String(clamp(2.6 - d).toFixed(3));
        s.visibility = d > 2.6 ? "hidden" : "visible";
      }
      s.zIndex = String(k + 1);
      s.setProperty("--out", clamp(1 - Math.abs(d) * 2.4).toFixed(3)); // its preview card arrives last and leaves first
      const read = k < step ? 1 : k === step ? t : 0;
      s.setProperty("--t", clamp(read / 0.82).toFixed(4));
      tabs[k].style.setProperty("--t", read.toFixed(4));
      washes[k].style.opacity = clamp(1 - Math.abs(d)).toFixed(3);
      marks[k].style.opacity = clamp(1 - Math.abs(d) * 1.4).toFixed(3);
      marks[k].style.transform = `translate3d(0, ${(d * -90).toFixed(1)}px, 0) rotate(${(d * -28 - t * 10).toFixed(2)}deg)`;
      const code = codes[k];
      if (code && k === active) {
        const row = Math.round(clamp(read / 0.82) * (lines[k] - 1));
        code.style.setProperty("--row", String(row));
        code.scrollTop = (code.scrollHeight - code.clientHeight) * clamp(read / 0.82); // a long file follows the highlight
      }
    });
  }

  function frame() {
    const { step, t, to } = measure();
    at += (to - at) * 0.2;
    if (Math.abs(to - at) < 0.0006) at = to;
    draw(step, t);
    raf = at === to ? 0 : requestAnimationFrame(frame);
  }
  const wake = () => {
    if (pinned && !raf) raf = requestAnimationFrame(frame);
  };

  function layout() {
    const was = pinned;
    pinned = roomy.matches;
    root.classList.toggle("pinned", pinned);
    root.classList.add("ready");
    list.setAttribute("aria-orientation", matchMedia("(max-width: 1060px)").matches ? "horizontal" : "vertical");
    if (pinned) {
      cards.forEach((c) => (c.hidden = false));
      const m = measure();
      at = m.to;
      draw(m.step, m.t);
    } else if (was || active < 0) {
      cancelAnimationFrame(raf);
      raf = 0;
      const i = Math.max(0, active);
      active = -1;
      for (const e of [...cards, ...washes, ...marks, ...tabs]) e.removeAttribute("style");
      codes.forEach((c) => c && c.style.removeProperty("--row"));
      select(i);
    }
  }

  function go(i, focus) {
    if (pinned) {
      // a click scrolls to that format's resting place, so the page and the section never disagree
      const r = root.getBoundingClientRect();
      scrollTo({ top: scrollY + r.top + (r.height - innerHeight) * ((i + 0.3) / n), behavior: "smooth" });
    } else select(i);
    if (focus) tabs[i].focus({ preventScroll: true });
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => go(i));
    t.addEventListener("keydown", (e) => {
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      go((to + n) % n, true);
    });
  });

  // the windows lean a little towards the pointer
  stage.addEventListener("pointermove", (e) => {
    if (!pinned || e.pointerType !== "mouse") return;
    const r = stage.getBoundingClientRect();
    deck.style.setProperty("--rx", `${(((e.clientY - r.top) / r.height - 0.5) * -3).toFixed(2)}deg`);
    deck.style.setProperty("--ry", `${(((e.clientX - r.left) / r.width - 0.5) * 4).toFixed(2)}deg`);
  });
  stage.addEventListener("pointerleave", () => {
    deck.style.setProperty("--rx", "0deg");
    deck.style.setProperty("--ry", "0deg");
  });

  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => { layout(); wake(); });
  roomy.addEventListener("change", layout);
  layout();
})();
