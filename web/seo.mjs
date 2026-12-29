// What search engines and AI assistants read about the site, made from the pages themselves so it never goes stale:
// each page's address (canonical) and share card, its structured data (schema.org JSON-LD in one @graph), robots.txt,
// sitemap.xml and llms.txt (llmstxt.org: a short guide to the site for AI assistants, with links to every page).
//
// A page's first-line comment says what it is: {"title", "description", "page", and optionally "image" (else its share
// card from scripts/make-share-cards.mjs, else the demo poster), "robots"
// ("noindex, follow" keeps it out of search and out of the sitemap), "published_time", "modified_time" (the sitemap's
// lastmod), "author", "crumb" (its name in the breadcrumb)}. Pages under blog/ are articles.
// Settings: STYLELIFT_SITE_URL (https://stylelift.org), INDEXNOW_KEY (see web/indexnow.mjs and docs/seo.md).

export function siteUrl(env = process.env) {
  const site = String(env.STYLELIFT_SITE_URL || "").replace(/\/+$/, "");
  return /^https?:\/\/[^\s/?#]+$/.test(site) ? site : "https://stylelift.org";
}
export const DEFAULT_ROBOTS = "index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1";
export const indexed = (meta) => !/noindex/i.test(String(meta.robots || ""));
export const pathOf = (route) => (route ? "/" + route : "/");
const name = (meta) => String(meta.crumb || meta.title || "StyleLift").replace(/\s*\|\s*StyleLift\s*$/, "").trim();
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : "");
const isPost = (route) => route.startsWith("blog/");
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// where a page belongs: the breadcrumb under Home, and the section of llms.txt it's listed in
const SECTIONS = [
  [/^docs(\/|$)/, "Docs"],
  [/^blog(\/|$)/, "Blog"],
  [/^stylelift-vs-/, "Comparisons"],
  [/^(capture-|figma-to-)/, "Guides"],
  [/^kits(\/|$)/, "Kits"],
  [/^(privacy|terms|responsible-use|contact)$/, "Optional"],
];
export const sectionOf = (route) => SECTIONS.find(([re]) => re.test(route))?.[1] || "Product";
const PRODUCT_ORDER = ["", "get-started", "pricing", "use-cases", "changelog"];

const ABOUT = "Turns a live website or a Figma design into an editable project, with its animations and every screen size, exported as HTML, React, Next.js, an Elementor template or Figma layers.";

/** The questions a page answers in the open (<details><summary>question</summary>answer</details>), as plain text:
 *  its FAQPage data is made from them, so the data always says exactly what the page says. */
export function faqOf(body) {
  const text = (h) => String(h).replace(/<\/(p|li|div|h\d)>|<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  return [...String(body || "").matchAll(/<details\b[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)]
    .map((m) => ({ q: text(m[1]), a: text(m[2]) }))
    .filter((x) => x.q && x.a);
}

/** The head of one page: its address, share image, type, article dates and structured data. */
export function headFor({ site, route, meta, email, body = "", card = "" }) {
  const url = site + pathOf(route);
  const abs = (u) => (/^https?:\/\//.test(u) ? u : site + (String(u).startsWith("/") ? u : "/" + u));
  const image = abs(meta.image || card || "/assets/demo-poster.jpg");
  // its size when we know it (a card is 1200x630, the poster 1280x720), and words for people who can't see it
  const size = meta.image ? null : card ? [1200, 630] : [1280, 720];
  const alt = esc(meta.title || "StyleLift").replace(/\{/g, "&#123;"); // ({{icon:…}} marks are the page's own, never a title's)
  const imageMeta = [
    ...(size ? [`<meta property="og:image:width" content="${size[0]}">`, `<meta property="og:image:height" content="${size[1]}">`] : []),
    `<meta property="og:image:alt" content="${alt}">`, `<meta name="twitter:image:alt" content="${alt}">`,
  ].join("\n");
  const post = isPost(route);
  const org = {
    "@type": "Organization", "@id": `${site}/#organization`, name: "StyleLift", url: `${site}/`,
    logo: { "@type": "ImageObject", url: `${site}/assets/mark.png` },
    sameAs: ["https://github.com/Babzzz03/stylift"],
    ...(email ? { email, contactPoint: { "@type": "ContactPoint", email, contactType: "customer support" } } : {}),
  };
  const graph = [org, { "@type": "WebSite", "@id": `${site}/#website`, url: `${site}/`, name: "StyleLift", description: ABOUT, publisher: { "@id": org["@id"] }, inLanguage: "en" }];
  const pageType = route === "blog" || route === "kits" ? "CollectionPage" : route === "contact" ? "ContactPage" : "WebPage";
  const webpage = {
    "@type": pageType, "@id": `${url}#webpage`, url, name: name(meta), description: meta.description || "", isPartOf: { "@id": `${site}/#website` },
    primaryImageOfPage: { "@type": "ImageObject", url: image }, inLanguage: "en",
    ...(day(meta.modified_time) ? { dateModified: day(meta.modified_time) } : {}),
  };
  if (route) {
    const crumbs = [{ name: "Home", item: `${site}/` }];
    if (post) crumbs.push({ name: "Blog", item: `${site}/blog` });
    else if (meta.parent?.route) crumbs.push({ name: meta.parent.name, item: site + pathOf(meta.parent.route) });
    crumbs.push({ name: name(meta), item: url });
    webpage.breadcrumb = { "@id": `${url}#breadcrumb` };
    graph.push({ "@type": "BreadcrumbList", "@id": `${url}#breadcrumb`, itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.item })) });
  }
  graph.push(webpage);
  // a page's own things (a kit: what it is, who made it, its license), each one tied to the page
  for (const node of meta.graph || []) graph.push({ ...JSON.parse(JSON.stringify(node)), mainEntityOfPage: { "@id": `${url}#webpage` } });
  if (["", "pricing", "get-started"].includes(route)) {
    graph.push({
      "@type": "SoftwareApplication", "@id": `${site}/#software`, name: "StyleLift", url: `${site}/`, description: ABOUT,
      applicationCategory: "DeveloperApplication", operatingSystem: "Chrome, Web browser", image: `${site}/assets/demo-poster.jpg`,
      publisher: { "@id": org["@id"] },
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: "Free plan: HTML exports of single pages; paid plans add React, Next.js, Elementor, Figma and whole sites.", url: `${site}/pricing` },
      featureList: ["Capture a live page with its animations", "Desktop, tablet and phone layouts", "Visual editing in StyleLift Studio", "Export as HTML, React (Vite), Next.js, Elementor or Figma layers", "AI edits", "Review links for clients", "MCP server for AI assistants"],
    });
  }
  const faq = faqOf(body);
  if (faq.length >= 2) {
    graph.push({ "@type": "FAQPage", "@id": `${url}#faq`, url, isPartOf: { "@id": `${site}/#website` }, mainEntity: faq.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
  }
  if (post) {
    graph.push({
      "@type": "BlogPosting", "@id": `${url}#article`, headline: name(meta), description: meta.description || "", image, url,
      ...(day(meta.published_time) ? { datePublished: day(meta.published_time) } : {}),
      ...(day(meta.modified_time || meta.published_time) ? { dateModified: day(meta.modified_time || meta.published_time) } : {}),
      author: { "@type": "Organization", name: meta.author || "StyleLift", url: `${site}/` },
      publisher: { "@id": org["@id"] }, mainEntityOfPage: { "@id": `${url}#webpage` }, isPartOf: { "@id": `${site}/#website` }, inLanguage: "en",
    });
  }
  // (</script> can't be ended early from inside the data: every < is written as \u003c)
  // (nor can a {{icon:…}} mark inside a name be filled in: {{ only appears inside strings, written as {\u007b)
  const schema = `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c").replace(/\{\{/g, "{\\u007b")}</script>`;
  const article = post
    ? [day(meta.published_time) && `<meta property="article:published_time" content="${esc(day(meta.published_time))}">`, day(meta.modified_time) && `<meta property="article:modified_time" content="${esc(day(meta.modified_time))}">`, `<meta property="article:author" content="${esc(meta.author || "StyleLift")}">`].filter(Boolean).join("\n")
    : "";
  return { url, image, imageMeta, ogType: post ? "article" : "website", robots: meta.robots || DEFAULT_ROBOTS, schema, article };
}

/** robots.txt: every crawler, search engines and AI assistants alike, may read the public pages. */
export function robotsTxt(site) {
  return `# StyleLift: search engines and AI assistants are welcome to read, index and cite the public pages.
# Guide for AI assistants: ${site}/llms.txt
User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /billing/
Disallow: /healthz

Sitemap: ${site}/sitemap.xml
`;
}

/** sitemap.xml: every page that may be indexed (not the 404, not a noindex page), with its last change when known. */
export function sitemapXml(site, pages) {
  const urls = pages
    .filter(({ route, meta }) => route !== "404" && indexed(meta))
    .sort((a, b) => (a.route === "" ? -1 : b.route === "" ? 1 : a.route.localeCompare(b.route)))
    .map(({ route, meta }) => `  <url><loc>${esc(site + pathOf(route))}</loc>${day(meta.modified_time || meta.published_time) ? `<lastmod>${day(meta.modified_time || meta.published_time)}</lastmod>` : ""}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** llms.txt: the hand-written introduction (site/llms.md), then every public page as a link with its description. */
export function llmsTxt(site, pages, intro) {
  const groups = new Map(["Product", "Docs", "Guides", "Kits", "Comparisons", "Blog", "Optional"].map((s) => [s, []]));
  for (const { route, meta } of pages) {
    if (route === "404" || !indexed(meta)) continue;
    groups.get(sectionOf(route)).push({ route, meta });
  }
  const order = (r) => (PRODUCT_ORDER.includes(r) ? PRODUCT_ORDER.indexOf(r) : 99);
  const out = [intro.trim().replace(/\{\{site\}\}/g, site)];
  for (const [section, list] of groups) {
    if (!list.length) continue;
    list.sort((a, b) => order(a.route) - order(b.route) || a.route.localeCompare(b.route));
    out.push(`## ${section}\n\n${list.map(({ route, meta }) => `- [${name(meta)}](${site + pathOf(route)})${meta.description ? `: ${meta.description}` : ""}`).join("\n")}`);
  }
  return out.join("\n\n") + "\n";
}
