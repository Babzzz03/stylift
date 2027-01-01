import type { ComponentSample, DesignTokens, FontFamilyToken, PageFacts } from "../shared/types";

/**
 * Deterministic design-token extractor.
 *
 * IMPORTANT: this function is serialized via `Function.prototype.toString` and
 * injected into the page with `chrome.scripting.executeScript({ func })`. It must
 * therefore be FULLY SELF-CONTAINED — every helper is nested inside, and the body
 * references only page globals (document, window, getComputedStyle, performance).
 * Do NOT reference any module-scope import at runtime. The `DesignTokens` import is
 * a type-only annotation and is erased at build time.
 *
 * It measures; it never invents. Every value returned is read from the rendered page.
 */
export function extractDesignTokens(): DesignTokens {
  const ELEMENT_CAP = 20000;

  // ── color helpers ───────────────────────────────────────────────────────────
  function clamp255(n: number): number {
    return Math.max(0, Math.min(255, Math.round(n)));
  }
  function hex2(n: number): string {
    return clamp255(n).toString(16).padStart(2, "0");
  }
  /** Parse any rgb()/rgba()/hex color string into normalized lowercase hex, or null. */
  function toHex(input: string | null | undefined): string | null {
    if (!input) return null;
    let s = input.trim().toLowerCase();
    if (!s || s === "none" || s === "transparent" || s === "currentcolor") return null;
    if (s === "inherit" || s === "initial" || s === "unset") return null;
    // already hex
    if (s[0] === "#") {
      if (s.length === 4) {
        return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
      }
      if (s.length === 5) {
        return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] + s[4] + s[4];
      }
      if (s.length === 7 || s.length === 9) return s;
      return null;
    }
    // rgb()/rgba(): tolerate comma OR space + slash-alpha + percentage alpha
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const parts = m[1].split(/[,/\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const parseChan = (p: string): number =>
      p.endsWith("%") ? (parseFloat(p) / 100) * 255 : parseFloat(p);
    const r = parseChan(parts[0]);
    const g = parseChan(parts[1]);
    const b = parseChan(parts[2]);
    if ([r, g, b].some((n) => Number.isNaN(n))) return null;
    let a = 1;
    if (parts.length >= 4) {
      a = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (Number.isNaN(a)) a = 1;
    }
    if (a <= 0) return null; // fully transparent carries no design signal
    const base = "#" + hex2(r) + hex2(g) + hex2(b);
    return a >= 1 ? base : base + hex2(a * 255);
  }
  function alphaOf(rgb: string): number {
    const m = rgb.match(/rgba?\(([^)]+)\)/);
    if (!m) {
      const h = anyHex(rgb);
      return h && h.length === 9 ? parseInt(h.slice(7), 16) / 255 : 1;
    }
    const parts = m[1].split(/[,/\s]+/).filter(Boolean);
    if (parts.length < 4) return 1;
    const a = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    return Number.isNaN(a) ? 1 : a;
  }
  // Any CSS colour Chrome can hand back (oklch(), lab(), lch(), color(display-p3 …): Tailwind v4 writes oklch) → hex,
  // by painting one pixel. rgb() and hex skip the canvas.
  let pixel: CanvasRenderingContext2D | null | undefined;
  const colorCache = new Map<string, string | null>();
  function anyHex(input: string | null | undefined): string | null {
    if (!input) return null;
    const s = input.trim().toLowerCase();
    if (!s || s[0] === "#" || s.startsWith("rgb") || !/^(oklch|oklab|lch|lab|hsla?|hwb|color)\(/.test(s)) return toHex(s);
    if (colorCache.has(s)) return colorCache.get(s) ?? null;
    let out: string | null = null;
    try {
      if (pixel === undefined) {
        const c = document.createElement("canvas");
        c.width = c.height = 1;
        pixel = c.getContext ? (c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null) : null;
      }
      if (pixel) {
        pixel.fillStyle = "#010203";
        pixel.fillStyle = s;
        if (String(pixel.fillStyle) !== "#010203") {
          pixel.clearRect(0, 0, 1, 1);
          pixel.fillRect(0, 0, 1, 1);
          const d = pixel.getImageData(0, 0, 1, 1).data;
          out = d[3] === 0 ? null : "#" + hex2(d[0]) + hex2(d[1]) + hex2(d[2]) + (d[3] >= 255 ? "" : hex2(d[3]));
        }
      }
    } catch {
      out = null;
    }
    colorCache.set(s, out);
    return out;
  }
  const COLOR_IN = /(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\([^()]*(?:\([^()]*\)[^()]*)*\)|#[0-9a-fA-F]{3,8}\b/g;
  /** A CSS value with every colour in it written as hex (shadows, gradients, borders). */
  function hexify(value: string): string {
    return value.replace(COLOR_IN, (m) => anyHex(m) || m);
  }

  // ── selector helper ───────────────────────────────────────────────────────────
  function selectorFor(el: Element): string {
    const tag = el.tagName.toLowerCase();
    if (el.id) return tag + "#" + el.id;
    const cls = (el.getAttribute("class") || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)[0];
    return cls ? tag + "." + cls : tag;
  }

  // ── top-level comma split that ignores commas inside parentheses ──────────────
  function splitTopLevel(value: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of value) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  // ── accumulators ──────────────────────────────────────────────────────────────
  interface ColorAcc {
    count: number;
    usedOn: Record<string, number>;
    selectors: Set<string>;
  }
  const colorMap = new Map<string, ColorAcc>();
  function recordColor(hex: string | null, prop: string, el: Element): void {
    if (!hex) return;
    let acc = colorMap.get(hex);
    if (!acc) {
      acc = { count: 0, usedOn: {}, selectors: new Set() };
      colorMap.set(hex, acc);
    }
    acc.count++;
    acc.usedOn[prop] = (acc.usedOn[prop] || 0) + 1;
    if (acc.selectors.size < 3) acc.selectors.add(selectorFor(el));
  }

  const radiusCounts = new Map<string, number>();
  const spacingCounts = new Map<string, number>();
  const shadowCounts = new Map<string, number>();
  const shadowSel = new Map<string, Set<string>>();
  const bump = (m: Map<string, number>, k: string, n = 1): void => {
    m.set(k, (m.get(k) || 0) + n);
  };
  const counted = (m: Map<string, number>, cap = 40) =>
    Array.from(m.entries())
      .map(([value, count]) => ({ value, count: Math.round(count) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, cap);

  interface TypeAcc {
    size: string;
    weight: number;
    lineHeight: string;
    letterSpacing: string;
    family: string;
    count: number;
    chars: number;
    tags: Record<string, number>;
    colors: Record<string, number>;
    transforms: Record<string, number>;
  }
  const typeMap = new Map<string, TypeAcc>();
  interface FamilyAcc {
    count: number;
    weights: Set<number>;
    sizes: Set<string>;
    chars: number;
    stack: string;
    features: Record<string, number>;
  }
  const familyMap = new Map<string, FamilyAcc>();
  const textChars = new Map<string, number>(); // colour → visible characters
  // backgrounds as painted: each visible box with a background colour, to work out what covers the page
  const bgBoxes: { el: Element; hex: string; area: number }[] = [];
  const bgOf = new Map<Element, string>();
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  const docW = Math.max(document.documentElement.scrollWidth || 0, vw);
  const docH = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, vh);
  const sx = window.scrollX || 0;
  const sy = window.scrollY || 0;
  const clipArea = (r: DOMRect): number => {
    const w = Math.min(docW, r.right + sx) - Math.max(0, r.left + sx);
    const h = Math.min(docH, r.bottom + sy) - Math.max(0, r.top + sy);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const parentOf = (el: Element): Element | null =>
    el.parentElement || ((el.getRootNode && (el.getRootNode() as ShadowRoot).host) || null);
  // what components look like: candidates found in the walk, grouped afterwards
  interface Cand {
    el: Element;
    cs: CSSStyleDeclaration;
    r: DOMRect;
    fill?: string; // a background painted by ::before or ::after, when the element has none of its own
    tx?: CSSStyleDeclaration; // the styles of the inner element that holds its words, when they aren't its own
  }
  const cands: Record<"button" | "input" | "card" | "badge" | "link", Cand[]> = { button: [], input: [], card: [], badge: [], link: [] };
  // some buttons are drawn on a layer inside them: the element itself is only an edge, a shadow or nothing at all, and
  // the colour, padding and corners people see belong to the child that holds its words and covers it (Sentry, PostHog)
  const faces = new Set<Element>();
  const DEFAULT_LINK = /^#(0000ee|551a8b)$/; // what a browser paints a link nobody styled
  const ownWords = (el: Element): boolean => Array.from(el.childNodes).some((n) => n.nodeType === 3 && !!(n.textContent || "").trim());
  // (Framer's buttons: a link whose own text style is the browser's default blue, its words in a <p> two levels down)
  function wordsOf(el: Element, words: string): CSSStyleDeclaration | undefined {
    const at = wordsAt(el, words);
    return at === el ? undefined : getComputedStyle(at);
  }
  /** The element that holds all of these words, however deep. */
  function wordsAt(el: Element, words: string): Element {
    let at = el;
    for (let depth = 0; depth < 6; depth++) {
      const next = Array.from(at.children).find((k) => !!words && (k.textContent || "").trim() === words);
      if (!next) break;
      at = next;
    }
    return at;
  }
  // a button whose colour is painted on a layer stretched over it: ::before or ::after (Duolingo), or an empty element
  // behind its words (Plaid, Algolia). The one drawn last is the one people see (Vite's ::after covers its ::before).
  function paintOf(el: Element, r: DOMRect): string | undefined {
    const covers = (w: number, h: number): boolean => w >= r.width * 0.9 && h >= r.height * 0.8;
    const paint = (p: CSSStyleDeclaration): string | undefined => {
      if (p.position !== "absolute" || parseFloat(p.opacity) < 0.9 || p.visibility === "hidden" || (p.backgroundImage || "").includes("url(")) return undefined;
      const bg = anyHex(p.backgroundColor);
      if (bg && bg.length === 7) return bg;
      const first = /#[0-9a-f]{6,8}\b/i.exec((p.backgroundImage || "").includes("gradient(") ? hexify(p.backgroundImage) : "")?.[0];
      return first && first.length === 7 ? first.toLowerCase() : undefined;
    };
    const pseudo = (side: string): string | undefined => {
      const p = getComputedStyle(el, side);
      return p.content && p.content !== "none" && p.content !== "normal" && covers(parseFloat(p.width), parseFloat(p.height)) ? paint(p) : undefined;
    };
    const over = pseudo("::after");
    if (over) return over;
    let seen: string | undefined;
    for (const k of Array.from(el.querySelectorAll("*")).slice(0, 12)) {
      if (k.namespaceURI === SVG_NS || (k.textContent || "").trim()) continue;
      const b = k.getBoundingClientRect();
      // (over the button, not waiting beside it for a hover)
      if (covers(b.width, b.height) && Math.abs(b.left - r.left) <= r.width * 0.1 && Math.abs(b.top - r.top) <= r.height * 0.2) seen = paint(getComputedStyle(k)) || seen;
    }
    return seen || pseudo("::before");
  }
  /** Its own background is a gradient people can't see through (Algolia's blue link buttons have no plain colour). */
  const shaded = (cs: CSSStyleDeclaration): boolean => {
    const stops = (cs.backgroundImage || "").includes("gradient(") && !/text/.test(cs.webkitBackgroundClip || cs.backgroundClip || "") ? hexify(cs.backgroundImage).match(/#[0-9a-f]{6,8}\b/gi) : null;
    return !!stops && stops.every((x) => x.length === 7);
  };
  const inset = (el: Element, r: DOMRect, words: string): boolean => wordsAt(el, words).getBoundingClientRect().left - r.left >= 6;
  function pushButton(el: Element, cs: CSSStyleDeclaration, r: DOMRect, words: string): void {
    const own = anyHex(cs.backgroundColor);
    const fill = own && own.length === 7 ? undefined : paintOf(el, r);
    cands.button.push({ el, cs, r, fill, tx: wordsOf(el, words) });
  }
  function faceOf(el: Element, r: DOMRect, words: string): CSSStyleDeclaration | null {
    let at: Element = el;
    for (let depth = 0; depth < 3; depth++) {
      const next: Element | undefined = Array.from(at.children).find((k) => !!words && (k.textContent || "").trim() === words);
      if (!next) return null;
      const k = next.getBoundingClientRect();
      if (k.width < r.width * 0.9 || k.height < r.height * 0.75) return null;
      const cs = getComputedStyle(next);
      if (cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.9) return null;
      const bg = anyHex(cs.backgroundColor);
      if (bg && bg.length === 7) {
        faces.add(next);
        return cs;
      }
      at = next;
    }
    return null;
  }
  let navCand: Cand | null = null;
  let footerCand: Cand | null = null;
  // layout, motion, imagery, borders, gradients
  const maxWidths = new Map<string, number>();
  const contentWidths = new Map<string, number>();
  const sectionPad = new Map<string, number>();
  const gapCounts = new Map<string, number>();
  const columnCounts = new Map<string, number>();
  let sections = 0;
  const durations = new Map<string, number>();
  const easings = new Map<string, number>();
  const tprops = new Map<string, number>();
  const animations = new Map<string, number>();
  const borderCounts = new Map<string, number>();
  const gradientCounts = new Map<string, number>();
  const imageRadii = new Map<string, number>();
  const img = { images: 0, largeImages: 0, avatars: 0, logoRows: 0, icons: 0, illustrations: 0, videos: 0, canvases: 0, backgroundPhotos: 0, grayscale: 0 };
  const smallMedia = new Map<Element, number>(); // parent → small logo-sized pictures in it
  const ms = (v: string): number => (v.trim().endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000);

  function normWeight(w: string): number {
    if (w === "normal") return 400;
    if (w === "bold") return 700;
    const n = parseInt(w, 10);
    return Number.isNaN(n) ? 400 : n;
  }
  function primaryFamily(stack: string): string {
    const first = (splitTopLevel(stack)[0] || stack).replace(/['"]/g, "").trim();
    // Next.js (next/font) renames each font to __Name_hash (and __Name_Fallback_hash): the font people install is Name
    const next = /^__([A-Za-z0-9_]+?)_(?:Fallback_)?[0-9a-f]{5,8}$/.exec(first);
    return next ? next[1].replace(/_/g, " ") : first;
  }
  function sizePx(size: string): number {
    const n = parseFloat(size);
    return Number.isNaN(n) ? 0 : n;
  }

  // ── walk the DOM ────────────────────────────────────────────────────────────
  const SVG_NS = "http://www.w3.org/2000/svg";
  // Deep element walk that pierces OPEN shadow roots (web components) — emoji/icon
  // sprites in component shadow DOM are invisible to a plain querySelectorAll.
  const all: Element[] = [];
  (function walk(root: ParentNode): void {
    if (all.length >= ELEMENT_CAP) return;
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (all.length >= ELEMENT_CAP) break;
      all.push(el);
      const sr = (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (sr) walk(sr);
    }
  })(document);
  // A cookie notice isn't the site's design: its buttons, links and colours usually belong to the consent tool (Plaid's
  // "Ok", Miro's default blue links). Left out whole: a known tool's box, or an overlay that asks about cookies.
  const NOTICE =
    "#onetrust-consent-sdk,#CybotCookiebotDialog,#CybotCookiebotDialogBodyUnderlay,#usercentrics-root,#usercentrics-cmp-ui,#didomi-host,.qc-cmp2-container,[id^='sp_message_container'],#cmpbox,#cmpbox2,#cookie-law-info-bar,#cc-main,.cc-window,.cky-consent-container,.osano-cm-window,#truste-consent-track,.truste_overlay,.truste_box_overlay,#iubenda-cs-banner,#transcend-consent-manager,#ketch-consent-banner,#termly-code-snippet-support";
  const isNotice = (el: Element): boolean => {
    if (/^(HTML|BODY)$/.test(el.tagName)) return false;
    const cs = getComputedStyle(el), pos = cs.position;
    // (text kept for screen readers in a clipped 1px box isn't the look either: Miro's whole menu, in the browser's default blue)
    if ((pos === "absolute" || pos === "fixed") && /hidden|clip/.test(cs.overflowX || cs.overflow || "")) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.width <= 1.5 && b.height > 0 && b.height <= 1.5) return true;
    }
    if (/^(HEADER|NAV|MAIN|FOOTER)$/.test(el.tagName) || el.querySelector("h1, main")) return false;
    if (el.matches(NOTICE)) return true;
    if (pos !== "fixed" && pos !== "sticky" && el.getAttribute("role") !== "dialog" && !/^DIALOG$/.test(el.tagName)) return false;
    const text = (el.textContent || "").trim();
    if (text.length < 20 || text.length > 4000 || !/\bcookies?\b/i.test(text)) return false;
    return Array.from(el.querySelectorAll("button, [role=button], a, input[type=submit], input[type=button]")).some((b) =>
      /^(yes,? )?(i )?(accept|allow|agree|reject|decline|deny|refuse|ok(ay)?\b|got it|manage|customi[sz]e|preferences|cookie|necessary|essential|dismiss|continue|understood|i understand)/i.test(((b as HTMLInputElement).value || b.textContent || "").trim()),
    );
  };
  {
    const notices = new Set(all.filter(isNotice));
    if (notices.size) {
      const within = (el: Element): boolean => {
        for (let p: Element | null = el; p; p = parentOf(p)) if (notices.has(p)) return true;
        return false;
      };
      all.splice(0, all.length, ...all.filter((el) => !within(el)));
    }
  }
  // url() references found in CSS (background-image, mask-image, content) — these
  // catch icon/emoji sprites and data: images that resource timing never reports.
  const cssImageUrls = new Set<string>();
  const collectCssUrls = (value: string): void => {
    if (!value || value === "none") return;
    for (const m of value.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) cssImageUrls.add(m[2]);
  };
  const collectBackgrounds = (s: CSSStyleDeclaration): void => {
    collectCssUrls(s.backgroundImage);
    collectCssUrls(s.maskImage || s.getPropertyValue("-webkit-mask-image"));
  };
  const htmlEl = document.documentElement;
  const bodyEl = document.body;
  for (const el of all) {
    const cs = getComputedStyle(el);
    const tag = el.tagName;
    const r = el.getBoundingClientRect();
    const vis =
      r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && parseFloat(cs.opacity || "1") > 0.02;

    // colors: text + background
    const textHex = anyHex(cs.color);
    const bgHex = anyHex(cs.backgroundColor);
    // (the browser's default link blue counts only where words are really read in it: not on a logo's or a button's
    // outer link, whose words have their own colour, nor on a skip link waiting above the page)
    const reads = (): boolean => vis && r.width > 1 && r.height > 1 && r.right + sx > 0 && r.bottom + sy > 0 && ownWords(el);
    if (!DEFAULT_LINK.test(textHex || "") || reads()) recordColor(textHex, "color", el);
    recordColor(bgHex, "background-color", el);
    if (bgHex) bgOf.set(el, bgHex);
    if (bgHex && vis && el !== htmlEl && el !== bodyEl) {
      const area = clipArea(r);
      if (area > 0) bgBoxes.push({ el, hex: bgHex, area });
    }

    // colors: borders (only when an actual border is drawn)
    const sides = ["Top", "Right", "Bottom", "Left"] as const;
    let borderSides = 0;
    let borderSig = "";
    for (const side of sides) {
      const style = cs.getPropertyValue("border-" + side.toLowerCase() + "-style");
      const width = parseFloat(
        cs.getPropertyValue("border-" + side.toLowerCase() + "-width"),
      );
      if (style && style !== "none" && width > 0) {
        const bh = anyHex(cs.getPropertyValue("border-" + side.toLowerCase() + "-color"));
        recordColor(bh, "border-color", el);
        if (bh) {
          borderSides++;
          if (!borderSig) borderSig = `${cs.getPropertyValue("border-" + side.toLowerCase() + "-width")} ${style} ${bh}`;
        }
      }
    }
    if (vis && borderSig) bump(borderCounts, borderSides >= 3 ? borderSig : `${borderSig} (one side)`);

    // colors: SVG fill / stroke (only inside the SVG namespace)
    if (el.namespaceURI === SVG_NS) {
      recordColor(anyHex(cs.fill), "fill", el);
      recordColor(anyHex(cs.stroke), "stroke", el);
    }

    // box-shadow: distinct values + shadow color
    const shadow = cs.boxShadow;
    if (shadow && shadow !== "none") {
      shadowCounts.set(shadow, (shadowCounts.get(shadow) || 0) + 1);
      let ss = shadowSel.get(shadow);
      if (!ss) shadowSel.set(shadow, (ss = new Set()));
      if (ss.size < 3) ss.add(selectorFor(el));
      for (const seg of splitTopLevel(shadow)) {
        const cm = seg.match(COLOR_IN);
        if (cm) recordColor(anyHex(cm[0]), "box-shadow", el);
      }
    }

    // border-radius: each non-zero corner
    for (const corner of [
      "border-top-left-radius",
      "border-top-right-radius",
      "border-bottom-right-radius",
      "border-bottom-left-radius",
    ]) {
      let v = cs.getPropertyValue(corner).trim();
      // a pill (Tailwind's rounded-full is calc(infinity * 1px), which Chrome reports as 1.67772e+07px or 3.35544e+07px):
      // written the way people write it
      if (/^[\d.]+(e\+?\d+)?px$/i.test(v) && parseFloat(v) >= 999) v = "9999px";
      if (v && v !== "0px" && v !== "0") {
        radiusCounts.set(v, (radiusCounts.get(v) || 0) + 1);
      }
    }

    // spacing: margins, paddings, gaps
    const spacingProps = [
      "margin-top",
      "margin-right",
      "margin-bottom",
      "margin-left",
      "padding-top",
      "padding-right",
      "padding-bottom",
      "padding-left",
      "row-gap",
      "column-gap",
    ];
    for (const p of spacingProps) {
      const v = cs.getPropertyValue(p).trim();
      // negative margins are layout hacks, not spacing-scale tokens — skip them
      if (v && v !== "0px" && v !== "0" && v !== "auto" && v !== "normal" && v[0] !== "-") {
        spacingCounts.set(v, (spacingCounts.get(v) || 0) + 1);
      }
    }

    // typography
    const hasText = !!(el.textContent && el.textContent.trim().length);
    let own = 0;
    if (vis) for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) own += (n.textContent || "").trim().length;
    const family = primaryFamily(cs.fontFamily);
    const weight = normWeight(cs.fontWeight);
    const size = cs.fontSize;
    if (family) {
      let fam = familyMap.get(family);
      if (!fam) {
        fam = { count: 0, weights: new Set(), sizes: new Set(), chars: 0, stack: cs.fontFamily, features: {} };
        familyMap.set(family, fam);
      }
      // only count toward family usage where the element actually renders text
      if (hasText) {
        fam.count++;
        fam.weights.add(weight);
        fam.sizes.add(size);
      }
      if (own) {
        fam.chars += own;
        const feat = cs.fontFeatureSettings;
        if (feat && feat !== "normal") fam.features[feat] = (fam.features[feat] || 0) + own;
      }
    }
    if (own && textHex) bump(textChars, textHex, own);
    if (hasText && family) {
      const lh = cs.lineHeight;
      const ls = cs.letterSpacing === "normal" ? "0" : cs.letterSpacing;
      const key = [size, weight, lh, ls, family].join("|");
      let t = typeMap.get(key);
      if (!t) {
        t = { size, weight, lineHeight: lh, letterSpacing: ls, family, count: 0, chars: 0, tags: {}, colors: {}, transforms: {} };
        typeMap.set(key, t);
      }
      t.count++;
      if (own) {
        t.chars += own;
        const tg = tag.toLowerCase();
        t.tags[tg] = (t.tags[tg] || 0) + own;
        if (textHex) t.colors[textHex] = (t.colors[textHex] || 0) + own;
        const tf = cs.textTransform;
        if (tf && tf !== "none") t.transforms[tf] = (t.transforms[tf] || 0) + own;
      }
    }

    // CSS background / mask images, including on ::before / ::after pseudo-elements
    collectBackgrounds(cs);
    for (const pe of ["::before", "::after"]) {
      const pcs = getComputedStyle(el, pe);
      collectBackgrounds(pcs);
      const content = pcs.content;
      if (content && content.includes("url(")) collectCssUrls(content);
    }

    if (!vis) continue;

    // ── what the page shows (visible boxes only) ──
    const bi = cs.backgroundImage;
    if (bi && bi.includes("gradient(")) bump(gradientCounts, hexify(bi).slice(0, 400));
    if (bi && bi.includes("url(") && r.width >= 200 && r.height >= 200) img.backgroundPhotos++;

    // motion: what transitions, how long, how
    const tds = cs.transitionDuration ? cs.transitionDuration.split(",") : [];
    if (tds.some((d) => ms(d) > 0)) {
      const tps = (cs.transitionProperty || "all").split(",");
      const tfs = splitTopLevel(cs.transitionTimingFunction || "ease");
      tds.forEach((d, i) => {
        const t = ms(d);
        if (!(t > 0)) return;
        bump(durations, `${Math.round(t)}ms`);
        bump(easings, (tfs[i % tfs.length] || "ease").trim());
        bump(tprops, (tps[i % tps.length] || "all").trim());
      });
    }
    if (cs.animationName && cs.animationName !== "none") {
      const names = cs.animationName.split(",");
      const ad = cs.animationDuration.split(",");
      const at = splitTopLevel(cs.animationTimingFunction || "ease");
      const ai = cs.animationIterationCount.split(",");
      names.forEach((n, i) => {
        if (n.trim() === "none") return;
        bump(animations, `${n.trim()} ${(ad[i % ad.length] || "").trim()} ${(at[i % at.length] || "").trim()} ${(ai[i % ai.length] || "").trim()}`.replace(/\s+/g, " "));
      });
    }

    // layout: content containers, sections, gaps, grids
    const mw = cs.maxWidth;
    if (mw && /px$/.test(mw) && r.width >= 480) bump(maxWidths, `${Math.round(parseFloat(mw))}px`, Math.max(1, r.height / 100));
    const ml = parseFloat(cs.marginLeft);
    const mr = parseFloat(cs.marginRight);
    if (r.width >= 480 && r.width < docW - 16 && ml > 8 && Math.abs(ml - mr) < 1.5) bump(contentWidths, `${Math.round(r.width)}px`, Math.max(1, r.height / 100));
    const parentTag = el.parentElement ? el.parentElement.tagName : "";
    if (r.width >= docW * 0.95 && r.height >= 240 && (tag === "SECTION" || parentTag === "MAIN" || parentTag === "BODY")) {
      sections++;
      for (const p of [cs.paddingTop, cs.paddingBottom]) if (parseFloat(p) >= 16) bump(sectionPad, `${Math.round(parseFloat(p))}px`);
    }
    if (/flex|grid/.test(cs.display)) {
      for (const g of [cs.rowGap, cs.columnGap]) if (g && g !== "normal" && parseFloat(g) > 0) bump(gapCounts, `${Math.round(parseFloat(g) * 10) / 10}px`);
      if (cs.display.includes("grid") && cs.gridTemplateColumns && cs.gridTemplateColumns !== "none") {
        const tracks = cs.gridTemplateColumns.replace(/\[[^\]]*\]/g, " ").trim().split(/\s+(?![^(]*\))/).filter(Boolean).length;
        if (tracks >= 2 && tracks <= 12 && el.children.length >= 2) bump(columnCounts, String(tracks));
      }
    }

    // imagery
    const w = r.width;
    const h = r.height;
    const isRound = (): boolean => {
      const rad = cs.borderTopLeftRadius;
      return rad.endsWith("%") ? parseFloat(rad) >= 40 : parseFloat(rad) >= w * 0.4;
    };
    if (tag === "IMG" || tag === "PICTURE") {
      if (tag === "IMG") {
        img.images++;
        if (w >= vw * 0.45) img.largeImages++;
        if (w <= 96 && Math.abs(w - h) < 4 && isRound()) img.avatars++;
        if (w >= 120) {
          const rad = cs.borderTopLeftRadius;
          if (rad && rad !== "0px") bump(imageRadii, /^[\d.]+(e\+?\d+)?px$/i.test(rad) && parseFloat(rad) >= 999 ? "9999px" : rad);
        }
        if (cs.filter && cs.filter.includes("grayscale")) img.grayscale++;
      }
    }
    if ((tag === "IMG" || tag.toLowerCase() === "svg") && h <= 64 && w <= 240 && w >= 24 && el.parentElement) {
      const row = el.parentElement.parentElement || el.parentElement;
      smallMedia.set(row, (smallMedia.get(row) || 0) + 1);
    }
    if (tag.toLowerCase() === "svg" && el.namespaceURI === SVG_NS && !(el.parentElement && el.parentElement.closest("svg"))) {
      if (w <= 32 && h <= 32) img.icons++;
      else if (w > 120) img.illustrations++;
    }
    if (tag === "VIDEO") img.videos++;
    if (tag === "CANVAS" && w >= 200 && h >= 150) img.canvases++;

    // components: candidates (grouped once the walk is done)
    const bgA = !!bgHex;
    const padL = parseFloat(cs.paddingLeft) || 0;
    const words = (el.textContent || "").trim();
    const role = el.getAttribute("role");
    if (tag === "BUTTON" || role === "button" || (tag === "INPUT" && /^(submit|button)$/i.test((el as HTMLInputElement).type))) {
      // a tab, a switch or a menu's choice is a control, not a call to action (PostHog's selected tab is a purple <button>)
      if (!/^(tab|switch|radio|checkbox|option|menuitem\w*)$/.test(role || "") && h >= 20 && h <= 80 && w <= 480) pushButton(el, faceOf(el, r, words) || cs, r, words);
    } else if (tag === "A") {
      const boxed = bgA || borderSides >= 3 || (shadow && shadow !== "none");
      const fits = h >= 24 && h <= 72 && w <= 480 && words.length >= 1 && words.length <= 40;
      const face = fits && role !== "tab" ? faceOf(el, r, words) : null;
      if (face && (parseFloat(face.paddingLeft) || 0) >= 6) pushButton(el, face, r, words);
      else if (fits && role !== "tab" && (padL >= 6 ? bgA || borderSides >= 3 || shaded(cs) || paintOf(el, r) : inset(el, r, words) && paintOf(el, r))) pushButton(el, cs, r, words);
      else if (boxed && w >= 160 && w <= vw * 0.92 && h >= 80 && h <= 1400) {
        if (cands.card.length < 3000) cands.card.push({ el, cs, r }); // a linked card
      } else if (words.length >= 2 && el.closest("p, li") && !bgA && cands.link.length < 400) cands.link.push({ el, cs, r, tx: wordsOf(el, words) });
    } else if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      const type = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (tag !== "INPUT" || /^(text|email|search|password|url|tel|number)$/.test(type)) cands.input.push({ el, cs, r });
    } else if (!faces.has(el) && /^(SPAN|DIV|P|LI|SMALL|MARK|STRONG|EM|B|LABEL|TIME)$/.test(tag) && words.length >= 1 && words.length <= 28 && h >= 14 && h <= 34 && w <= 240 && (bgA || borderSides >= 3) && padL >= 4 && el.children.length <= 3) {
      cands.badge.push({ el, cs, r });
    } else if (/^(DIV|ARTICLE|LI|SECTION|ASIDE|FIGURE)$/.test(tag) && w >= 160 && (w <= vw * 0.92 || (w < docW - 8 && parseFloat(cs.borderTopLeftRadius) >= 6)) && h >= 80 && h <= 1600 && (bgA || borderSides >= 3 || (shadow && shadow !== "none"))) {
      if (cands.card.length < 3000) cands.card.push({ el, cs, r });
    }
    if (!navCand && (tag === "HEADER" || tag === "NAV") && r.top + sy < 160 && w >= vw * 0.6) navCand = { el, cs, r };
    if (tag === "FOOTER" && (!footerCand || w >= footerCand.r.width)) footerCand = { el, cs, r };
  }

  // ── :root custom properties ───────────────────────────────────────────────────
  const cssVariables: Record<string, string> = {};
  const varNames = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin sheet — not readable
    }
    if (!rules) continue;
    walkVars(rules, 0);
  }
  // any rule that applies to <html> or <body> (":root, .light-theme", "html[class]", "body"), inside @layer, @supports
  // and @media blocks that match the window too: design systems keep their palettes there
  function walkVars(list: CSSRuleList, depth: number) {
    if (depth > 6 || varNames.size > 3000) return;
    for (const rule of Array.from(list)) {
      const sr = (rule as CSSStyleRule).selectorText;
      if (sr !== undefined) {
        const style = (rule as CSSStyleRule).style;
        let hits = sr === ":root" || sr === "html";
        if (!hits) for (const part of sr.split(",")) {
          try {
            if (document.documentElement.matches(part.trim()) || (document.body && document.body.matches(part.trim()))) { hits = true; break; }
          } catch { /* a selector matches() can't take */ }
        }
        if (hits) for (let i = 0; i < style.length; i++) if (style[i].startsWith("--")) varNames.add(style[i]);
        continue;
      }
      const inner = (rule as CSSGroupingRule).cssRules;
      if (!inner) continue;
      const media = (rule as CSSMediaRule).media;
      if (media && media.mediaText) {
        try { if (!matchMedia(media.mediaText).matches) continue; } catch { continue; }
      }
      walkVars(inner, depth + 1);
    }
  }
  const rootStyle = getComputedStyle(document.documentElement);
  const colorToVar: Record<string, string> = {};
  const bodyStyle = document.body ? getComputedStyle(document.body) : rootStyle;
  for (const name of varNames) {
    const resolved = (rootStyle.getPropertyValue(name) || bodyStyle.getPropertyValue(name)).trim();
    if (!resolved) continue;
    cssVariables[name] = resolved;
    const asHex = anyHex(resolved);
    if (asHex && !(asHex in colorToVar)) colorToVar[asHex] = name;
  }

  // ── @font-face rules ──────────────────────────────────────────────────────────
  const fontFaces: DesignTokens["typography"]["fontFaces"] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) {
      if (rule.constructor && rule.constructor.name === "CSSFontFaceRule") {
        const style = (rule as CSSFontFaceRule).style;
        const fam = style.getPropertyValue("font-family").replace(/['"]/g, "").trim();
        const weightRaw = style.getPropertyValue("font-weight").trim() || "400";
        const weight = /^\d+$/.test(weightRaw) ? parseInt(weightRaw, 10) : weightRaw;
        const fstyle = style.getPropertyValue("font-style").trim() || "normal";
        const src = style.getPropertyValue("src");
        const urlMatch = src.match(/url\(([^)]+)\)/);
        const url = urlMatch ? urlMatch[1].replace(/['"]/g, "").trim() : "";
        const fmtMatch = src.match(/format\(([^)]+)\)/);
        let format = fmtMatch ? fmtMatch[1].replace(/['"]/g, "").trim() : "";
        if (!format && url) {
          const ext = url.split("?")[0].split(".").pop() || "";
          format = ext;
        }
        if (fam) fontFaces.push({ family: fam, weight, style: fstyle, format, src: url });
      }
    }
  }

  // ── assets (resource timing + DOM) ────────────────────────────────────────────
  const fontExt = /\.(woff2?|ttf|otf|eot)(\?|$)/i;
  const imageExt = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)(\?|$)/i;
  const videoExt = /\.(mp4|webm|mov|m4v|ogv|avi|mkv|m3u8|mpd)(\?|$)/i;
  const modelExt = /\.(glb|gltf|fbx|obj|usdz?|stl|ply|3ds|dae)(\?|$)/i;
  const fontUrls = new Set<string>();
  const imageUrls = new Set<string>();
  const videoUrls = new Set<string>();
  const modelUrls = new Set<string>();
  const inlineImages: { url: string; type: string; inline: true; bytes: number }[] = [];
  const seenInline = new Set<string>();
  const INLINE_CAP = 80;

  // Embedded base64 images (emoji, sprites, icons) — captured, but trackers and
  // 1×1 spacers are dropped, and we store the mime type + decoded size instead of
  // the giant data string.
  function addInline(src: string): void {
    if (inlineImages.length >= INLINE_CAP || seenInline.has(src)) return;
    const m = src.match(/^data:image\/([\w+.-]+)[;,]/i);
    if (!m) return; // only image data URIs
    const b64 = src.includes(";base64,") ? src.split(",")[1] || "" : "";
    const bytes = b64 ? Math.floor(b64.length * 0.75) : src.length;
    if (bytes < 80) return; // ~1×1 spacer / tracking pixel
    seenInline.add(src);
    inlineImages.push({ url: src, type: m[1].split("+")[0].toLowerCase(), inline: true, bytes });
  }

  // explicit hint wins over extension guessing (e.g. blob: video sources, extension-less CDN URLs)
  function classify(url: string, hint?: "video" | "image"): void {
    if (!url) return;
    if (url.startsWith("data:")) {
      if (hint !== "video") addInline(url);
      return;
    }
    if (url.startsWith("blob:")) {
      if (hint === "video") videoUrls.add(url);
      return;
    }
    if (fontExt.test(url)) fontUrls.add(url);
    else if (modelExt.test(url)) modelUrls.add(url);
    else if (videoExt.test(url)) videoUrls.add(url);
    else if (imageExt.test(url)) imageUrls.add(url);
    else if (hint === "video") videoUrls.add(url);
    else if (hint === "image") imageUrls.add(url);
  }
  try {
    for (const entry of performance.getEntriesByType("resource")) {
      classify((entry as PerformanceResourceTiming).name);
    }
  } catch {
    /* performance API unavailable */
  }
  const addImgEl = (el: HTMLImageElement): void => {
    if (el.naturalWidth && el.naturalWidth <= 2 && el.naturalHeight <= 2) return; // tracker/spacer
    const src = el.currentSrc || el.src;
    if (!src) return;
    if (src.startsWith("data:")) addInline(src);
    else if (imageExt.test(src)) imageUrls.add(src);
    else if (/^https?:/.test(src)) imageUrls.add(src); // an <img> is an image even without an extension
  };
  // images/videos from the deep walk (includes shadow-DOM media)
  for (const el of all) {
    const tag = el.tagName;
    if (tag === "IMG") addImgEl(el as HTMLImageElement);
    else if (tag === "VIDEO") {
      const vid = el as HTMLVideoElement;
      classify(vid.currentSrc || vid.src, "video");
      if (vid.poster) classify(vid.poster, "image");
    } else if (tag === "SOURCE") {
      const s = el.getAttribute("src") || el.getAttribute("srcset") || "";
      const url = s.split(/\s+/)[0];
      const parent = el.parentElement?.tagName.toLowerCase();
      classify(url, parent === "video" ? "video" : parent === "picture" ? "image" : undefined);
    }
  }
  // same-origin iframes: harvest their images + CSS background images (best effort)
  for (const el of all) {
    if (el.tagName !== "IFRAME") continue;
    let idoc: Document | null = null;
    try {
      idoc = (el as HTMLIFrameElement).contentDocument;
    } catch {
      continue; // cross-origin — not readable
    }
    if (!idoc) continue;
    const iwin = (el as HTMLIFrameElement).contentWindow;
    for (const im of Array.from(idoc.images)) addImgEl(im as HTMLImageElement);
    if (iwin) {
      for (const ie of Array.from(idoc.querySelectorAll("*")).slice(0, 5000)) {
        const ics = iwin.getComputedStyle(ie);
        collectCssUrls(ics.backgroundImage);
      }
    }
  }
  // CSS background / mask / content url() refs gathered during the element walk
  for (const url of cssImageUrls) classify(url, "image");
  function extOf(url: string): string {
    const clean = url.split("?")[0].split("#")[0];
    return (clean.split(".").pop() || "").toLowerCase();
  }
  const toEntries = (set: Set<string>) =>
    Array.from(set).map((url) => ({ url, type: extOf(url) }));

  // ── :hover / :focus rules, @keyframes, reduced motion: one pass over the readable sheets ──
  interface StateRule {
    base: string;
    style: CSSStyleDeclaration;
    state: "hover" | "focus";
  }
  const stateRules: StateRule[] = [];
  let keyframeCount = 0;
  let reducedMotion = false;
  const addState = (sel: string, style: CSSStyleDeclaration): void => {
    if (!/:hover|:focus/.test(sel)) return;
    for (const part of splitTopLevel(sel)) {
      const last = part.split(/\s*[>+~]\s*|\s+(?![^(]*\))/).pop() || "";
      const state = /:hover/.test(last) ? "hover" : /:focus/.test(last) ? "focus" : null;
      if (!state) continue; // a hover on some other element (".nav:hover .btn") isn't this element's own
      const base =
        part
          .replace(/:hover|:focus-visible|:focus-within|:focus/g, "")
          .replace(/::?(before|after|placeholder|marker|selection)\b/g, "")
          .trim() || "*";
      if (stateRules.length < 8000) stateRules.push({ base, style, state });
    }
  };
  // CSS nesting (Tailwind v4 writes `.hover\:x { &:hover { @media (hover: hover) { … } } }`)
  const nestSel = (sel: string, parent: string): string =>
    splitTopLevel(sel)
      .map((p) =>
        splitTopLevel(parent)
          .map((ps) => (p.includes("&") ? p.replace(/&/g, ps) : ps + " " + p))
          .join(", "),
      )
      .join(", ");
  function walkRules(list: CSSRuleList, depth: number, parentSel: string): void {
    for (const rule of Array.from(list)) {
      const r = rule as CSSRule & {
        selectorText?: string;
        style?: CSSStyleDeclaration;
        cssRules?: CSSRuleList;
        media?: MediaList;
      };
      const ctor = rule.constructor ? rule.constructor.name : "";
      if (ctor === "CSSKeyframesRule") {
        keyframeCount++;
        continue;
      }
      let sel = "";
      if (typeof r.selectorText === "string") sel = parentSel ? nestSel(r.selectorText, parentSel) : r.selectorText;
      else if (r.style && parentSel && !r.cssRules) sel = parentSel; // declarations nested in an @media inside a rule
      if (sel && r.style && r.style.length) addState(sel, r.style);
      if (r.cssRules && r.cssRules.length && depth < 6) {
        const mt = r.media ? r.media.mediaText : "";
        if (mt && /prefers-reduced-motion/.test(mt)) {
          reducedMotion = true;
          continue;
        }
        if (mt && !/hover/.test(mt) && typeof matchMedia === "function" && !matchMedia(mt).matches) continue;
        walkRules(r.cssRules, depth + 1, typeof r.selectorText === "string" ? sel : parentSel);
      }
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (rules) walkRules(rules, 0, "");
  }
  const STATE_PROPS = ["background-color", "color", "border-color", "border-top-color", "opacity", "transform", "translate", "scale", "box-shadow", "text-decoration-line", "filter", "background-image"];
  /** What an element's own :hover (or :focus) rules change, values resolved and colours as hex. */
  function stateOf(el: Element, state: "hover" | "focus"): Record<string, string> | undefined {
    const out: Record<string, string> = {};
    const cs = getComputedStyle(el);
    const resolve = (v: string): string =>
      v.replace(/var\((--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_m, name: string, fb?: string) => cs.getPropertyValue(name).trim() || (fb || "").trim());
    for (const rule of stateRules) {
      if (rule.state !== state) continue;
      let hit = false;
      try {
        hit = el.matches(rule.base);
      } catch {
        hit = false;
      }
      if (!hit) continue;
      for (const p of STATE_PROPS) {
        let v = rule.style.getPropertyValue(p);
        if (!v) continue;
        v = resolve(resolve(v)).trim(); // twice: a variable can point at another
        if (!v || /var\(/.test(v)) continue;
        out[p === "border-top-color" ? "border-color" : p] = shadowRgb(hexify(v));
      }
      const bg = rule.style.getPropertyValue("background");
      if (bg && !out["background-color"]) {
        const h = anyHex(resolve(resolve(bg)).trim());
        if (h) out["background-color"] = h;
      }
    }
    for (const [k, v] of Object.entries(out)) {
      const now =
        k === "background-color" ? anyHex(cs.backgroundColor) : k === "color" ? anyHex(cs.color) : k === "border-color" ? anyHex(cs.borderTopColor) : cs.getPropertyValue(k).trim();
      if (now && (now === v || anyHex(v) === now)) delete out[k]; // only what actually changes
    }
    return Object.keys(out).length ? out : undefined;
  }

  // ── what covers the page: each colour's visible painted area ──
  const rootHex = (htmlEl && bgOf.get(htmlEl)) || (bodyEl && bgOf.get(bodyEl)) || "#ffffff";
  const ownArea = new Map<Element, number>();
  const boxHex = new Map<Element, string>();
  for (const b of bgBoxes) {
    ownArea.set(b.el, b.area);
    boxHex.set(b.el, b.hex);
  }
  let rootArea = docW * docH;
  for (const b of bgBoxes) {
    let p = parentOf(b.el);
    while (p && !ownArea.has(p)) p = parentOf(p);
    if (p) ownArea.set(p, Math.max(0, (ownArea.get(p) || 0) - b.area));
    else rootArea -= b.area;
  }
  const areaBy = new Map<string, number>();
  areaBy.set(rootHex.slice(0, 7), Math.max(0, rootArea));
  for (const [el, a] of ownArea) bump(areaBy, boxHex.get(el) as string, a);
  const totalArea = docW * docH;
  let canvas = rootHex.slice(0, 7);
  let best = -1;
  for (const [hex, a] of areaBy) if (hex.length === 7 && a > best) {
    best = a;
    canvas = hex;
  }
  // a close call goes to the page's own colour (Deel: a white page whose black sections cover about as much, so the
  // answer changed from one read to the next, and the whole theme with it)
  const own = rootHex.slice(0, 7);
  if ((areaBy.get(own) || 0) >= best * 0.75) canvas = own;
  const lum = (hex: string): number => {
    const ch = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const behind = (el: Element): string => {
    let p: Element | null = parentOf(el);
    while (p) {
      const h = bgOf.get(p);
      if (h && h.length === 7) return h;
      p = parentOf(p);
    }
    return canvas;
  };

  // ── components: group look-alikes, keep the common looks ──
  const pxv = (v: string): string => {
    const n = parseFloat(v);
    return Number.isNaN(n) ? v : `${Math.round(n * 10) / 10}px`;
  };
  const radiusOf = (cs: CSSStyleDeclaration): string => {
    const v = cs.borderTopLeftRadius;
    return /^[\d.]+(e\+?\d+)?px$/i.test(v) && parseFloat(v) >= 999 ? "9999px" : v;
  };
  const paddingOf = (cs: CSSStyleDeclaration): string => {
    const t = pxv(cs.paddingTop), r = pxv(cs.paddingRight), b = pxv(cs.paddingBottom), l = pxv(cs.paddingLeft);
    return t === b && r === l ? (t === r ? t : `${t} ${r}`) : `${t} ${r} ${b} ${l}`;
  };
  const borderOf = (cs: CSSStyleDeclaration): string => {
    let first = "";
    let n = 0;
    let firstSide = "";
    for (const side of ["top", "right", "bottom", "left"]) {
      const st = cs.getPropertyValue(`border-${side}-style`);
      const wd = cs.getPropertyValue(`border-${side}-width`);
      if (st && st !== "none" && parseFloat(wd) > 0) {
        const hx = anyHex(cs.getPropertyValue(`border-${side}-color`));
        if (!hx) continue;
        n++;
        if (!first) {
          first = `${wd} ${st} ${hx}`;
          firstSide = side;
        }
      }
    }
    return n >= 3 ? first : n ? `${firstSide}: ${first}` : "";
  };
  function stylesOf(c: Cand, kind: ComponentSample["kind"]): Record<string, string> {
    const cs = c.cs;
    const tx = c.tx || cs;
    const s: Record<string, string> = {};
    const put = (k: string, v: string | null | undefined): void => {
      if (v && v !== "none" && v !== "normal" && v !== "auto" && v !== "0px") s[k] = v;
    };
    put("background", c.fill || anyHex(cs.backgroundColor) || "");
    if (cs.backgroundImage && cs.backgroundImage.includes("gradient(")) put("background-image", hexify(cs.backgroundImage).slice(0, 300));
    // (the browser's default blue on a linked card is nobody's text: the words inside have their own colours)
    // (nor on anything else that holds no words itself; words drawn with a gradient are see-through: its first colour)
    const clipped = /text/.test(tx.webkitBackgroundClip || tx.backgroundClip || "") && (tx.backgroundImage || "").includes("gradient(");
    const ink = (clipped && /#[0-9a-f]{6}\b/i.exec(hexify(tx.backgroundImage))?.[0]) || anyHex(tx.color) || "";
    if (!DEFAULT_LINK.test(ink) || kind === "link" || ownWords(c.el) || (c.tx && kind !== "card")) put("color", ink);
    put("border", borderOf(cs));
    put("border-radius", radiusOf(cs));
    if (kind !== "link") put("padding", paddingOf(cs));
    put("font-family", primaryFamily(tx.fontFamily));
    put("font-size", tx.fontSize);
    put("font-weight", String(normWeight(tx.fontWeight)));
    put("line-height", tx.lineHeight);
    if (tx.letterSpacing !== "normal" && parseFloat(tx.letterSpacing) !== 0) put("letter-spacing", tx.letterSpacing);
    if (tx.textTransform && tx.textTransform !== "none") put("text-transform", tx.textTransform);
    put("box-shadow", cleanShadow(cs.boxShadow));
    if (cs.backdropFilter && cs.backdropFilter !== "none") put("backdrop-filter", cs.backdropFilter);
    if (parseFloat(cs.opacity) < 1) put("opacity", cs.opacity);
    if (kind === "button" || kind === "input" || kind === "badge") put("height", `${Math.round(c.r.height)}px`);
    if (/flex|grid/.test(cs.display) && cs.columnGap && cs.columnGap !== "normal" && parseFloat(cs.columnGap) > 0) put("gap", pxv(cs.columnGap));
    if ((cs.transitionDuration || "0s").split(",").some((d) => ms(d) > 0)) put("transition", splitTopLevel(shadowRgb(cs.transition)).slice(0, 4).join(", "));
    if (kind === "nav" && (cs.position === "fixed" || cs.position === "sticky")) put("position", cs.position);
    if (kind === "link") put("text-decoration", cs.textDecorationLine);
    return s;
  }
  const look = (c: Cand): string =>
    [c.fill || anyHex(c.cs.backgroundColor), anyHex((c.tx || c.cs).color), borderOf(c.cs), radiusOf(c.cs), paddingOf(c.cs), (c.tx || c.cs).fontSize, (c.tx || c.cs).fontWeight, cleanShadow(c.cs.boxShadow)].join("|");
  function group(list: Cand[], kind: ComponentSample["kind"], max: number, keep?: (g: { count: number; c: Cand }) => boolean, sig?: (c: Cand) => string, first?: (g: { c: Cand; top: number }) => boolean): ComponentSample[] {
    const groups = new Map<string, { count: number; c: Cand; top: number }>();
    for (const c of list) {
      const k = sig ? sig(c) : kind === "link" ? [anyHex((c.tx || c.cs).color), c.cs.textDecorationLine].join("|") : look(c);
      const g = groups.get(k);
      const top = c.r.top + sy;
      if (g) {
        g.count++;
        g.top = Math.min(g.top, top);
      } else groups.set(k, { count: 1, c, top });
    }
    const sorted = Array.from(groups.values())
      .filter((g) => !keep || keep(g))
      .sort((a, b) => b.count - a.count);
    // the looks that mustn't be crowded out by commoner ones, then the commonest
    const must = first ? sorted.filter(first).slice(0, 4) : [];
    const rest = sorted.filter((g) => !must.includes(g)).slice(0, max - must.length);
    return sorted
      .filter((g) => must.includes(g) || rest.includes(g))
      .map((g) => {
        const el = g.c.el;
        const words = (el.tagName === "INPUT" ? (el as HTMLInputElement).value : el.textContent || "").trim().replace(/\s+/g, " ");
        const sample: ComponentSample = {
          kind,
          count: g.count,
          selector: selectorFor(el),
          width: Math.round(g.c.r.width),
          height: Math.round(g.c.r.height),
          styles: stylesOf(g.c, kind),
          onCanvas: behind(el),
          top: Math.max(0, Math.round(g.top)), // how far down the page the first one sits (the first screen matters)
        };
        if (words && (kind === "button" || kind === "badge") && words.length <= 40) sample.label = words;
        const hv = stateOf(el, "hover");
        if (hv) sample.hover = hv;
        if (kind === "input" || kind === "button") {
          const fc = stateOf(el, "focus");
          if (fc) sample.focus = fc;
        }
        if (kind === "input") {
          try {
            const ph = anyHex(getComputedStyle(el, "::placeholder").color);
            if (ph) sample.styles.placeholder = ph;
          } catch {
            /* no placeholder */
          }
        }
        return sample;
      });
  }
  const shows = (c: Cand): boolean => {
    const bg = anyHex(c.cs.backgroundColor);
    return (!!bg && bg !== behind(c.el)) || !!borderOf(c.cs) || !!cleanShadow(c.cs.boxShadow);
  };
  const components: ComponentSample[] = [
    ...group(cands.button.filter((c) => (c.el.textContent || (c.el as HTMLInputElement).value || "").trim()), "button", 10, undefined, undefined, (g) => {
      // a filled button on the first screen is usually the call to action, even if it's the only one (Pinecone, Together)
      const bg = g.c.fill || anyHex(g.c.cs.backgroundColor);
      return g.top < 900 && g.c.r.height >= 32 && g.c.r.width >= 60 && ((!!bg && bg.length === 7 && bg !== behind(g.c.el)) || shaded(g.c.cs)) && !/^skip\b/i.test((g.c.el.textContent || "").trim());
    }),
    ...group(cands.input, "input", 3),
    ...group(cands.card.filter(shows), "card", 4, (g) => g.count >= 2, (c) => [anyHex(c.cs.backgroundColor), borderOf(c.cs), radiusOf(c.cs), cleanShadow(c.cs.boxShadow)].join("|")),
    ...group(cands.badge.filter(shows), "badge", 4),
    ...group(cands.link, "link", 2),
  ];
  if (navCand) {
    const nav = navCand as Cand;
    const s = stylesOf(nav, "nav");
    s.height = `${Math.round(nav.r.height)}px`;
    const links = Array.from(nav.el.querySelectorAll("a"))
      .map((a) => ({ a, r: a.getBoundingClientRect(), cs: getComputedStyle(a) , tx: wordsOf(a, (a.textContent || "").trim()) }))
      .filter((x) => {
        const t = (x.a.textContent || "").trim();
        return t.length >= 2 && t.length <= 30 && x.r.width > 0 && x.r.height > 0 && !anyHex(x.cs.backgroundColor) && !borderOf(x.cs);
      });
    if (links.length) {
      // the commonest look: the first link is often the logo, its words hidden and its colour the browser's default blue
      const looks = new Map<string, { n: number; x: (typeof links)[number] }>();
      for (const x of links) {
        const c = x.tx || x.cs;
        const k = [anyHex(c.color), c.fontSize, c.fontWeight].join("|");
        const g = looks.get(k);
        if (g) g.n++;
        else looks.set(k, { n: 1, x });
      }
      const styled = Array.from(looks.entries()).filter(([k]) => !DEFAULT_LINK.test(k.split("|")[0]));
      const common = (styled.length ? styled : Array.from(looks.entries())).sort((a, b) => b[1].n - a[1].n)[0][1].x;
      const l = { ...common, cs: common.tx || common.cs };
      s["link-color"] = anyHex(l.cs.color) || "";
      s["link-font-size"] = l.cs.fontSize;
      s["link-font-weight"] = String(normWeight(l.cs.fontWeight));
      const gaps: number[] = [];
      for (let i = 1; i < links.length; i++) {
        const g = links[i].r.left - links[i - 1].r.right;
        if (Math.abs(links[i].r.top - links[i - 1].r.top) < 4 && g > 0 && g < 120) gaps.push(g);
      }
      gaps.sort((a, b) => a - b);
      if (gaps.length) s["link-gap"] = `${Math.round(gaps[Math.floor(gaps.length / 2)])}px`;
    }
    components.push({ kind: "nav", count: 1, selector: selectorFor(nav.el), width: Math.round(nav.r.width), height: Math.round(nav.r.height), styles: s, onCanvas: behind(nav.el) });
  }
  if (footerCand) {
    const f = footerCand as Cand;
    const s = stylesOf(f, "footer");
    for (const k of ["font-family", "font-weight", "line-height"]) delete s[k];
    components.push({ kind: "footer", count: 1, selector: selectorFor(f.el), width: Math.round(f.r.width), height: Math.round(f.r.height), styles: s, onCanvas: behind(f.el) });
  }
  for (const [, n] of smallMedia) if (n >= 4) img.logoRows++;

  // ── motion libraries ──
  const libraries: string[] = [];
  const g = window as unknown as Record<string, unknown>;
  if (g.gsap || g.TweenMax) libraries.push("GSAP");
  if (g.ScrollTrigger) libraries.push("GSAP ScrollTrigger");
  if (g.lenis || g.Lenis || htmlEl.classList.contains("lenis")) libraries.push("Lenis smooth scroll");
  if (g.LocomotiveScroll || document.querySelector("[data-scroll-container]")) libraries.push("Locomotive Scroll");
  if (document.querySelector("[data-framer-appear-id], [data-framer-name]")) libraries.push("Framer");
  if (htmlEl.getAttribute("data-wf-page") && document.querySelector("[data-w-id]")) libraries.push("Webflow interactions");
  if (document.querySelector("[data-aos]")) libraries.push("AOS (animate on scroll)");
  if (document.querySelector(".swiper, .swiper-container")) libraries.push("Swiper");
  if (document.querySelector(".splide")) libraries.push("Splide");
  if (g.lottie || g.bodymovin || document.querySelector("lottie-player, dotlottie-player, dotlottie-wc")) libraries.push("Lottie");
  if (g.THREE) libraries.push("Three.js");
  if (g.anime) libraries.push("Anime.js");
  const smoothScroll = getComputedStyle(htmlEl).scrollBehavior === "smooth" || libraries.some((l) => /Lenis|Locomotive/.test(l));

  // ── page facts ──
  const metaC = (n: string): string => {
    const m = document.querySelector(`meta[name="${n}"]`) as HTMLMetaElement | null;
    return m && m.content ? m.content.trim().slice(0, 300) : "";
  };
  const fontSources = new Set<string>();
  for (const f of fontFaces) {
    if (/fonts\.gstatic\.com/.test(f.src)) fontSources.add("Google Fonts");
    else if (/typekit/.test(f.src)) fontSources.add("Adobe Fonts");
    else if (f.src) fontSources.add("Self-hosted");
  }
  if (document.querySelector('link[href*="fonts.googleapis.com"]')) fontSources.add("Google Fonts");
  if (document.querySelector('link[href*="use.typekit.net"]')) fontSources.add("Adobe Fonts");
  const page: PageFacts = {
    canvas,
    theme: lum(canvas) < 0.3 ? "dark" : "light",
    viewport: { width: vw, height: vh },
    height: Math.round(docH),
    ...(htmlEl.lang ? { lang: htmlEl.lang } : {}),
    ...(metaC("description") ? { description: metaC("description") } : {}),
    ...(metaC("generator") ? { generator: metaC("generator").slice(0, 60) } : {}),
    ...(fontSources.size ? { fontSources: Array.from(fontSources) } : {}),
  };

  // ── assemble colors ───────────────────────────────────────────────────────────
  if (!colorMap.has(canvas)) colorMap.set(canvas, { count: 1, usedOn: { "background-color": 1 }, selectors: new Set(["html"]) });
  const colors = Array.from(colorMap.entries())
    .map(([value, acc]) => {
      const c: DesignTokens["colors"][number] = {
        value,
        cssVar: colorToVar[value] || null,
        count: acc.count,
        usedOn: acc.usedOn,
        sampleSelectors: Array.from(acc.selectors),
      };
      const a = areaBy.get(value);
      if (a && totalArea) c.area = Math.round((a / totalArea) * 10000) / 10000;
      const ch = textChars.get(value);
      if (ch) c.chars = ch;
      return c;
    })
    .sort((a, b) => b.count - a.count);

  // ── assemble typography ────────────────────────────────────────────────────────
  const top = (o: Record<string, number>): string => {
    let k = "";
    let n = -1;
    for (const [key, v] of Object.entries(o)) if (v > n) {
      n = v;
      k = key;
    }
    return k;
  };
  const families: FontFamilyToken[] = Array.from(familyMap.entries())
    .filter(([, acc]) => acc.count > 0)
    .map(([family, acc]): FontFamilyToken => {
      const sizes = Array.from(acc.sizes).sort((a, b) => sizePx(a) - sizePx(b));
      const weights = Array.from(acc.weights).sort((a, b) => a - b);
      const maxSize = sizes.length ? sizePx(sizes[sizes.length - 1]) : 0;
      const lc = family.toLowerCase();
      let likelyRole: "display" | "body" | "mono" | "ui";
      if (/mono|code|consol|menlo|courier/.test(lc)) likelyRole = "mono";
      else if (maxSize >= 28 && acc.count < 60) likelyRole = "display";
      else likelyRole = "body";
      const f: FontFamilyToken = { family, count: acc.count, weights, sizes, likelyRole };
      if (acc.chars) f.chars = acc.chars;
      if (acc.stack) f.stack = acc.stack.slice(0, 240);
      const feat = top(acc.features);
      if (feat) f.features = feat;
      return f;
    })
    .sort((a, b) => b.count - a.count);
  // promote the single highest-count non-mono family to body, others to ui
  let bodyAssigned = false;
  for (const f of families) {
    if (f.likelyRole === "mono") continue;
    if (!bodyAssigned) {
      f.likelyRole = "body";
      bodyAssigned = true;
    } else if (f.likelyRole === "body") {
      f.likelyRole = "ui";
    }
  }

  // the styles text is really set in (most characters first), then largest first
  const scale = Array.from(typeMap.values())
    .sort((a, b) => b.chars - a.chars || b.count - a.count)
    .slice(0, 80)
    .sort((a, b) => sizePx(b.size) - sizePx(a.size) || b.count - a.count)
    .map((t) => {
      const s: DesignTokens["typography"]["scale"][number] = { size: t.size, weight: t.weight, lineHeight: t.lineHeight, letterSpacing: t.letterSpacing, family: t.family, count: t.count };
      if (t.chars) {
        s.chars = t.chars;
        const tags: Record<string, number> = {};
        Object.entries(t.tags)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .forEach(([k, v]) => (tags[k] = v));
        s.tags = tags;
        const col = top(t.colors);
        if (col) s.color = col;
        const tf = top(t.transforms);
        if (tf && t.transforms[tf] >= t.chars / 2) s.transform = tf;
      }
      return s;
    });

  // ── assemble shadows ───────────────────────────────────────────────────────────
  const shadows = Array.from(shadowCounts.entries())
    .map(([raw, count]) => {
      const value = shadowRgb(raw);
      let opacity = 0;
      let blur = 0;
      let spread = 0;
      for (const layer of splitTopLevel(value)) {
        const cm = layer.match(COLOR_IN);
        const a = cm ? alphaOf(cm[0]) : 1;
        const noColor = layer.replace(COLOR_IN, "").replace(/inset/g, "").trim();
        const nums = (noColor.match(/-?[\d.]+px/g) || []).map((n) => parseFloat(n));
        if (!nums.some((n) => n !== 0) || a <= 0) continue; // an empty layer (Tailwind's ring placeholders)
        // offsetX offsetY blur spread: the layer that reads strongest speaks for the shadow
        if (a > opacity || (a === opacity && (nums[2] || 0) > blur)) {
          opacity = a;
          blur = nums.length >= 3 ? nums[2] : 0;
          spread = nums.length >= 4 ? nums[3] : 0;
        }
      }
      const sel = shadowSel.get(raw);
      return { value, blur, spread, opacity: Math.round(opacity * 1000) / 1000, count, ...(sel && sel.size ? { selectors: Array.from(sel) } : {}) };
    })
    .sort((a, b) => b.count - a.count);

  const radii = Array.from(radiusCounts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count);

  const spacing = Array.from(spacingCounts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count);

  return {
    meta: {
      url: location.href,
      title: document.title,
      siteName: (document.querySelector('meta[property="og:site_name"]')?.getAttribute("content") || "").trim().slice(0, 60) || undefined,
      extractedAt: new Date().toISOString(),
    },
    colors,
    cssVariables,
    typography: { families, scale, fontFaces },
    radii,
    shadows,
    spacing,
    assets: {
      fonts: toEntries(fontUrls),
      // external URLs first, then inline (data:) images
      images: [...toEntries(imageUrls), ...inlineImages],
      videos: toEntries(videoUrls),
      models: toEntries(modelUrls),
    },
    page,
    components,
    layout: {
      maxWidths: counted(maxWidths, 8),
      contentWidths: counted(contentWidths, 8),
      sectionPadding: counted(sectionPad, 10),
      gaps: counted(gapCounts, 12),
      columns: counted(columnCounts, 6),
      sections,
    },
    motion: {
      durations: counted(durations, 10),
      easings: counted(easings, 8),
      properties: counted(tprops, 10),
      animations: counted(animations, 10),
      keyframes: keyframeCount,
      libraries,
      smoothScroll,
      reducedMotion,
    },
    imagery: { ...img, radii: counted(imageRadii, 6) },
    gradients: counted(gradientCounts, 10),
    borders: counted(borderCounts, 12),
  };

  /** Shadows and transitions with any oklch()/lch() colour written as rgb()/rgba(), the way people write shadows. */
  function shadowRgb(v: string): string {
    return v.replace(COLOR_IN, (m) => {
      if (/^(rgba?\(|#)/i.test(m)) return m;
      const h = anyHex(m);
      if (!h) return m;
      const r = parseInt(h.slice(1, 3), 16), gg = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
      const a = h.length === 9 ? Math.round((parseInt(h.slice(7), 16) / 255) * 1000) / 1000 : 1;
      return a >= 1 ? `rgb(${r}, ${gg}, ${b})` : `rgba(${r}, ${gg}, ${b}, ${a})`;
    });
  }
  /** A box-shadow without its empty layers (transparent or all zero), or "" when nothing is left. */
  function cleanShadow(v: string): string {
    if (!v || v === "none") return "";
    return splitTopLevel(shadowRgb(v))
      .filter((l) => {
        const cm = l.match(COLOR_IN);
        const a = cm ? alphaOf(cm[0]) : 1;
        const nums = (l.replace(COLOR_IN, "").match(/-?[\d.]+px/g) || []).map((n) => parseFloat(n));
        return a > 0.001 && nums.some((n) => n !== 0);
      })
      .join(", ");
  }
}

/**
 * Scrolls through the page and back, so lazy sections, pictures and on-scroll reveals are on the page before it's
 * measured. Self-contained like extractDesignTokens (injected the same way). Returns where it ended (the start).
 */
export async function revealPage(maxPx = 24000): Promise<number> {
  const start = window.scrollY;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const H = () => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const step = Math.max(400, Math.round(window.innerHeight * 0.85));
  for (let y = 0; y < Math.min(H(), maxPx); y += step) {
    window.scrollTo(0, y);
    await wait(110);
  }
  window.scrollTo(0, start);
  await wait(500);
  try {
    await Promise.race([document.fonts.ready, wait(3000)]);
  } catch {
    /* fonts API missing */
  }
  return window.scrollY;
}
