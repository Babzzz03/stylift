// AI edits in Studio: what's sent (one part of the page, as plain data) and what comes back (style and text changes,
// checked here before anything is used). The server (web/ai.mjs) holds the AI service's key and counts credits.
// No DOM globals: the studio passes in how to read an element's style and box, so the node tests can too.
import { hex, parseColor } from "./brand";
import { ID_ATTR, layerName } from "./model";

export interface AiItem { id: string; tag: string; in?: string; name?: string; size?: [number, number]; css?: Record<string, string>; text?: string }
/** only "words": a part too big to send whole, sent as its words alone (its looks can't change in that edit) */
export interface AiPart { behind: string; colors: string[]; fonts: string[]; items: AiItem[]; only?: "words" }
export interface AiSize { items: number; chars: number; credits: number }
export interface AiChange { id: string; css?: Record<string, string>; text?: string }
export interface AiReply { note: string; changes: AiChange[] }
/** A part of the page, ready to send, and what's needed to put a reply back. */
export interface AiPlan {
  root: string;
  part: AiPart;
  /** listed items that hold text: how their words are kept (styled words, split words or plain) */
  texts: Map<string, TextKind>;
  /** copies that change with an item: hidden versions of its text (other screen sizes), repeats in a ticker */
  twins: Map<string, { id: string; css: boolean }[]>;
  /** an icon's shapes that have their own colour: a new fill or stroke for the icon goes to them too */
  paints: Map<string, { fill: string[]; stroke: string[] }>;
}
export type TextKind = "marked" | "split" | "plain";
export interface Look {
  style(el: Element): CSSStyleDeclaration;
  box(el: Element): { width: number; height: number };
}

/** The server's address: set at build time (VITE_STYLELIFT_API). A local test server can be set in Settings instead. */
export const AI_SERVER: string = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_STYLELIFT_API || "").trim().replace(/\/+$/, "");
export const LOCAL_SERVER = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
export const MAX_ITEMS = 300;
/** the most a part may weigh as sent (the server's biggest edit) */
export const MAX_CHARS = 90000;
export const MAX_ASK = 600;

// ── reading a part of the page ────────────────────────────────────────────────
const INLINE = /^(span|b|strong|i|em|u|s|small|mark|sub|sup|br|wbr|a|code|abbr|time|q|cite|dfn|kbd|var|data|bdi|bdo|label|img|svg|picture|font)$/;
const VOID = /^(br|wbr|img|svg|picture)$/;
const INHERITED: [string, string][] = [["color", "color"], ["font-family", "fontFamily"], ["font-size", "fontSize"], ["font-weight", "fontWeight"], ["font-style", "fontStyle"], ["line-height", "lineHeight"], ["letter-spacing", "letterSpacing"], ["text-align", "textAlign"], ["text-transform", "textTransform"]];
const isSvg = (el: Element) => el.namespaceURI === "http://www.w3.org/2000/svg";
const clean = (s: string) => s.replace(/\s+/g, " ");
const directText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && /\S/.test(n.nodeValue || ""));
const inlineOnly = (el: Element): boolean => Array.from(el.children).every((c) => INLINE.test(c.localName) && (isSvg(c) || VOID.test(c.localName) || inlineOnly(c)));

/** A colour as short as it can be written (hex; rgba() when it's see-through). */
export function shortColor(v: string): string {
  const c = parseColor(v);
  if (!c) return v;
  return c.a >= 0.995 ? hex(c.rgb) : `rgba(${c.rgb.join(", ")}, ${Math.round(c.a * 100) / 100})`;
}
const shortColors = (v: string) => v.replace(/rgba?\([^()]*\)/g, (m) => shortColor(m));

/** Words set one per box by an animation (split text): ≥ 3 boxes of the same kind, one word each, nothing between but line breaks. */
function splitWords(el: Element, look: Look): boolean {
  const kids = Array.from(el.children).filter((k) => k.localName !== "br");
  if (kids.length < 3 || directText(el) || !/^(h[1-6]|p|div|span|blockquote|li)$/.test(el.localName)) return false;
  const tag = kids[0].localName;
  if (!/^(span|div)$/.test(tag)) return false;
  return kids.every((k) => {
    const t = (k.textContent || "").trim();
    return k.localName === tag && t && !/\s/.test(t) && inlineOnly(k) && /inline/.test(look.style(k).display);
  });
}
/** How an element's words are kept, or null when it doesn't hold words of its own. */
export function textKind(el: Element, look?: Look): TextKind | null {
  if (isSvg(el) || !(el.textContent || "").trim()) return null;
  if (look && splitWords(el, look)) return "split";
  if (!directText(el) || !inlineOnly(el)) return null;
  return el.children.length ? "marked" : "plain";
}

/**
 * An element's words with its styled words numbered: `Pay like <1>a local</1>.` Line breaks and icons are `<2/>`.
 * The numbers follow the page order, so they're the same in every copy of the page.
 */
export function markedText(el: Element): string {
  let n = 0;
  const walk = (node: Node): string =>
    Array.from(node.childNodes)
      .map((c) => {
        if (c.nodeType === 3) return clean(c.nodeValue || "");
        if (c.nodeType !== 1) return "";
        const k = ++n;
        const e = c as Element;
        if (VOID.test(e.localName) || isSvg(e)) return `<${k}/>`;
        const inner = walk(e);
        return inner.trim() ? `<${k}>${inner}</${k}>` : `<${k}/>`;
      })
      .join("");
  return walk(el).trim();
}
const atomsOf = (el: Element): Element[] => {
  const out: Element[] = [];
  const walk = (node: Element) => {
    for (const c of Array.from(node.children)) {
      out.push(c);
      if (!VOID.test(c.localName) && !isSvg(c)) walk(c);
    }
  };
  walk(el);
  return out;
};
/** The words alone, as someone would read them. */
export const plainText = (marked: string) => clean(marked.replace(/<\/?\d+\/?>/g, " ")).trim();

/**
 * Put new words in, keeping the element's styled words (numbered as in markedText). Only text is ever written:
 * whatever the reply says, it can't add markup. Icons the reply left out stay where they were; line breaks may go.
 * `nextId` numbers boxes made for split words (the same numbers in every copy of the page).
 */
export function setWords(el: Element, kind: TextKind, words: string, nextId: () => number): void {
  const d = el.ownerDocument;
  const before = plainText(markedText(el));
  const after = plainText(words);
  if (kind === "split") {
    const kids = Array.from(el.children).filter((k) => k.localName !== "br");
    const gap = Array.from(el.childNodes).find((n) => n.nodeType === 3)?.nodeValue ?? " ";
    // a line break stays after the same number of words (a heading set on two lines keeps them)
    const breaks = new Map<number, Element>();
    let seen = 0;
    for (const k of Array.from(el.children)) if (k.localName === "br") breaks.set(seen, k); else seen++;
    const parts = after.split(" ").filter(Boolean);
    const made: Node[] = [];
    parts.forEach((w, i) => {
      const box = kids[Math.min(i, kids.length - 1)].cloneNode(false) as Element;
      box.textContent = w;
      box.removeAttribute(ID_ATTR);
      box.setAttribute(ID_ATTR, String(nextId()));
      const br = breaks.get(i);
      if (br && i) made.push(br);
      if (i) made.push(d.createTextNode(gap || " "));
      made.push(box);
    });
    el.replaceChildren(...made);
  } else if (kind === "plain") el.textContent = after;
  else {
    const atoms = atomsOf(el);
    const used = new Set<number>();
    const root = { k: 0, kids: [] as (string | { k: number; kids: unknown[] })[] };
    const stack = [root];
    const re = /<(\d+)\/>|<(\d+)>|<\/(\d+)>/g;
    let at = 0;
    let m: RegExpExecArray | null;
    const text = (s: string) => s && stack[stack.length - 1].kids.push(s);
    while ((m = re.exec(words))) {
      text(words.slice(at, m.index));
      at = re.lastIndex;
      const k = Number(m[1] || m[2] || m[3]);
      if (!atoms[k - 1]) continue; // a number it was never given: dropped, its words kept
      if (m[1] || m[2]) {
        if (used.has(k)) continue;
        used.add(k);
        const node = { k, kids: [] as unknown[] };
        stack[stack.length - 1].kids.push(node as { k: number; kids: unknown[] });
        if (m[2]) stack.push(node as typeof root);
      } else if (stack.length > 1 && stack[stack.length - 1].k === k) stack.pop();
    }
    text(words.slice(at));
    const build = (kids: unknown[]): Node[] =>
      kids.map((c) => {
        if (typeof c === "string") return d.createTextNode(c);
        const { k, kids: inner } = c as { k: number; kids: unknown[] };
        const atom = atoms[k - 1];
        if (VOID.test(atom.localName) || isSvg(atom) || !(atom.textContent || "").trim()) return atom.cloneNode(true);
        const box = atom.cloneNode(false) as Element;
        box.append(...build(inner));
        return box;
      });
    const nodes = build(root.kids);
    // an icon it left out stays where it was: at the start if it came first, else at the end
    atoms.forEach((a, i) => {
      if (used.has(i + 1) || a.parentElement !== el || !(VOID.test(a.localName) || isSvg(a)) || a.localName === "br" || a.localName === "wbr") return;
      const first = !Array.from(el.childNodes).slice(0, Array.from(el.childNodes).indexOf(a)).some((n) => (n.textContent || "").trim());
      if (first) nodes.unshift(a.cloneNode(true), d.createTextNode(" "));
      else nodes.push(d.createTextNode(" "), a.cloneNode(true));
    });
    el.replaceChildren(...nodes);
    // spaces at the ends: as the page had them (a reply often adds or drops one)
    const first = el.firstChild, last = el.lastChild;
    if (first?.nodeType === 3) first.nodeValue = (first.nodeValue || "").replace(/^\s+/, "");
    if (last?.nodeType === 3) last.nodeValue = (last.nodeValue || "").replace(/\s+$/, "");
  }
  // a label that read the old words (split text often has one) reads the new ones
  const label = el.getAttribute("aria-label");
  if (label !== null && clean(label).trim() === before) el.setAttribute("aria-label", after);
}

/** An element's own look: what it sets itself, not what it takes from the element it sits in. */
function ownCss(el: Element, cs: CSSStyleDeclaration, up: CSSStyleDeclaration | null): Record<string, string> {
  const out: Record<string, string> = {};
  const get = (k: string) => ((cs as unknown as Record<string, string>)[k] || "") as string;
  for (const [name, k] of INHERITED) {
    const v = get(k);
    if (!v || (up && ((up as unknown as Record<string, string>)[k] || "") === v)) continue;
    out[name] = name === "color" ? shortColor(v) : name === "font-family" ? v.split(",")[0].replace(/["']/g, "").trim() : v;
  }
  const bg = parseColor(cs.backgroundColor);
  if (bg && bg.a > 0.02) out["background-color"] = shortColor(cs.backgroundColor);
  if (cs.backgroundImage && cs.backgroundImage !== "none") out["background-image"] = /url\(/.test(cs.backgroundImage) ? "a picture" : shortColors(cs.backgroundImage).slice(0, 240);
  if (/text/.test(cs.webkitBackgroundClip || "")) out["background-clip"] = "text";
  const fill = cs.webkitTextFillColor;
  if (fill && parseColor(fill) && shortColor(fill) !== shortColor(cs.color)) out["-webkit-text-fill-color"] = shortColor(fill);
  const bw = parseFloat(cs.borderTopWidth) || 0;
  if (bw > 0 && cs.borderTopStyle !== "none" && cs.borderTopWidth === cs.borderBottomWidth && cs.borderLeftWidth === cs.borderTopWidth) out.border = `${cs.borderTopWidth} ${cs.borderTopStyle} ${shortColor(cs.borderTopColor)}`;
  else if ((parseFloat(cs.borderBottomWidth) || 0) > 0 && cs.borderBottomStyle !== "none") out["border-bottom"] = `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${shortColor(cs.borderBottomColor)}`;
  if (cs.borderRadius && !/^0(px)?$/.test(cs.borderRadius)) out["border-radius"] = cs.borderRadius;
  if (cs.padding && !/^(0px ?)+$/.test(cs.padding)) out.padding = cs.padding;
  if (/flex|grid/.test(cs.display)) {
    out.display = cs.display;
    if (/column/.test(cs.flexDirection) && /flex/.test(cs.display)) out["flex-direction"] = cs.flexDirection;
    if (cs.gap && !/^(normal|0px)( (normal|0px))?$/.test(cs.gap)) out.gap = cs.gap;
  }
  if (cs.boxShadow && cs.boxShadow !== "none") out["box-shadow"] = shortColors(cs.boxShadow).slice(0, 200);
  if (cs.opacity && Number(cs.opacity) < 0.995) out.opacity = cs.opacity;
  if (isSvg(el)) {
    for (const k of ["fill", "stroke"] as const) if (cs[k] && cs[k] !== "none" && parseColor(cs[k])) out[k] = shortColor(cs[k]);
  }
  return out;
}

/**
 * One part of the page (the element `root` and what's in it, as shown on one artboard) as items to send.
 * Hidden things aren't sent; hidden copies of the same words are kept as twins and change with them.
 * Returns null when there's more than one edit can take. With `words`, only the words are listed (no looks, no
 * boxes or icons), so a whole page fits: for rewording it all.
 */
export function describePart(root: Element, look: Look, page: { colors: string[]; fonts: string[] }, words = false): AiPlan | null {
  const items: AiItem[] = [];
  const texts = new Map<string, TextKind>();
  const twins = new Map<string, { id: string; css: boolean }[]>();
  const paints = new Map<string, { fill: string[]; stroke: string[] }>();
  const byWords = new Map<string, string>(); // tag + words → the item that has them
  const hiddenWords: { id: string; key: string }[] = [];
  let full = false;
  const shown = (el: Element, cs: CSSStyleDeclaration) => {
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const b = look.box(el);
    return b.width > 0 && b.height > 0;
  };
  const collectHidden = (el: Element) => {
    for (const e of [el, ...Array.from(el.querySelectorAll(`[${ID_ATTR}]`))]) {
      const id = e.getAttribute(ID_ATTR);
      if (id && textKind(e)) hiddenWords.push({ id, key: e.localName + ":" + plainText(markedText(e)) });
    }
  };
  /** An icon's shapes that paint with their own colour (the one most of them use): a new fill or stroke goes to them. */
  const iconPaints = (svg: Element, it: AiItem) => {
    const shapes = Array.from(svg.querySelectorAll(`[${ID_ATTR}]`)).filter((s) => !/^(g|defs|clippath|mask|lineargradient|radialgradient|stop|symbol)$/i.test(s.localName));
    const p = { fill: [] as string[], stroke: [] as string[] };
    for (const k of ["fill", "stroke"] as const) {
      const count = new Map<string, string[]>();
      for (const s of shapes) {
        const v = look.style(s)[k];
        if (v && v !== "none" && parseColor(v)) count.set(shortColor(v), [...(count.get(shortColor(v)) || []), s.getAttribute(ID_ATTR)!]);
      }
      const top = [...count].sort((a, b) => b[1].length - a[1].length)[0];
      if (top) {
        p[k] = top[1];
        (it.css ||= {})[k] = top[0];
      }
    }
    if (p.fill.length || p.stroke.length) paints.set(it.id, p);
  };
  const walk = (el: Element, up: CSSStyleDeclaration | null, upId: string | undefined, quiet: boolean) => {
    if (full) return;
    const id = el.getAttribute(ID_ATTR);
    const cs = look.style(el);
    if (!id) return;
    // a box that's only there for its children (display: contents, like the root of a Framer page) has no size of
    // its own: what's in it is what's shown
    if (cs.display === "contents" && !isSvg(el)) {
      const echo = quiet || el.getAttribute("aria-hidden") === "true";
      for (const c of Array.from(el.children)) walk(c, cs, upId, echo);
      return;
    }
    if (!shown(el, cs)) {
      if (cs.display === "none" || cs.visibility === "hidden") collectHidden(el);
      return;
    }
    const kind = textKind(el, look);
    const said = kind ? (kind === "split" ? plainText(markedText(el)) : markedText(el)) : "";
    const key = kind ? el.localName + ":" + plainText(said) : "";
    const echo = quiet || el.getAttribute("aria-hidden") === "true";
    // a repeat that's only there for show (a ticker's second copy) changes with the first, look and all
    if (echo && key && byWords.has(key)) {
      const first = byWords.get(key)!;
      twins.set(first, [...(twins.get(first) || []), { id, css: true }]);
      return;
    }
    const css = words ? {} : ownCss(el, cs, up);
    const svg = isSvg(el);
    const keep = words ? !!kind : el === root || kind || Object.keys(css).length || svg;
    if (keep) {
      if (items.length >= MAX_ITEMS) { full = true; return; }
      const it: AiItem = { id, tag: el.localName };
      if (upId && !words) it.in = upId;
      const named = layerName(el);
      if (!kind && named && named.toLowerCase() !== el.localName) it.name = named.slice(0, 60);
      const b = look.box(el);
      it.size = [Math.round(b.width), Math.round(b.height)];
      if (Object.keys(css).length) it.css = css;
      if (kind) {
        it.text = said;
        texts.set(id, kind);
        if (!byWords.has(key)) byWords.set(key, id);
      }
      items.push(it);
      if (svg) iconPaints(el, it);
      // an icon in among the words (a button's arrow) is an item of its own too, so it can take a new colour
      if (kind && kind !== "split" && !words) {
        for (const s of Array.from(el.querySelectorAll("svg"))) {
          const sid = s.getAttribute(ID_ATTR);
          const scs = look.style(s);
          if (!sid || !shown(s, scs) || items.length >= MAX_ITEMS) continue;
          const b2 = look.box(s);
          const icon: AiItem = { id: sid, tag: "svg", in: id, size: [Math.round(b2.width), Math.round(b2.height)] };
          const own = ownCss(s, scs, cs);
          if (Object.keys(own).length) icon.css = own;
          items.push(icon);
          iconPaints(s, icon);
        }
      }
    }
    if (kind || svg) return; // its words (or shapes) are part of it
    for (const c of Array.from(el.children)) walk(c, cs, keep ? id : upId, echo);
  };
  walk(root, null, undefined, false);
  if (full || (words && !items.length)) return null;
  for (const h of hiddenWords) {
    const first = byWords.get(h.key);
    if (first && first !== h.id) twins.set(first, [...(twins.get(first) || []), { id: h.id, css: false }]);
  }
  // the colour behind it all: the first solid background on the way up
  let behind = "#ffffff";
  for (let e: Element | null = root; e; e = e.parentElement) {
    const c = parseColor(look.style(e).backgroundColor);
    if (c && c.a > 0.5) { behind = hex(c.rgb); break; }
  }
  const part: AiPart = { behind, colors: page.colors.slice(0, 12), fonts: page.fonts.slice(0, 6), items, ...(words ? { only: "words" as const } : {}) };
  if (JSON.stringify(part).length > MAX_CHARS) return null;
  return { root: root.getAttribute(ID_ATTR) || "", part, texts, twins, paints };
}

/** What an edit of this part costs, by the server's price list (null: too big for one edit). */
export function priceOf(part: AiPart, sizes: AiSize[]): AiSize | null {
  const chars = JSON.stringify(part).length;
  return sizes.find((s) => part.items.length <= s.items && chars <= s.chars) || null;
}

// ── checking the reply ────────────────────────────────────────────────────────
/** What the AI may change: how things look, never what they do or where they point. */
const ALLOWED = new Set([
  "color", "background-color", "background-image", "border", "border-color", "border-width", "border-style", "border-radius",
  "border-top", "border-right", "border-bottom", "border-left", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "box-shadow", "text-shadow", "outline-color", "fill", "stroke", "opacity", "-webkit-text-fill-color", "accent-color",
  "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "line-height", "text-align", "text-transform", "text-decoration", "text-decoration-color",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "gap", "row-gap", "column-gap", "width", "min-width", "max-width", "height", "min-height", "max-height",
  "justify-content", "align-items", "align-content", "flex-direction", "flex-wrap", "grid-template-columns", "display",
  "filter", "backdrop-filter", "aspect-ratio", "object-fit",
]);
const DISPLAYS = /^(none|block|flex|grid|inline|inline-block|inline-flex)$/;
const GRADIENTS = /^(none|(?:(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\)\s*,?\s*)+)$/i;
/** Never: addresses, other files, script-ish things, escapes, or anything that could end the rule early. */
const UNSAFE = /url\s*\(|image-set|-image\s*\(|\bimage\s*\(|cross-fade|element\s*\(|expression|javascript:|\bvar\s*\(|\battr\s*\(|\benv\s*\(|@|[;{}<>\\"'`]|\/\*/i;
/** The style changes that may be used, in Studio's own names (camelCase). Anything else is left out. */
export function safeCss(css: Record<string, string> | undefined, supports: (prop: string, value: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawK, rawV] of Object.entries(css || {})) {
    const k = rawK.trim().toLowerCase();
    const v = String(rawV).replace(/!\s*important/gi, "").trim();
    if (!ALLOWED.has(k) || !v || v.length > 240 || UNSAFE.test(v)) continue;
    if (k === "display" && !DISPLAYS.test(v)) continue;
    if (k === "background-image" && !GRADIENTS.test(v)) continue;
    if (!supports(k, v)) continue;
    out[k.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())] = v;
  }
  return out;
}
/** The words that may be used: plain text with the numbered marks, nothing else; null when there's nothing left. */
export function safeWords(text: string | undefined): string | null {
  if (typeof text !== "string") return null;
  const t = text.replace(/<(?!\/?\d+\/?>)[^>]*>/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 4000);
  return plainText(t) ? t : null;
}
