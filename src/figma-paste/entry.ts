// Copy to Figma, the part that runs inside the page: the page as it is drawn, turned into what Figma reads when you
// paste (its own clipboard format, so no plugin is needed), with the open-source converter @figit/dom-to-figma (MIT).
// Built on its own by scripts/build-figma-paste.mjs into public/figma-paste.js; the extension runs that file in the
// copy's preview tab (panel/figma-export.ts → copyToFigma) and then calls window.__slFigmaPaste.
//
// Fonts: text is laid out with the font files the page itself loads (its @font-face rules, the export's own files),
// and only when the page has none for a family, the free Google Fonts library through fontsource (Inter stands in
// for families it doesn't have; Figma still gets the family's real name and uses it if it is installed).
import { createFigmaConverter, createFontsourceLoader, type ConvertResult, type FontFile, type FontLoader } from "@figit/dom-to-figma";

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

function makeFontLoader(fromPage: Set<string>, fromLibrary: Set<string>): FontLoader {
  const faces = pageFaces();
  const library = createFontsourceLoader({ fallbackFamily: "Inter" });
  const files = new Map<string, Promise<ArrayBuffer | null>>();
  const get = (url: string) => {
    if (!files.has(url))
      files.set(
        url,
        fetch(url)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null),
      );
    return files.get(url)!;
  };
  return async (req): Promise<FontFile> => {
    const name = req.family.toLowerCase();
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
  const s: PasteStats = { layers: 0, texts: 0, pictures: 0, vectors: 0, autoLayout: 0, bytes: result.bytes.length, width, height, fontsFromPage: [...fromPage], fontsFromLibrary: [...fromLibrary], fontsSwapped: [] };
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
async function figmaFamily(stack: string, faces: Face[]): Promise<string> {
  const parts = stack.split(",").map((x) => unquote(x)).filter(Boolean);
  if (parts.length && SYSTEM.has(parts[0].toLowerCase())) return byKind(stack);
  for (const n of parts) {
    const low = n.toLowerCase();
    if (GENERIC.has(low) || /fallback/i.test(n)) continue;
    if (COMMON.has(low)) return n;
    const g = await googleFamily(n);
    if (g) return g;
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

let last: ConvertResult | null = null;

declare global {
  interface Window {
    __slFigmaPaste?: {
      convert(opts: { name: string; width?: number }): Promise<PasteStats>;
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
    const figma = createFigmaConverter({ fontLoader: makeFontLoader(fromPage, fromLibrary) });
    last = await figma.convert({ element: document.body, width: w, height: h, name });
    return { ...stats(last, w, h, fromPage, fromLibrary), fontsSwapped: swapped };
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
