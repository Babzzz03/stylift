// Copy to Figma, the part that runs inside the page: the page as it is drawn, turned into what Figma reads when you
// paste (its own clipboard format, so no plugin is needed), with the open-source converter @figit/dom-to-figma (MIT).
// Built on its own by scripts/build-figma-paste.mjs into public/figma-paste.js; the extension runs that file in the
// copy's preview tab (panel/figma-export.ts → copyToFigma) and then calls window.__slFigmaPaste.
//
// Fonts: text is laid out with the font files the page itself loads (its @font-face rules, the export's own files),
// and only when the page has none for a family, the free Google Fonts library through fontsource (Inter stands in
// for families it doesn't have; Figma still gets the family's real name and uses it if it is installed).
//
// Pictures: the converter draws boxes, text, <img> and SVG shapes, and leaves out what the browser paints by itself:
// embedded pages (iframe), videos, canvases (WebGL heroes), CSS background pictures, ::before/::after decorations and
// SVGs drawn with <use>, <image> or <text>. Those parts are photographed in the copy's tab (findShots → shoot → slice
// → give, driven by the extension with the debugger: everything else hidden) and each picture becomes its layer's fill.
import { createFigmaConverter, createFontsourceLoader, type ConvertResult, type FontFile, type FontLoader, type ImageLoader, type defaultClassify } from "@figit/dom-to-figma";
import { composeClipboardHtml, encodeFigmaData, toClipboardItem } from "@figit/fig-kiwi";
import { create as openFont } from "fontkit";

interface Face {
  family: string;
  min: number;
  max: number;
  italic: boolean;
  urls: string[];
}
export interface PasteStats {
  layers: number;
  texts: number;
  pictures: number;
  vectors: number;
  autoLayout: number;
  bytes: number;
  width: number;
  height: number;
  fontsFromPage: string[];
  fontsFromLibrary: string[];
  /** fonts Figma wouldn't have, and what the paste names instead: [as on the page, in Figma] */
  fontsSwapped: [string, string][];
  /** parts the converter can't draw, given to Figma as pictures */
  shots: number;
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "");
const weightOf = (w: string) => (w === "bold" ? 700 : w === "normal" || !w ? 400 : Number(w) || 400);

/** Every @font-face the page's style sheets declare (inside @media, @supports, @layer and @import too). */
function pageFaces(): Face[] {
  const out: Face[] = [];
  const visit = (rules: CSSRuleList | undefined, base: string, depth: number) => {
    if (!rules || depth > 6) return;
    for (const r of Array.from(rules)) {
      if (r instanceof CSSFontFaceRule) {
        const st = r.style;
        const family = unquote(st.getPropertyValue("font-family"));
        const [a, b] = st.getPropertyValue("font-weight").trim().split(/\s+/).map(weightOf);
        const italic = /italic|oblique/.test(st.getPropertyValue("font-style"));
        const urls: string[] = [];
        for (const m of st.getPropertyValue("src").matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) {
          try {
            urls.push(new URL(m[2], base).href);
          } catch {
            /* a broken address: skip it */
          }
        }
        if (family && urls.length) out.push({ family, min: a || 400, max: b || a || 400, italic, urls });
      } else if (r instanceof CSSImportRule) {
        try {
          visit(r.styleSheet?.cssRules, r.styleSheet?.href || base, depth + 1);
        } catch {
          /* another site's sheet: unreadable */
        }
      } else if ("cssRules" in r) {
        visit((r as CSSGroupingRule).cssRules, base, depth + 1);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      visit(sheet.cssRules, sheet.href || location.href, 0);
    } catch {
      /* another site's sheet: unreadable */
    }
  }
  return out;
}

const fontFiles = new Map<string, Promise<ArrayBuffer | null>>();
const getFontFile = (url: string) => {
  if (!fontFiles.has(url))
    fontFiles.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null),
    );
  return fontFiles.get(url)!;
};
/** a name Figma shows for a font the page loads, its own family name as the file gives it → the page's name for it */
const aliases = new Map<string, string>();

function makeFontLoader(fromPage: Set<string>, fromLibrary: Set<string>): FontLoader {
  const faces = pageFaces();
  const library = createFontsourceLoader({ fallbackFamily: "Inter" });
  const get = getFontFile;
  return async (req): Promise<FontFile> => {
    const name = aliases.get(req.family.toLowerCase()) || req.family.toLowerCase();
    const mine = faces.filter((f) => f.family.toLowerCase() === name);
    if (mine.length) {
      const miss = (f: Face) => (f.italic === req.italic ? 0 : 1000) + (req.weight < f.min ? f.min - req.weight : req.weight > f.max ? req.weight - f.max : 0);
      mine.sort((x, y) => miss(x) - miss(y));
      for (const f of mine)
        for (const url of f.urls) {
          const bytes = await get(url);
          if (bytes && bytes.byteLength > 100) {
            fromPage.add(req.family);
            return { bytes, resolvedWeight: Math.min(f.max, Math.max(f.min, req.weight)), resolvedItalic: f.italic };
          }
        }
    }
    fromLibrary.add(req.family);
    return library(req);
  };
}

function stats(result: ConvertResult, width: number, height: number, fromPage: Set<string>, fromLibrary: Set<string>): PasteStats {
  const s: PasteStats = { layers: 0, texts: 0, pictures: 0, vectors: 0, autoLayout: 0, bytes: result.bytes.length, width, height, fontsFromPage: [...fromPage], fontsFromLibrary: [...fromLibrary], fontsSwapped: [], shots: 0 };
  for (const n of result.document.nodeChanges as unknown as Array<Record<string, unknown>>) {
    const type = String(n.type || "");
    if (type === "DOCUMENT" || type === "CANVAS") continue;
    s.layers++;
    if (type === "TEXT") s.texts++;
    if (type === "VECTOR") s.vectors++;
    if (n.stackMode === "HORIZONTAL" || n.stackMode === "VERTICAL") s.autoLayout++;
    const fills = (n.fillPaints || []) as Array<{ type?: string }>;
    if (fills.some((p) => p.type === "IMAGE")) s.pictures++;
  }
  return s;
}

// ── font names Figma can use ──
// The converter names each text's font by the FIRST family in its CSS font-family, as written. Many sites start that
// list with the system font's keywords (-apple-system, system-ui, ui-sans-serif…) or with a site's own nickname for a
// font (Next.js "__Inter_d65c78", "geistNumbers"): Figma has no font by those names and shows the text as missing.
// So before converting, each text gets a family Figma has: a Google font (Figma has them all, checked against
// fontsource), a font every Mac and PC has, or a font the page itself loads (the designer may own it); system keywords
// become Inter (sans), Noto Serif or Roboto Mono.
const SYSTEM = new Set(["-apple-system", "blinkmacsystemfont", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded"]);
const GENERIC = new Set([...SYSTEM, "serif", "sans-serif", "monospace", "cursive", "fantasy", "emoji", "math", "fangsong", "inherit", "initial", "unset",
  "apple color emoji", "segoe ui emoji", "segoe ui symbol", "noto color emoji"]);
const COMMON = new Set(["arial", "helvetica", "helvetica neue", "georgia", "times new roman", "times", "verdana", "tahoma", "trebuchet ms", "courier new"]);
const googleCache = new Map<string, Promise<string | null>>();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
function googleFamily(name: string): Promise<string | null> {
  const id = slug(name);
  if (!id) return Promise.resolve(null);
  if (!googleCache.has(id))
    googleCache.set(
      id,
      fetch(`https://api.fontsource.org/v1/fonts/${id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { type?: string; family?: string } | null) => (d && d.type === "google" && d.family ? String(d.family) : null))
        .catch(() => null),
    );
  return googleCache.get(id)!;
}
/** "__Inter_d65c78" → "Inter", "geistNumbers" → "geist Numbers", "my_font" → "my font" */
const spelled = (n: string) => n.replace(/^_+/, "").replace(/_[0-9a-f]{5,}$/i, "").replace(/_+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
function byKind(stack: string): string {
  const s = stack.toLowerCase();
  if (/monospace/.test(s)) return "Roboto Mono";
  if (/(^|,)\s*(ui-)?serif\s*(,|$)/.test(s)) return "Noto Serif";
  return "Inter";
}
/** The family name inside the font file the page loads for `family` (its typographic family, "PP Neue Montreal" where
 *  the page calls it "Ppneuemontreal"): the name the font has when it is installed, so the one Figma looks for. */
const realNames = new Map<string, Promise<string | null>>();
function realFamily(family: string, faces: Face[]): Promise<string | null> {
  const key = family.toLowerCase();
  if (!realNames.has(key))
    realNames.set(
      key,
      (async () => {
        for (const f of faces.filter((x) => x.family.toLowerCase() === key))
          for (const url of f.urls) {
            const bytes = await getFontFile(url);
            if (!bytes || bytes.byteLength < 100) continue;
            try {
              const font = openFont(new Uint8Array(bytes)) as unknown as { getName(k: string): string | null; familyName: string | null };
              const name = String(font.getName("preferredFamily") || font.familyName || "").replace(/\s+/g, " ").trim();
              // (a real name: letters, not a subsetting tool's "font" or a hash)
              if (name.length >= 2 && name.length <= 64 && /^[\p{L}\p{N} &'.+-]+$/u.test(name) && /[a-z]{2}/i.test(name) && !/^(web)?font$|^[0-9a-f-]{8,}$/i.test(name)) return name;
            } catch {
              /* not a font file fontkit reads */
            }
            // (a file whose names were wiped, as some sites do: its file's own name, when it spells the page's name)
            return fromFileName(url, family);
          }
        return null;
      })(),
    );
  return realNames.get(key)!;
}
/** "…/63cdbd56993f007a925cb11c_PPNeueMontreal-Book.woff2" for the page's "Ppneuemontreal" → "PP Neue Montreal" */
const STYLE_WORD = /[-_ ]?(?:thin|hairline|extra ?light|ultra ?light|light|book|regular|normal|roman|medium|semi ?bold|demi ?bold|extra ?bold|ultra ?bold|bold|black|heavy|italic|oblique|variable|vf|var|wght|\d{3})$/i;
function fromFileName(url: string, family: string): string | null {
  let base = "";
  try {
    base = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  } catch {
    return null;
  }
  base = base.replace(/\.(woff2?|ttf|otf|eot)$/i, "").replace(/^[0-9a-f]{12,}[_-]/i, "");
  for (let i = 0; i < 4 && STYLE_WORD.test(base); i++) base = base.replace(STYLE_WORD, "");
  const name = base.replace(/[-_]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").trim();
  const letters = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  return name.length >= 2 && letters(name) === letters(family) && name !== family ? name : null;
}
async function figmaFamily(stack: string, faces: Face[]): Promise<string> {
  const parts = stack.split(",").map((x) => unquote(x)).filter(Boolean);
  if (parts.length && SYSTEM.has(parts[0].toLowerCase())) return byKind(stack);
  for (const n of parts) {
    const low = n.toLowerCase();
    if (GENERIC.has(low) || /fallback/i.test(n)) continue;
    if (COMMON.has(low)) return n;
    const g = await googleFamily(n);
    if (g) return g;
    if (faces.some((f) => f.family.toLowerCase() === low)) {
      // a font the page loads: by the name inside its file (a Google font by that name, or the font as installed)
      const real = await realFamily(n, faces);
      if (real && real.toLowerCase() !== low) {
        const g2 = await googleFamily(real);
        if (g2) return g2;
        aliases.set(real.toLowerCase(), low);
        return real;
      }
    }
    const w = spelled(n);
    if (w !== n) {
      // a nickname: the Google font it stands for, by its words or its first word, else the next font in the list
      const g2 = (await googleFamily(w)) || (w.includes(" ") ? await googleFamily(w.split(" ")[0]) : null);
      if (g2) return g2;
      continue;
    }
    if (faces.some((f) => f.family.toLowerCase() === low)) return n;
  }
  return byKind(stack);
}
async function figmaFonts(root: Element): Promise<[string, string][]> {
  const faces = pageFaces();
  const byStack = new Map<string, Element[]>();
  for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
    const ff = getComputedStyle(el).fontFamily;
    if (!ff) continue;
    const list = byStack.get(ff);
    if (list) list.push(el);
    else byStack.set(ff, [el]);
  }
  const swaps: [string, string][] = [];
  for (const [stack, els] of byStack) {
    const first = unquote(stack.split(",")[0] || "");
    const chosen = await figmaFamily(stack, faces);
    if (chosen === first) continue;
    if (!swaps.some(([a, b]) => a === first && b === chosen)) swaps.push([first, chosen]);
    for (const el of els) (el as HTMLElement).style?.setProperty("font-family", `"${chosen}", ${stack}`, "important");
  }
  return swaps;
}

// ── pictures at the size they're shown ──
// Figma takes PNG, JPEG and GIF. The converter turns any other picture (the WebP and AVIF most sites serve) into a PNG at
// its full size: one photo shown 250 px wide became 3.6 MB, a page 28 MB on the clipboard. So each picture is kept at
// no more than twice the size it's shown at (as the .zip export does), a photo with nothing see-through as a JPEG.
const FIGMA_TYPES = /^image\/(png|jpe?g|gif)$/i;
const FIGMA_MAX = 4096;
async function encode(cv: HTMLCanvasElement, see: boolean): Promise<{ bytes: ArrayBuffer; mimeType: string } | null> {
  const type = see ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((done) => cv.toBlob(done, type, 0.88));
  return blob ? { bytes: await blob.arrayBuffer(), mimeType: type } : null;
}
/** anything see-through in it (looked at small: a corner or an edge left out shows as less than full) */
function seeThrough(src: CanvasImageSource, w: number, h: number): boolean {
  const k = Math.min(1, 96 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return true;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}
const imageLoader: ImageLoader = async ({ src, element }) => {
  const img = element as HTMLImageElement;
  const r = await fetch(img.currentSrc || src);
  if (!r.ok) throw new Error(`picture ${r.status}: ${src}`);
  const blob = await r.blob();
  const shown = img.getBoundingClientRect();
  const as = { bytes: await blob.arrayBuffer(), mimeType: blob.type };
  if (blob.type === "image/gif") return as; // (it may move)
  let pic: CanvasImageSource, nw: number, nh: number;
  const svg = /svg/.test(blob.type);
  try {
    if (svg) {
      // (a drawing: made crisp at twice the size it's shown)
      const url = URL.createObjectURL(blob);
      const el = new Image();
      el.src = url;
      await el.decode().finally(() => setTimeout(() => URL.revokeObjectURL(url), 1000));
      pic = el;
      nw = Math.max(shown.width, 1) * 2;
      nh = Math.max(shown.height, 1) * 2;
    } else {
      const bmp = await createImageBitmap(blob);
      pic = bmp;
      nw = bmp.width;
      nh = bmp.height;
    }
  } catch {
    return as; // (the converter tries it its own way)
  }
  const need = Math.max(shown.width ? (2 * shown.width) / nw : 1, shown.height ? (2 * shown.height) / nh : 1);
  const scale = svg ? Math.min(1, FIGMA_MAX / nw, FIGMA_MAX / nh) : Math.min(1, FIGMA_MAX / nw, FIGMA_MAX / nh, Math.max(need, 64 / Math.max(nw, nh)));
  if (!svg && FIGMA_TYPES.test(blob.type) && scale > 0.9) return as;
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(nw * scale));
  cv.height = Math.max(1, Math.round(nh * scale));
  const ctx = cv.getContext("2d");
  if (!ctx) return as;
  ctx.drawImage(pic, 0, 0, cv.width, cv.height);
  const out = await encode(cv, blob.type === "image/jpeg" ? false : seeThrough(cv, cv.width, cv.height));
  return out && (out.bytes.byteLength < as.bytes.byteLength || !FIGMA_TYPES.test(blob.type)) ? out : as;
};

// ── parts the converter can't draw: photographed, then given to their layers as picture fills ──
type ShotKind = "media" | "paint";
interface Shot {
  el: Element;
  kind: ShotKind;
  /** its picture (PNG, or JPEG when nothing in it is see-through) */
  pic?: Uint8Array;
}
export interface ShotBox {
  i: number;
  w: number;
  h: number;
  /** device pixels per CSS pixel to photograph it at (small parts sharper) */
  scale: number;
}
export interface ShotSlice {
  /** what to photograph, in page coordinates (Page.captureScreenshot's clip) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** where it goes in the part's picture, in CSS pixels from the part's top left */
  ex: number;
  ey: number;
}
let shots: Shot[] = [];
const MAX_SHOTS = 80;
/** taller parts are photographed down to here (a whole-page background would be a huge picture) */
const MAX_SHOT_H = 6000;
const MEDIA = new Set(["iframe", "video", "canvas", "embed", "object"]);
const CLEAR = /^(transparent|rgba\(0, 0, 0, 0\))$/;
const frames = (n: number) => new Promise<void>((done) => { const step = () => (n-- <= 0 ? done() : requestAnimationFrame(step)); step(); });

/** what the converter would miss on this element: all of it (media), or what it paints itself (paint) */
function missed(el: Element): ShotKind | null {
  const tag = el.localName;
  if (MEDIA.has(tag)) return "media";
  if (tag === "svg") return el.querySelector("use, image, text, foreignObject") ? "media" : null;
  if (el instanceof SVGElement || tag === "img" || el === document.body || el === document.documentElement) return null;
  const s = getComputedStyle(el);
  if (/url\(/.test(s.backgroundImage)) return "paint";
  for (const p of ["::before", "::after"]) {
    const ps = getComputedStyle(el, p);
    if (!ps.content || ps.content === "none" || ps.content === "normal" || ps.display === "none" || ps.visibility === "hidden" || ps.opacity === "0") continue;
    const box = parseFloat(ps.width) > 0.5 && parseFloat(ps.height) > 0.5;
    const words = /^(["']).+\1$/.test(ps.content) && ps.content.length > 2;
    const picture = /url\(/.test(ps.content) || ps.backgroundImage !== "none";
    const fill = !CLEAR.test(ps.backgroundColor);
    const border = (["Top", "Right", "Bottom", "Left"] as const).some((k) => parseFloat(ps[`border${k}Width`]) > 0 && !CLEAR.test(ps[`border${k}Color`]));
    if (words || (box && (picture || fill || border || ps.boxShadow !== "none"))) return "paint";
  }
  return null;
}
function seen(el: Element): boolean {
  let o = 1;
  for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.display === "none") return false;
    o *= Number(s.opacity);
  }
  return o > 0.02 && getComputedStyle(el).visibility !== "hidden";
}
/** the converter's path for an element under the root it converts (its trace's domPath) */
function domPath(el: Element, root: Element): string {
  if (el === root) return ":scope";
  const parent = el.parentElement;
  if (!parent) return "";
  return `${domPath(parent, root)} > ${el.localName}:nth-child(${Array.from(parent.children).indexOf(el) + 1})`;
}
async function sha1(bytes: Uint8Array): Promise<number[]> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", bytes as Uint8Array<ArrayBuffer>)));
}
const b64bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The pictures as the layers' fills (in place of the colours and gradients the converter gave them: the picture has
 *  them too), then the paste encoded again. */
async function addPictures(result: ConvertResult, root: Element): Promise<{ result: ConvertResult; count: number }> {
  const doc = result.document as unknown as { nodeChanges: Array<Record<string, any>>; blobs: Array<{ bytes: number[] | Uint8Array }> };
  const byPath = new Map((result.trace?.entries || []).map((e) => [e.domPath, e]));
  const byGuid = new Map(doc.nodeChanges.map((n) => [`${n.guid?.sessionID}:${n.guid?.localID}`, n]));
  let count = 0;
  for (const s of shots) {
    if (!s.pic) continue;
    const entry = byPath.get(domPath(s.el, root));
    // (a part the converter made text or a vector keeps its own look: a picture fill would paint its letters or lines)
    if (!entry || !(entry.kind === "frame" || entry.kind === "image" || entry.kind === "group")) continue;
    const node = byGuid.get(`${entry.guid.sessionID}:${entry.guid.localID}`);
    if (!node) continue;
    const dataBlob = doc.blobs.length;
    doc.blobs.push({ bytes: Array.from(s.pic) });
    node.fillPaints = [{ type: "IMAGE", opacity: 1, visible: true, blendMode: "NORMAL", transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }, image: { hash: await sha1(s.pic), dataBlob }, imageScaleMode: "STRETCH" }];
    count++;
  }
  // (a font's names with control characters in them, as a font with wiped names can have: the paste format ends its
  // words at a zero byte, so one would cut off everything after it)
  let cleaned = false;
  for (const n of doc.nodeChanges)
    for (const k of ["family", "style", "postscript"])
      if (typeof n.fontName?.[k] === "string" && /[\u0000-\u001f]/.test(n.fontName[k])) {
        n.fontName[k] = n.fontName[k].replace(/[\u0000-\u001f]/g, "");
        cleaned = true;
      }
  if (!count && !cleaned) return { result, count };
  const encoded = encodeFigmaData(result.document);
  return {
    count,
    result: { ...result, bytes: encoded.figBytes, base64: encoded.base64, toClipboardItem: () => toClipboardItem(composeClipboardHtml(encoded.base64)), toClipboardHtml: () => composeClipboardHtml(encoded.base64) },
  };
}

let last: ConvertResult | null = null;

declare global {
  interface Window {
    __slFigmaPaste?: {
      convert(opts: { name: string; width?: number }): Promise<PasteStats>;
      findShots(): ShotBox[];
      shoot(i: number): Promise<boolean>;
      slice(i: number, from: number): Promise<ShotSlice | null>;
      give(i: number, parts: { ex: number; ey: number; data: string }[], scale: number): Promise<boolean>;
      write(): Promise<boolean>;
      html(): string;
    };
  }
}

window.__slFigmaPaste = {
  /** The whole page at the width it is shown, as one Figma frame named `name`. */
  async convert({ name, width }) {
    const fromPage = new Set<string>(), fromLibrary = new Set<string>();
    const w = Math.round(width || innerWidth);
    const h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, innerHeight);
    const swapped = await figmaFonts(document.body);
    // (what's inside a photographed part is in its picture: the converter leaves it out)
    const inside = new Set<Element>(), boxes = new Set<Element>();
    for (const s of shots) {
      if (!s.pic) continue;
      if (s.kind === "media") for (const d of Array.from(s.el.querySelectorAll("*"))) inside.add(d);
      else boxes.add(s.el);
    }
    // (a box holding only words would become a text layer, with nowhere for its picture: it stays a frame, its words inside)
    const classify = (el: Element, kind: ReturnType<typeof defaultClassify>) => (inside.has(el) ? "skip" : kind === "text" && boxes.has(el) ? "frame" : kind);
    const figma = createFigmaConverter({ fontLoader: makeFontLoader(fromPage, fromLibrary), imageLoader, trace: shots.some((s) => s.pic), classify });
    last = await figma.convert({ element: document.body, width: w, height: h, name });
    const pictured = await addPictures(last, document.body);
    last = pictured.result;
    return { ...stats(last, w, h, fromPage, fromLibrary), fontsSwapped: swapped, shots: pictured.count };
  },
  /** The parts to photograph (media first, then the biggest): call before convert, at the top of the page. */
  findShots() {
    const found: { el: Element; kind: ShotKind; area: number }[] = [];
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      const kind = missed(el);
      if (!kind) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6 || r.right <= 0 || r.left >= innerWidth || r.bottom + scrollY <= 0 || !seen(el)) continue;
      found.push({ el, kind, area: r.width * r.height });
    }
    found.sort((a, b) => (a.kind === b.kind ? b.area - a.area : a.kind === "media" ? -1 : 1));
    shots = found.slice(0, MAX_SHOTS).map(({ el, kind }) => ({ el, kind }));
    return shots.map((s, i) => {
      const r = s.el.getBoundingClientRect();
      const w = Math.min(r.width, innerWidth), h = Math.min(r.height, MAX_SHOT_H);
      return { i, w, h, scale: w * h < 250000 ? 2 : 1 };
    });
  },
  /** Only part i shows (all of it, or only what it paints itself: its children and words hidden); -1: all again. */
  async shoot(i) {
    let st = document.getElementById("sl-shot-style");
    document.querySelectorAll("[data-sl-shot-now]").forEach((e) => e.removeAttribute("data-sl-shot-now"));
    if (i < 0 || !shots[i]) {
      st?.remove();
      scrollTo(0, 0);
      await frames(2);
      return true;
    }
    const { el, kind } = shots[i];
    if (!st) {
      st = document.createElement("style");
      st.id = "sl-shot-style";
      document.documentElement.appendChild(st);
    }
    const ink = (p: string) => getComputedStyle(el, p).color;
    el.setAttribute("data-sl-shot-now", "");
    // (opacity 1 on every element: Figma applies each layer's own opacity again; the converter draws borders and shadows)
    // (inside an SVG nothing is hidden by name: the copies a <use> draws inherit from it, and a rule can't reach in to
    // show them again)
    // (and no scrollbar: scrolling to the part shows it, and it would be in the picture; hidden only where it floats over
    // the page, as on a Mac, so the page keeps its width)
    const floats = innerWidth === document.documentElement.clientWidth;
    st.textContent = `html, body, body *:not(svg *), *::before, *::after { visibility: hidden !important; transition: none !important; }
      * { opacity: 1 !important; }
      html, body { background: transparent !important; }
      ${floats ? "html, body { scrollbar-width: none !important; } html::-webkit-scrollbar, body::-webkit-scrollbar { display: none !important; }" : ""}
      [data-sl-shot-now] { visibility: visible !important; border-color: transparent !important; box-shadow: none !important; outline: none !important; }
      ${kind === "media" ? `[data-sl-shot-now] * { visibility: visible !important; }`
        : `[data-sl-shot-now] { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }
      [data-sl-shot-now]::before { visibility: visible !important; color: ${ink("::before")} !important; -webkit-text-fill-color: ${ink("::before")} !important; }
      [data-sl-shot-now]::after { visibility: visible !important; color: ${ink("::after")} !important; -webkit-text-fill-color: ${ink("::after")} !important; }`}`;
    await frames(2);
    return true;
  },
  /** Scroll part i's next slice (from `from` CSS px down the part) into view: what to photograph, or null when done. */
  async slice(i, from) {
    const el = shots[i]?.el;
    if (!el) return null;
    let r = el.getBoundingClientRect();
    scrollTo(0, Math.max(0, r.top + scrollY + from));
    await frames(2);
    r = el.getBoundingClientRect();
    const top = Math.max(0, r.top + from), bottom = Math.min(innerHeight, r.bottom, r.top + MAX_SHOT_H);
    const left = Math.max(0, r.left), right = Math.min(document.documentElement.clientWidth || innerWidth, r.right);
    if (bottom - top < 1 || right - left < 1) return null;
    return { x: left + scrollX, y: top + scrollY, w: right - left, h: bottom - top, ex: left - r.left, ey: top - r.top };
  },
  /** Part i's picture, from its slices (PNG, base64). */
  async give(i, parts, scale) {
    const s = shots[i];
    if (!s || !parts.length) return false;
    try {
      if (parts.length === 1 && parts[0].ex === 0 && parts[0].ey === 0 && parts[0].data.length < 200000) {
        s.pic = b64bytes(parts[0].data);
        return true;
      }
      const tiles = await Promise.all(parts.map(async (p) => ({ p, bmp: await createImageBitmap(new Blob([b64bytes(p.data) as Uint8Array<ArrayBuffer>], { type: "image/png" })) })));
      const w = Math.max(...tiles.map(({ p, bmp }) => p.ex * scale + bmp.width)), h = Math.max(...tiles.map(({ p, bmp }) => p.ey * scale + bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(w);
      cv.height = Math.round(h);
      const ctx = cv.getContext("2d");
      if (!ctx) return false;
      for (const { p, bmp } of tiles) ctx.drawImage(bmp, Math.round(p.ex * scale), Math.round(p.ey * scale));
      // (a big picture with nothing see-through, a video or a page: as a JPEG, many times smaller)
      const out = await encode(cv, seeThrough(cv, cv.width, cv.height));
      if (!out) return false;
      s.pic = new Uint8Array(out.bytes);
      return true;
    } catch {
      return false;
    }
  },
  /** Put it on the clipboard (the page must be focused and the call made with a user gesture). */
  async write() {
    if (!last) return false;
    try {
      await navigator.clipboard.write([last.toClipboardItem()]);
      return true;
    } catch {
      return false;
    }
  },
  /** The text Figma reads on paste, for writing to the clipboard somewhere else. */
  html() {
    return last ? last.toClipboardHtml() : "";
  },
};
