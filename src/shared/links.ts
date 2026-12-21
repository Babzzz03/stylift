// Links on a captured page, and where each one goes. A capture keeps every link as the site wrote it ("/about",
// "pricing.html", a full address), with a <base> that points at the original site, so a link that still says "/about"
// goes back to that site in Preview and in the React and Next.js exports (made absolute there, so it keeps working).
//
// A link set in Studio (its Link field, or the Links tool) carries LINK_MARK, and every export writes it exactly as it
// reads: "/about" stays a path on whatever site hosts the export, a full address stays a full address. In a whole-site
// export a set link that leads to one of the captured pages points at that page's file instead. The mark is taken off
// in the export.

export const LINK_MARK = "data-sl-link";

/** Where a link goes, as the Links tool groups them. */
export type LinkGroup =
  | "original" // back to the site it was captured from
  | "own" // a path you set: a page on the site that hosts the export
  | "pages" // one of this whole-site project's own pages
  | "other" // another site
  | "page" // somewhere on this page (#section), an email or a phone number
  | "empty"; // no address yet (no href, "#" or javascript:)
export type LinkKind = "button" | "image" | "link";

export interface LinkInfo {
  el: Element;
  /** the layer id in Studio's document (data-sl-id), when it has one */
  id: string | null;
  href: string;
  /** the full address it resolves to, when it's a web address */
  abs: string | null;
  group: LinkGroup;
  kind: LinkKind;
  label: string;
  set: boolean;
}

/** What to turn links that go back to the original site into. */
export type Retarget = { to: "path" } | { to: "domain"; origin: string } | { to: "hash" } | { to: "original" };

const ABSOLUTE = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
export const isAbsolute = (href: string) => ABSOLUTE.test(href.trim());
const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** The address a document's relative links resolve against: its <base>, else the page's own address. */
export function baseOf(doc: Document, pageUrl: string): string {
  const b = doc.querySelector("base[href]")?.getAttribute("href") || "";
  try {
    return new URL(b || pageUrl, pageUrl).href;
  } catch {
    return pageUrl;
  }
}

function resolve(href: string, base: string): URL | null {
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch {
    return null;
  }
}

/** The same page, give or take a trailing slash, index.html, .html, www. or the #part (as the site exports match pages). */
export function samePage(a: string, b: string): boolean {
  try {
    const n = (s: string) => {
      const u = new URL(s);
      return bare(u.host) + u.pathname.replace(/\/index\.html?$/i, "/").replace(/\/+$/, "").replace(/\.html?$/i, "");
    };
    return n(a) === n(b);
  } catch {
    return false;
  }
}

/** Which group a link belongs to. `pages` are a whole-site project's page addresses (empty for one page). */
export function groupOf(href: string | null, set: boolean, base: string, original: string, pages: string[] = []): LinkGroup {
  const h = (href ?? "").trim();
  if (!h || h === "#" || /^javascript:/i.test(h)) return "empty";
  if (h.startsWith("#") || /^(mailto|tel|sms):/i.test(h)) return "page";
  const u = resolve(h, base);
  if (set && !isAbsolute(h)) return u && pages.some((p) => samePage(p, u.href)) ? "pages" : "own";
  if (!u) return "other";
  if (pages.some((p) => samePage(p, u.href))) return "pages";
  let host = "";
  try {
    host = new URL(original).host;
  } catch {
    /* no original address */
  }
  return host && bare(u.host) === bare(host) ? "original" : "other";
}

/** What a link says, for a list: its words, else its accessible name, else what's in it. */
function labelOf(a: Element): { label: string; kind: LinkKind } {
  const words = (a.textContent || "").replace(/\s+/g, " ").trim();
  const named = a.getAttribute("aria-label") || a.getAttribute("title") || a.querySelector("img[alt]")?.getAttribute("alt") || a.querySelector("svg title")?.textContent || "";
  const pic = !!a.querySelector("img, svg, picture, video");
  const cls = `${a.getAttribute("class") || ""} ${a.getAttribute("data-name") || ""} ${a.getAttribute("role") || ""}`;
  const kind: LinkKind = /\b(btn|button|cta)/i.test(cls) ? "button" : pic && !words ? "image" : "link";
  const label = (words || named.trim() || (pic ? "Picture link" : "Link")).slice(0, 80);
  return { label, kind };
}

/** Every link on the page, in page order. */
export function readLinks(doc: Document, pageUrl: string, original: string, pages: string[] = []): LinkInfo[] {
  const base = baseOf(doc, pageUrl);
  return Array.from(doc.body?.querySelectorAll("a") || []).map((el) => {
    const href = el.getAttribute("href");
    const set = el.hasAttribute(LINK_MARK);
    const u = href && !/^(#|mailto:|tel:|sms:|javascript:)/i.test(href.trim()) ? resolve(href, base) : null;
    return { el, id: el.getAttribute("data-sl-id"), href: href ?? "", abs: u?.href ?? null, group: groupOf(href, set, base, original, pages), set, ...labelOf(el) };
  });
}

/** A full address as a path on your own site: https://old.site/about?x#team → /about?x#team. */
export const pathOf = (abs: string) => {
  const u = new URL(abs);
  return u.pathname + u.search + u.hash;
};

/** The new address for one link, or null to leave it. */
export function retarget(link: Pick<LinkInfo, "abs" | "group">, to: Retarget): string | null {
  if (!link.abs) return null;
  if (to.to === "original") return link.group === "own" ? link.abs : null;
  if (link.group !== "original") return null;
  if (to.to === "hash") return "#";
  if (to.to === "path") return pathOf(link.abs);
  return to.origin.replace(/\/+$/, "") + pathOf(link.abs);
}

/** A domain someone typed, as an origin: "mysite.com" → https://mysite.com. Null when it isn't one. */
export function originOf(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return /\./.test(u.hostname) && !/\s/.test(v) ? u.origin : null;
  } catch {
    return null;
  }
}

/** Change the links that go back to the original site (or, for "original", the paths you set) in one document. */
export function retargetAll(doc: Document, pageUrl: string, original: string, pages: string[], to: Retarget): number {
  let n = 0;
  for (const link of readLinks(doc, pageUrl, original, pages)) {
    const next = retarget(link, to);
    if (next == null) continue;
    link.el.setAttribute("href", next);
    link.el.setAttribute(LINK_MARK, "");
    n++;
  }
  return n;
}

/** For the exports that write markup as it is (HTML, single file, Elementor, Figma): take the marks off. */
export const stripLinkMarks = (html: string) => html.replace(/\sdata-sl-link(?:="[^"]*")?(?=[\s>/])/g, "");

/** In an export that rewrites links: a set link keeps what it says, unless the export points it at one of its own pages. */
export const keepSetLink = (href: string, mapped: string) => (isAbsolute(mapped) && !isAbsolute(href) ? href : mapped);
