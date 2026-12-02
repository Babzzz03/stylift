// StyleLift review links: added to a shared page (it runs in the page's own sandbox, see web/review.mjs). In comment
// mode it outlines what's under the pointer and says which layer was clicked, and where; it tells the review page
// where each comment's pin is as the page scrolls; and it shows a layer when a comment is picked. Links don't leave.
(() => {
  const ID = "data-sl-id";
  const send = (m) => parent.postMessage(Object.assign({ sl: "review" }, m), "*");
  const css = document.createElement("style");
  css.textContent = "html.sl-picking,html.sl-picking *{cursor:crosshair!important}[data-sl-pick]{outline:2px solid #4f6ae6!important;outline-offset:2px!important}[data-sl-flash]{outline:3px solid #ff7a45!important;outline-offset:4px!important}";
  (document.head || document.documentElement).appendChild(css);
  let picking = false;
  let hover = null;
  let pins = [];
  const layerOf = (t) => (t && t.closest ? t.closest("[" + ID + "]") : null);
  const find = (id) => (/^\d{1,10}$/.test(String(id)) ? document.querySelector("[" + ID + '="' + id + '"]') : null);
  const labelOf = (el) => {
    const words = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    if (words) return words.length > 60 ? words.slice(0, 57) + "…" : words;
    const alt = el.getAttribute("alt") || el.getAttribute("aria-label") || (el.querySelector && el.querySelector("img[alt]") && el.querySelector("img[alt]").getAttribute("alt"));
    return alt ? alt.slice(0, 60) : { img: "a picture", picture: "a picture", svg: "an icon", video: "a video", a: "a link", button: "a button" }[el.localName] || "this part";
  };
  const mark = (el) => {
    if (el === hover) return;
    if (hover) hover.removeAttribute("data-sl-pick");
    hover = el;
    if (hover) hover.setAttribute("data-sl-pick", "");
  };
  addEventListener("pointermove", (e) => { if (picking) mark(layerOf(e.target)); }, true);
  // in comment mode a click picks; otherwise links and buttons stay on this page
  addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href], form, button[type=submit]") : null;
    if (picking) {
      e.preventDefault();
      e.stopPropagation();
      const el = layerOf(e.target);
      if (!el) return;
      const r = el.getBoundingClientRect();
      send({ type: "pick", layer: el.getAttribute(ID), rx: r.width ? (e.clientX - r.left) / r.width : 0.5, ry: r.height ? (e.clientY - r.top) / r.height : 0.5, label: labelOf(el), width: innerWidth });
    } else if (a && a.localName === "a" && !/^#/.test(a.getAttribute("href") || "")) e.preventDefault();
  }, true);
  addEventListener("submit", (e) => e.preventDefault(), true);
  addEventListener("keydown", (e) => { if (e.key === "Escape" || (e.key.toLowerCase() === "c" && !/input|textarea|select/i.test(e.target.localName || ""))) send({ type: "key", key: e.key }); });

  /** Where each pin is now, in the page's window (gone: the layer isn't shown at this size). */
  const report = () => {
    send({
      type: "where",
      pins: pins.map((p) => {
        const el = find(p.layer);
        const r = el && el.getBoundingClientRect();
        if (!r || (!r.width && !r.height)) return { id: p.id, gone: true };
        return { id: p.id, x: r.left + r.width * p.rx, y: r.top + r.height * p.ry };
      }),
    });
  };
  let raf = 0;
  const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; report(); }); };
  addEventListener("scroll", soon, { passive: true, capture: true });
  addEventListener("resize", soon);
  if (window.ResizeObserver) new ResizeObserver(soon).observe(document.documentElement);

  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== parent || !m || m.sl !== "review") return;
    if (m.type === "mode") {
      picking = !!m.on;
      document.documentElement.classList.toggle("sl-picking", picking);
      if (!picking) mark(null);
    } else if (m.type === "pins") {
      pins = Array.isArray(m.pins) ? m.pins.slice(0, 1000) : [];
      report();
    } else if (m.type === "show") {
      const el = find(m.layer);
      if (!el) return;
      // only this page scrolls (scrollIntoView would move the review page around it too)
      const r = el.getBoundingClientRect();
      scrollBy({ top: r.top + r.height / 2 - innerHeight / 2, left: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      el.setAttribute("data-sl-flash", "");
      setTimeout(() => el.removeAttribute("data-sl-flash"), 1600);
    }
  });
  send({ type: "ready" });
})();
