// Studio artboards show a whole page at once and never scroll: how its scroll-driven motion is shown there.

/** Every animation run by the page's scroll (a ScrollTimeline — not an element's own view() timeline) shown as it looks
 *  when its element is on screen: an artboard shows the whole page at once and never scrolls. Moved to a time clock and
 *  paused at the point of its scroll range where the page would be scrolled to bring the element to the middle of the
 *  screen (`screenH`: the artboard's screen height) — the top of the page for one fixed to the screen (a hero stage held
 *  behind the page). Not all at the top: what fades in as you scroll down would show empty (framer.com's feature grid);
 *  nor all at the end: what leaves as you scroll would show gone (monodrift.framer.website's hero panels). Called again
 *  as the page settles (pictures loading move things down): the held ones are placed again. */
const heldByScroll = new WeakSet<Animation>();
export function pageScrollInView(d: Document, screenH: number): void {
  const W = d.defaultView as (Window & typeof globalThis & { ScrollTimeline?: { new (): unknown }; ViewTimeline?: { new (): unknown } }) | null;
  if (!W?.ScrollTimeline || !d.getAnimations) return;
  const maxScroll = Math.max(0, d.documentElement.scrollHeight - screenH);
  // a scroll range's end, from the element's animation-range (px, % of the scroll, or normal)
  const at = (v: string | undefined, dflt: number) => {
    const px = /(-?[\d.]+)px/.exec(v || ""), pc = /(-?[\d.]+)%/.exec(v || "");
    return px ? parseFloat(px[1]) : pc ? (parseFloat(pc[1]) / 100) * maxScroll : dflt;
  };
  for (const a of d.getAnimations()) {
    const tl = a.timeline as unknown;
    const scrollTl = !!tl && tl instanceof W.ScrollTimeline && !(W.ViewTimeline && tl instanceof W.ViewTimeline);
    if (!scrollTl && !heldByScroll.has(a)) continue;
    const el = (a.effect as KeyframeEffect | null)?.target;
    if (!el) continue;
    try {
      const cs = W.getComputedStyle(el);
      // where the page would be scrolled to show it: the top for anything fixed to the screen
      let fixed = false;
      for (let e: Element | null = el; e && e !== d.documentElement; e = e.parentElement) if (W.getComputedStyle(e).position === "fixed") { fixed = true; break; }
      const r = el.getBoundingClientRect();
      const y = fixed ? 0 : Math.max(0, Math.min(maxScroll, r.top + W.scrollY + r.height / 2 - screenH / 2));
      // its range: the animation-range written for this animation (the same place in the comma lists as its name)
      const name = (a as Animation & { animationName?: string }).animationName;
      const i = Math.max(0, name ? cs.animationName.split(",").map((x) => x.trim()).indexOf(name) : 0);
      const pick = (list: string) => (list || "").split(",")[i]?.trim();
      const csr = cs as CSSStyleDeclaration & { animationRangeStart?: string; animationRangeEnd?: string };
      const y0 = at(pick(csr.animationRangeStart || ""), 0), yn = at(pick(csr.animationRangeEnd || ""), maxScroll);
      const p = yn > y0 ? Math.max(0, Math.min(1, (y - y0) / (yn - y0))) : y >= y0 ? 1 : 0;
      if (scrollTl) {
        a.timeline = d.timeline;
        a.effect?.updateTiming({ duration: 1000, delay: 0, iterations: 1, fill: "both" });
        a.pause();
        heldByScroll.add(a);
      }
      a.currentTime = p * 1000;
    } catch {
      /* an animation the browser won't move to another clock */
    }
  }
}

/** Things fixed to the screen that a visitor never sees on it, parked just off it until a script brings them in (a page
 *  change curtain waiting below the screen, a drawer slid out to the side), hidden on the artboard. A fixed element is
 *  placed against the screen, and an artboard's screen is the whole page: one parked below the screen lay across the page
 *  one screen down (nixtio.com's curtain, in the page's own colour, blanked its client logos and the Featured Projects
 *  title on every artboard). Judged where it would sit on a real screen `screenH` tall: as here when placed from the top,
 *  that far from the screen's bottom when placed from the bottom, a top in % a share of the screen. Hidden by an editor
 *  style the exports drop; judged again as the page settles. Returns how many it hid. */
export function hideOffScreenFixed(d: Document, screenH: number): number {
  const W = d.defaultView;
  if (!W || !d.body) return 0;
  const vw = d.documentElement.clientWidth, vh = W.innerHeight;
  const ids: string[] = [];
  // where a top / bottom puts it: px from that edge, or a share of the screen; null when it can't be told (calc())
  const edge = (v: unknown): { px: number } | { pc: number } | "auto" | null => {
    const s = String(v ?? "");
    if (s === "auto") return "auto";
    const m = /^(-?[\d.]+)(px|%)$/.exec(s);
    return !m ? null : m[2] === "%" ? { pc: parseFloat(m[1]) } : { px: parseFloat(m[1]) };
  };
  const judge = (el: Element) => {
    const id = el.getAttribute("data-sl-id");
    const map = (el as Element & { computedStyleMap?: () => { get(p: string): unknown } }).computedStyleMap?.();
    if (!id || !map) return;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    const top = edge(map.get("top")), bottom = edge(map.get("bottom"));
    if (!top || !bottom) return;
    // how far down the artboard's screen (the whole page) puts it, past where a real screen would
    const extra = vh - screenH;
    let shift = 0;
    if (top === "auto" && bottom !== "auto") shift = "pc" in bottom ? extra * (1 - bottom.pc / 100) : extra;
    else if (top !== "auto" && "pc" in top) shift = (extra * top.pc) / 100;
    const t = r.top - shift, b = r.bottom - shift;
    if (t >= screenH - 1 || b <= 1 || r.left >= vw - 1 || r.right <= 1) ids.push(id);
  };
  // (a box with a transform, a filter or containment holds fixed things in its own box: they scroll with the page there)
  const holds = (cs: CSSStyleDeclaration) =>
    cs.transform !== "none" || cs.perspective !== "none" || cs.filter !== "none" || (!!cs.backdropFilter && cs.backdropFilter !== "none") ||
    /paint|layout|strict|content/.test(cs.contain) || /transform|perspective|filter/.test(cs.willChange) || (!!cs.containerType && cs.containerType !== "normal");
  const walk = (el: Element) => {
    for (const k of Array.from(el.children)) {
      if (k.localName === "svg" || k.localName === "script" || k.localName === "style") continue;
      const cs = W.getComputedStyle(k);
      if (cs.display === "none") continue;
      if (cs.position === "fixed") judge(k); // (what's inside it moves with it)
      else if (!holds(cs)) walk(k);
    }
  };
  if (!holds(W.getComputedStyle(d.documentElement)) && !holds(W.getComputedStyle(d.body))) walk(d.body);
  let st = d.getElementById("__sl_offscreen_fixed");
  if (!ids.length) {
    st?.remove();
    return 0;
  }
  if (!st) {
    st = d.createElement("style");
    st.id = "__sl_offscreen_fixed";
    st.setAttribute("data-sl-editor", "");
    (d.head || d.documentElement).appendChild(st);
  }
  // (hidden with everything in it, still laid out and measured: judged the same way next time)
  st.textContent = ids.map((id) => `[data-sl-id="${id}"], [data-sl-id="${id}"] *`).join(", ") + " { visibility: hidden !important; }";
  return ids.length;
}
