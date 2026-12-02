// Brand Kit: what a page really looks like. Laid out off screen at desktop size (no scripts), it says how much each
// colour shows, which fonts do the headings and the text, how readable every piece of text is, and where the logo is.
import { contrast, findLogos, firstFamily, keyOf, pageColors, parseColor, worstContrast, type Color, type LogoSpot, type RGB } from "./brand";
import { ID_ATTR } from "./model";

export interface MeasuredText {
  id: string;
  ratio: number; // contrast with what's behind it, where that's lowest
  need: number; // 3 for large text, else 4.5 (WCAG AA)
  grounds: RGB[]; // the colours behind it (several for a gradient)
  ink: RGB; // its own colour, as it looks there
  size: number;
  heading: boolean; // in an h1 to h4
}
export interface PageLook {
  weights: Map<string, number>;
  text: string;
  background: string;
  /** family (lower case) → its name as written, and how much heading and body text it sets */
  fonts: Map<string, { name: string; head: number; body: number }>;
  texts: MeasuredText[];
  logos: LogoSpot[];
  chars: Set<number>;
  plain: { ground: boolean; ink: boolean }; // see BrandPage
}
const SETTLED = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition:none!important}`;
const WIDTH = 1440;
const LIMIT = 8000; // elements looked at per page

/** Colours in a computed background-image (its gradients). null when there's a picture: its colour is unknown. */
function gradientColors(image: string): Color[] | null {
  if (!image || image === "none") return [];
  if (/url\(/i.test(image)) return null;
  return (image.match(/(?:rgba?|hsla?|oklch|oklab|color)\([^()]*\)|#[0-9a-f]{3,8}/gi) || []).map(parseColor).filter((c): c is Color => !!c);
}
const over = (top: Color, under: RGB): RGB => top.rgb.map((v, i) => Math.round(v * top.a + under[i] * (1 - top.a))) as RGB;

/** Lay out a page (its HTML as text, with Studio's layer ids) and look at it. */
export async function lookAt(html: string, url = ""): Promise<PageLook> {
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", "allow-same-origin"); // no scripts
  f.setAttribute("aria-hidden", "true");
  f.tabIndex = -1;
  f.style.cssText = `position:fixed;left:-${WIDTH * 3}px;top:0;width:${WIDTH}px;height:900px;border:0;opacity:0;pointer-events:none`;
  const loaded = new Promise<void>((done) => {
    f.addEventListener("load", () => done(), { once: true });
    setTimeout(done, 12000); // a picture that never loads doesn't hold it up
  });
  f.srcdoc = html.replace(/<\/head\s*>/i, `<style data-sl-editor>${SETTLED}</style>$&`);
  document.body.appendChild(f);
  try {
    await loaded;
    const d = f.contentDocument!;
    await Promise.race([d.fonts?.ready, new Promise((r) => setTimeout(r, 1500))]);
    return read(d, html, url);
  } finally {
    f.remove();
  }
}

/** Look at a page that's already laid out (an artboard), without loading it again. */
export const lookAtDocument = (d: Document): PageLook => read(d, "", "");

function read(d: Document, html: string, url: string): PageLook {
  const win = d.defaultView!;
  const weights = new Map<string, number>();
  const add = (c: Color | null, w: number) => {
    if (c && c.a > 0.05 && w > 0) weights.set(keyOf(c.rgb), (weights.get(keyOf(c.rgb)) || 0) + w * c.a);
  };
  // every colour the page uses counts a little, even in a menu that's closed or a hover
  for (const [k, n] of pageColors(html)) weights.set(k, Math.min(n, 20) * 0.02);

  const grounds = new Map<Element, RGB[] | null>();
  /** The darkest and the lightest of some colours. */
  const ends = (list: RGB[]): RGB[] => {
    const s = [...list].sort((a, b) => contrast(a, [0, 0, 0]) - contrast(b, [0, 0, 0]));
    return s.length > 2 ? [s[0], s[s.length - 1]] : s;
  };
  /** The colours behind an element's content (null: there's a picture behind it). */
  const groundOf = (el: Element | null): RGB[] | null => {
    if (!el) return [[255, 255, 255]];
    const known = grounds.get(el);
    if (known !== undefined) return known;
    const cs = win.getComputedStyle(el);
    const grad = gradientColors(cs.backgroundImage);
    const color = parseColor(cs.backgroundColor);
    let out: RGB[] | null;
    if (grad === null) out = null;
    else {
      const under = color && color.a >= 0.98 ? [color.rgb] : groundOf(el.parentElement);
      out = under && color && color.a > 0.02 && color.a < 0.98 ? under.map((u) => over(color, u)) : under;
      const paint = /text/.test(cs.webkitBackgroundClip || "") ? [] : grad;
      if (paint.length && paint.every((c) => c.a > 0.9)) out = ends(paint.map((c) => c.rgb));
      else if (paint.length && out) out = ends(out.flatMap((u) => [u, ...paint.map((c) => over(c, u))]));
    }
    grounds.set(el, out);
    return out;
  };

  const inks = new Map<string, number>();
  const wide = new Map<string, number>();
  const fonts: PageLook["fonts"] = new Map();
  const texts: MeasuredText[] = [];
  const chars = new Set<number>();
  const pageH = Math.max(900, d.documentElement.scrollHeight);
  const all = d.body ? Array.from(d.body.querySelectorAll<HTMLElement>("*")).slice(0, LIMIT) : [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = win.getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    const area = Math.min(r.width, WIDTH) * Math.min(r.height, pageH);
    const paint = Math.min(area / 1000, 600);
    if (el.namespaceURI === "http://www.w3.org/2000/svg") {
      if (el.localName !== "svg" && el.localName !== "g") {
        add(parseColor(cs.fill), paint / 2);
        add(parseColor(cs.stroke), Math.min(paint / 6, 5));
      }
      continue;
    }
    const bg = parseColor(cs.backgroundColor);
    add(bg, paint);
    for (const c of gradientColors(cs.backgroundImage) || []) add(c, paint / 3);
    if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none") add(parseColor(cs.borderTopColor), Math.min((r.width + r.height) / 200, 8));
    if (bg && bg.a > 0.95 && r.width >= WIDTH * 0.8) wide.set(keyOf(bg.rgb), (wide.get(keyOf(bg.rgb)) || 0) + area);

    let words = "";
    for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) words += n.nodeValue;
    words = words.trim();
    if (!words) continue;
    for (const ch of words) chars.add(ch.codePointAt(0)!);
    const size = parseFloat(cs.fontSize) || 16;
    const ink = parseColor(cs.webkitTextFillColor || cs.color) || parseColor(cs.color);
    const inkWeight = (words.length * size) / 24;
    add(ink, inkWeight / 4);
    const heading = !!el.closest("h1, h2, h3, h4");
    const name = firstFamily(cs.fontFamily);
    const fam = fonts.get(name.toLowerCase()) || { name, head: 0, body: 0 };
    fam[heading || size >= 30 ? "head" : "body"] += inkWeight;
    fonts.set(name.toLowerCase(), fam);
    // text painted with a gradient (or see-through) has no one colour to measure
    if (!ink || ink.a < 0.15 || /text/.test(cs.webkitBackgroundClip || "")) continue;
    if (ink.a > 0.5) inks.set(keyOf(ink.rgb), (inks.get(keyOf(ink.rgb)) || 0) + inkWeight);
    const id = el.getAttribute(ID_ATTR);
    const ground = groundOf(el);
    if (!id || !ground) continue;
    const large = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight) >= 700);
    const ratio = ink.a > 0.98 ? worstContrast(ink.rgb, ground) : Math.min(...ground.map((g) => contrast(over(ink, g), g)));
    texts.push({ id, ratio, need: large ? 3 : 4.5, grounds: ground, ink: ink.a > 0.98 ? ink.rgb : over(ink, ground[0]), size, heading });
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0];
  const widest = top(wide);
  // the ground: a wrapper painted over most of the page, else the body's own colour
  const body = (() => {
    for (const el of [d.body, d.documentElement]) {
      const c = el && parseColor(win.getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.5) return keyOf(c.rgb);
    }
    return "255,255,255";
  })();
  const background = widest && widest[1] > WIDTH * pageH * 0.5 ? widest[0] : body;
  // the main ink: of the colours that set a fair share of the words, the strongest (small print is often grey,
  // and there can be more of it than anything else)
  const most = top(inks)?.[1] || 0;
  const ground = background.split(",").map(Number) as RGB;
  const strength = (k: string) => contrast(k.split(",").map(Number) as RGB, ground);
  const text = [...inks].filter(([, w]) => w >= most * 0.2).map(([k]) => k).sort((a, b) => strength(b) - strength(a))[0] || "0,0,0";
  for (const k of [text, background]) weights.set(k, (weights.get(k) || 0) + 1);
  if (d.body) weights.set(body, (weights.get(body) || 0) + Math.min((WIDTH * pageH) / 1000, 600));

  const logos: LogoSpot[] = [];
  for (const el of findLogos(d, url)) {
    const pic = /^(img|svg|picture)$/.test(el.localName) ? el : el.querySelector("img, svg");
    const h = (pic || el).getBoundingClientRect().height || el.getBoundingClientRect().height;
    const ground = groundOf(el.parentElement);
    if (h > 4) logos.push({ id: el.getAttribute(ID_ATTR)!, h: Math.round(Math.max(18, Math.min(72, h))), dark: !!ground && worstContrast([255, 255, 255], ground) > worstContrast([0, 0, 0], ground) });
  }
  const bare = (el: Element | null) => !el || ((parseColor(win.getComputedStyle(el).backgroundColor)?.a ?? 0) < 0.02 && win.getComputedStyle(el).backgroundImage === "none");
  const plain = { ground: bare(d.documentElement) && bare(d.body), ink: win.getComputedStyle(d.documentElement).color === "rgb(0, 0, 0)" };
  if (plain.ink) weights.set("0,0,0", (weights.get("0,0,0") || 0) + 0.02);
  return { weights, text, background, fonts, texts, logos, chars, plain };
}

/** Text the new look made hard to read: it read well enough before (or at least better), and doesn't now. */
export function harderToRead(before: PageLook, after: PageLook): MeasuredText[] {
  const was = new Map(before.texts.map((t) => [t.id, t.ratio]));
  return after.texts.filter((t) => t.ratio < t.need - 0.05 && t.ratio < (was.get(t.id) ?? 21) - 0.3);
}
