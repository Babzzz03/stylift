#!/usr/bin/env node
// StyleLift's website: the pages (site/pages/*.html, each set in site/layout.html) and the live demo — a pasted URL
// captured by StyleLift's engine in a hosted browser (Browserless), previewed and downloadable, no install needed (phones
// too). The Browserless token stays here on the server (environment or the git-ignored .env.local) and never reaches a
// visitor's browser.
//   node web/server.mjs [--port 8787]
//   node web/server.mjs --static <dir>    write the pages + assets as plain files (any static host; no live demo there)
// Settings: STYLELIFT_CONTACT_EMAIL (shown on the site), STYLELIFT_STORE_URL (the Chrome Web Store page, once listed),
// STYLELIFT_BEHIND_PROXY=1 when a proxy in front adds the visitor's address (X-Forwarded-For). AI edits: see ai.mjs;
// review links: see review.mjs. STYLELIFT_ADMIN_KEY (24+ characters) turns on the admin dashboard (/admin).
// Sign-in: see auth.mjs (RESEND_API_KEY, STYLELIFT_AUTH_FROM, GOOGLE_CLIENT_ID). Billing: see paystack.mjs.
// Partners (referral links, each partner's dashboard at /partners, the admin's Partners tab): see partners.mjs.
// Scouts (people who bring creators: their link to the application page /partners/apply, their dashboard at /scouts,
// the admin's Scouts tab): see scouts.mjs.
// Safe to put online only behind HTTPS; it limits each visitor and runs one capture at a time.
import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { captureRemote, localEnv, settings } from "./browserless.mjs";
import { robotsAllows } from "./robots.mjs";
import { aiSettings, createAccounts, createAi, flushAnalytics, openLedger, writeDesign } from "./ai.mjs";
import { createReviews, reviewPage } from "./review.mjs";
import { createPaystack } from "./paystack.mjs";
import { createStripe } from "./stripe.mjs";
import { createAuth } from "./auth.mjs";
import { createPartners } from "./partners.mjs";
import { createScouts } from "./scouts.mjs";
import { headFor, llmsTxt, robotsTxt, siteUrl, sitemapXml } from "./seo.mjs";
import { builtinKits, createKits, openKitStore } from "./kits.mjs";
import { designWriter, renderDesign } from "./engine.mjs";
import { flushLogs, log } from "./logs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf("--port") + 1] || process.env.PORT || 8787);
const PER_HOUR = Number(process.env.STYLELIFT_DEMO_PER_HOUR || 5); // captures per visitor per hour
const KEEP_MS = 60 * 60000; // results kept an hour
const EMAIL = process.env.STYLELIFT_CONTACT_EMAIL || "stylelift01@gmail.com";
const STORE = process.env.STYLELIFT_STORE_URL || "";
// site analytics (PostHog, without cookies): on when STYLELIFT_POSTHOG_KEY or POSTHOG_PROJECT_TOKEN is set (the project's
// public key, phc_...); STYLELIFT_POSTHOG_HOST or POSTHOG_HOST picks the region (https://us.i.posthog.com, or https://eu.i.posthog.com)
const ANALYTICS_ENV = { ...localEnv(), ...process.env };
const PH_KEY = ANALYTICS_ENV.STYLELIFT_POSTHOG_KEY || ANALYTICS_ENV.POSTHOG_PROJECT_TOKEN || "", PH_HOST = ANALYTICS_ENV.STYLELIFT_POSTHOG_HOST || ANALYTICS_ENV.POSTHOG_HOST || "";
const POSTHOG_KEY = /^phc_[\w-]{20,}$/.test(PH_KEY) ? PH_KEY : "";
const POSTHOG_HOST = /^https:\/\/[a-z0-9.-]+$/.test(PH_HOST.replace(/\/+$/, "")) ? PH_HOST.replace(/\/+$/, "") : "https://us.i.posthog.com";
const POSTHOG_ASSETS = POSTHOG_HOST.replace(/^https:\/\/([a-z]+)\.i\.posthog\.com$/, "https://$1-assets.i.posthog.com");
const ANALYTICS = POSTHOG_KEY ? `<script src="/assets/analytics.js" defer data-key="${POSTHOG_KEY}" data-host="${POSTHOG_HOST}" data-assets="${POSTHOG_ASSETS}"></script>` : "";
const SITE = join(here, "site");
const SITE_URL = siteUrl(ANALYTICS_ENV); // the site's public address, for canonical links, the sitemap and llms.txt (seo.mjs)
// INDEXNOW_KEY: lets Bing and other IndexNow search engines (Bing's index feeds ChatGPT search and Copilot) be told
// about changed pages at once (web/indexnow.mjs); the key is published at /<key>.txt to prove the site is ours
const INDEXNOW_KEY = /^[A-Za-z0-9-]{8,128}$/.test(ANALYTICS_ENV.INDEXNOW_KEY || "") ? ANALYTICS_ENV.INDEXNOW_KEY : "";
// old addresses that moved: they answer with a permanent redirect, so links and search results carry over
const MOVED = { "case-studies": "use-cases" };

// A page: site/pages/<route>.html — a first-line comment {"title", "description", "page"} and the body — set in the layout.
// A dashboard page says "layout": "app": it's set in site/app.html instead (the same head, no site header or footer,
// the admin's styles and icon sprite), like the partner dashboard at /partners.
// Routes are "" (home), "pricing", "blog/<slug>"…: lower-case words only, so nothing outside the folder is reachable.
const META = /^<!--\s*(\{[\s\S]*?\})\s*-->\s*/;
function renderPage(route) {
  if (!/^(?:[a-z0-9-]+(?:\/[a-z0-9-]+)?)?$/.test(route)) return null;
  const f = join(SITE, "pages", (route || "index") + ".html");
  if (!existsSync(f)) return null;
  const src = readFileSync(f, "utf8");
  const m = META.exec(src);
  return renderWith(route, m ? JSON.parse(m[1]) : {}, m ? src.slice(m[0].length) : src);
}
/** A page in the layout: its route, what its first line would say (title, description, page…) and its body. */
function renderWith(route, meta, src) {
  // (a { as a character reference too: {{icon:…}} marks are the page's own, never from what a title says)
  const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/\{/g, "&#123;");
  // its address, share card and structured data (seo.mjs): what search engines and AI assistants read
  const head = headFor({ site: SITE_URL, route, meta, email: EMAIL, body: src, card: shareCard(route) });
  const fill = { title: attr(meta.title || "StyleLift"), description: attr(meta.description || ""), page: attr(meta.page || route.split("/")[0] || "home"), url: attr(head.url), image: attr(head.image), image_meta: head.imageMeta, og_type: head.ogType, robots: attr(head.robots), schema: head.schema, article: head.article, store: attr(STORE), email: attr(EMAIL), analytics: ANALYTICS };
  // {{include:name}}: a block several pages share (partials/name.html), like the plans and their prices
  const body = src
    .replace(/\{\{include:([a-z0-9-]+)\}\}/g, (all, name) => { const p = join(SITE, "partials", name + ".html"); return existsSync(p) ? readFileSync(p, "utf8").trim() : all; })
    .replace(/\{\{email\}\}/g, fill.email)
    .replace(/\{\{kits:teaser\}\}/g, () => kitTeaser());
  const app = meta.layout === "app";
  const page = readFileSync(join(SITE, app ? "app.html" : "layout.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (all, k) => (k === "body" ? body : fill[k] ?? all));
  const html = versioned(withIcons(page));
  return app ? html.replace("</body>", iconSprite() + "</body>") : html;
}
// The site's own files are linked with a short fingerprint of what's in them (/assets/site.js?v=1a2b3c4d), so a
// browser keeps each one as long as it likes and still fetches the new one the moment it changes (a deploy, an edit).
const fingerprints = new Map();
function fingerprint(rel) {
  const f = join(SITE, "assets", rel);
  try {
    const { mtimeMs, size } = statSync(f);
    const known = fingerprints.get(rel);
    if (known && known.mtimeMs === mtimeMs && known.size === size) return known.v;
    const v = createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 10);
    fingerprints.set(rel, { mtimeMs, size, v });
    return v;
  } catch {
    return "";
  }
}
// a page's share card (npm run cards draws one per page: assets/share/home.jpg, blog-<slug>.jpg…), fingerprinted so a
// redrawn card is fetched again by the apps that keep link previews; "" when the page has none
const shareCard = (route) => { const rel = "share/" + (route || "home").replace(/\//g, "-") + ".jpg"; const v = fingerprint(rel); return v ? `/assets/${rel}?v=${v}` : ""; };
const versioned = (html) => html.replace(/\b(src|href|poster)="\/assets\/([\w\/.-]+\.(?:css|js|png|jpg|webp|svg|mp4|woff2))"/g, (all, a, rel) => { const v = fingerprint(rel); return v ? `${a}="/assets/${rel}?v=${v}"` : all; });
const withIcons = (html) => html.replace(/\{\{(icon|brand):([a-z0-9-]+)\}\}/g, (all, kind, name) => svgIcon(kind, name) ?? all);
const ADMIN_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#f5f6f8"><title>StyleLift Admin</title><script src="/assets/theme.js"></script><link rel="stylesheet" href="/assets/admin.css"><script src="/assets/admin-ui.js" defer></script><script src="/assets/admin-kits.js" defer></script><script src="/assets/admin-scouts.js" defer></script><script src="/assets/admin.js" defer></script></head>
<body>
<div class="app" id="dashboard" hidden>
<aside class="side">
<div class="brand"><img src="/assets/mark.png" alt="" width="28" height="28"><b>StyleLift</b><small>Admin</small></div>
<button type="button" class="icon-btn menu-btn" id="menu" aria-expanded="false" aria-controls="nav" aria-label="Menu">{{icon:menu}}</button>
<nav class="nav" id="nav" aria-label="Sections"><button type="button" class="tab" data-tab="accounts" aria-pressed="true">{{icon:users}}<span>Accounts</span></button><button type="button" class="tab" data-tab="partners" aria-pressed="false">{{icon:handshake}}<span>Partners</span></button><button type="button" class="tab" data-tab="scouts" aria-pressed="false">{{icon:scan-eye}}<span>Scouts</span><em class="count" id="nav-scouts"></em></button><button type="button" class="tab" data-tab="kits" aria-pressed="false">{{icon:layout-grid}}<span>Kits</span></button></nav>
<div class="side-foot"><button type="button" class="tab" id="theme" aria-label="Light or dark">{{icon:moon}}{{icon:sun}}<span>Theme</span></button><button type="button" class="tab" id="logout" aria-label="Sign out">{{icon:log-out}}<span>Sign out</span></button></div>
</aside>
<main class="main"><div class="page">
<header class="head"><h1 id="intro-title">Accounts</h1><p id="intro-text" hidden></p><div class="pills"><span class="updated" id="updated"><span>Loading</span></span><button type="button" class="icon-btn" id="refresh" aria-label="Refresh" data-tip="Refresh">{{icon:refresh-cw}}</button></div></header>
<div class="page-error" id="page-error" role="alert" hidden>{{icon:circle-alert}}<span></span></div>
<div id="tab-accounts" class="view"><section class="kpis" aria-label="Account totals"><div class="kpi" data-tip="Every account StyleLift made: signed in or not."><div class="lab"><span>All accounts</span><span class="sq">{{icon:users}}</span></div><strong id="stat-all"><span class="sk"></span></strong><small id="stat-all-note"></small></div><div class="kpi" data-tip="Accounts with a confirmed email or Google sign-in."><div class="lab"><span>Signed in</span><span class="sq">{{icon:user-check}}</span></div><strong id="stat-signed"><span class="sk"></span></strong><small id="stat-signed-note"></small></div><div class="kpi" data-tip="Accounts with Pro access, paid or given by hand."><div class="lab"><span>Pro</span><span class="sq">{{icon:crown}}</span></div><strong id="stat-pro"><span class="sk"></span></strong><small id="stat-pro-note"></small></div><div class="kpi" data-tip="Accounts with Team access, paid or given by hand."><div class="lab"><span>Team</span><span class="sq">{{icon:briefcase}}</span></div><strong id="stat-team"><span class="sk"></span></strong><small id="stat-team-note"></small></div><div class="kpi" data-tip="Subscriptions billing now through Paystack or Stripe; pending checkouts and ones set to end are counted under it."><div class="lab"><span>Subscriptions</span><span class="sq">{{icon:credit-card}}</span></div><strong id="stat-billed"><span class="sk"></span></strong><small id="stat-billed-note"></small></div><div class="kpi money" data-tip="Payments taken in the last 30 days, before fees, in each currency; refunds under it."><div class="lab"><span>Revenue, 30 days</span><span class="sq">{{icon:banknote}}</span></div><strong id="stat-revenue"><span class="sk"></span></strong><small id="stat-revenue-note"></small></div></section>
<section class="panel"><div class="panel-head"><h2>Accounts <button type="button" class="info" aria-label="What this is" data-tip="Cancel and refund, in an account's details, act on its payment provider. Changing the access plan here changes StyleLift access only: it doesn't charge, refund or cancel a subscription.">{{icon:info}}</button></h2><label class="search">{{icon:search}}<input id="query" type="search" placeholder="Search email or account ID" autocomplete="off"></label><div class="seg" id="plan-filter" role="group" aria-label="Plan"><button type="button" data-v="all" aria-pressed="true">All</button><button type="button" data-v="free" aria-pressed="false">Free</button><button type="button" data-v="pro" aria-pressed="false">Pro</button><button type="button" data-v="team" aria-pressed="false">Team</button></div><span class="notice" id="status" role="status"></span></div>
<div class="table-scroll"><table class="list"><thead><tr><th>Account</th><th class="hide-sm">Created</th><th class="r">Credits</th><th class="hide-sm">Billing</th><th>Plan</th><th aria-label="Open"></th></tr></thead><tbody id="users"></tbody></table></div>
<div class="pager"><span id="page-label"></span><div><button type="button" class="icon-btn" id="prev" aria-label="Previous page" data-tip="Previous" disabled>{{icon:chevron-left}}</button><button type="button" class="icon-btn" id="next" aria-label="Next page" data-tip="Next" disabled>{{icon:chevron-right}}</button></div></div></section></div>
<div id="tab-partners" class="view" hidden><section class="kpis" aria-label="Partner totals"><div class="kpi" data-tip="Everyone with a referral link; active ones under it."><div class="lab"><span>Partners</span><span class="sq">{{icon:handshake}}</span></div><strong id="pt-partners"><span class="sk"></span></strong><small id="pt-partners-note"></small></div><div class="kpi" data-tip="Visits through partner links in the last 30 days; different visitors under it."><div class="lab"><span>Clicks, 30 days</span><span class="sq">{{icon:mouse-pointer-click}}</span></div><strong id="pt-clicks"><span class="sk"></span></strong><small id="pt-clicks-note"></small></div><div class="kpi" data-tip="Accounts that came through a partner's link or code."><div class="lab"><span>Sign-ups</span><span class="sq">{{icon:user-plus}}</span></div><strong id="pt-signups"><span class="sk"></span></strong><small id="pt-signups-note"></small></div><div class="kpi" data-tip="Of those, the ones who paid."><div class="lab"><span>Subscribers</span><span class="sq">{{icon:credit-card}}</span></div><strong id="pt-subs"><span class="sk"></span></strong><small id="pt-subs-note"></small></div><div class="kpi" data-tip="Referrals past their hold without a refund: what partners are paid for."><div class="lab"><span>Verified</span><span class="sq">{{icon:badge-check}}</span></div><strong id="pt-verified"><span class="sk"></span></strong><small id="pt-verified-note"></small></div><div class="kpi money" data-tip="Earned by partners and not yet recorded as paid; paid so far under it."><div class="lab"><span>Owed</span><span class="sq">{{icon:wallet}}</span></div><strong id="pt-owed"><span class="sk"></span></strong><small id="pt-owed-note"></small></div></section>
<section class="panel"><div class="panel-head"><h2>Partners <button type="button" class="info" id="pt-foot" aria-label="What this is" data-tip="">{{icon:info}}</button></h2><span class="grow"></span><span class="notice" id="pt-status" role="status"></span><button type="button" class="refresh" id="pt-new">{{icon:plus}}New partner</button></div>
<div class="table-scroll"><table class="list"><thead><tr><th>Partner</th><th class="hide-sm">Code</th><th class="hide-md">Deal</th><th class="r">Clicks</th><th class="r hide-sm">Sign-ups</th><th class="r hide-sm">Subscribers</th><th class="r">Verified</th><th class="r hide-md">Earned</th><th class="r">Owed</th><th>Status</th><th aria-label="Open"></th></tr></thead><tbody id="partners"></tbody></table></div></section></div>
<div id="tab-scouts" class="view" hidden></div>
<div id="tab-kits" class="view" hidden></div>
</div></main>
</div>
<dialog class="detail wide" id="kit" aria-labelledby="kit-title"><header><div><small id="kit-kind">Kit</small><h2 id="kit-title">—</h2></div><div class="acts"><a class="ghost" id="kit-view" href="/kits" target="_blank" rel="noopener">{{icon:external-link}}View page</a><button type="button" class="icon-btn" id="kit-close" aria-label="Close" data-tip="Close">{{icon:x}}</button></div></header><div id="kit-body"></div><footer class="notice" id="kit-status" role="status"></footer></dialog>
<dialog class="detail" id="scout" aria-labelledby="scout-title"><header><div><small>Scout</small><h2 id="scout-title">—</h2></div><button type="button" class="icon-btn" id="scout-close" aria-label="Close" data-tip="Close">{{icon:x}}</button></header><div id="scout-body"></div><footer class="notice" id="scout-status" role="status"></footer></dialog>
<dialog class="detail" id="partner" aria-labelledby="partner-title"><header><div><small>Partner</small><h2 id="partner-title">—</h2></div><button type="button" class="icon-btn" id="partner-close" aria-label="Close" data-tip="Close">{{icon:x}}</button></header><div id="partner-body"></div><footer class="notice" id="partner-status" role="status"></footer></dialog>
<dialog class="detail" id="detail" aria-labelledby="detail-title"><header><div><small>Account</small><h2 id="detail-title">—</h2></div><button type="button" class="icon-btn" id="detail-close" aria-label="Close" data-tip="Close">{{icon:x}}</button></header><div id="detail-body"></div><footer class="notice" id="detail-status" role="status"></footer></dialog>
<section class="login" id="login"><form class="login-box" id="login-form"><div class="brand"><img src="/assets/mark.png" alt="" width="32" height="32"><b>StyleLift</b><small>Admin</small></div><label class="field"><span>Admin key</span><input id="admin-key" type="password" autocomplete="current-password" required></label><button type="submit" class="refresh">Continue</button><div id="login-error" class="error" role="status"></div></form></section>
</body></html>`;
/** The icons the dashboard scripts draw (admin and /partners), as one hidden sprite they point at (<use href="#i-name">). */
const ADMIN_ICONS = ["users", "user-check", "crown", "briefcase", "credit-card", "banknote", "handshake", "mouse-pointer-click", "user-plus", "badge-check", "wallet", "layout-grid", "eye", "eye-off", "download", "hard-drive", "search", "info", "chevron-right", "chevron-left", "chevron-down", "plus", "x", "copy", "check", "play", "pause", "laptop", "server", "trash-2", "external-link", "refresh-cw", "circle-alert", "circle-check", "sparkles", "clock", "layers", "package", "globe", "link", "upload", "pencil", "rotate-ccw", "triangle-alert", "list-checks", "file-text", "tag", "calendar", "target", "chart-column", "table-2", "hourglass", "mail", "arrow-right", "scan-eye", "log-out", "moon", "sun"];
function adminSprite() {
  const symbols = ADMIN_ICONS.map((name) => {
    const f = join(SITE, "assets", "icons", name + ".svg");
    if (!existsSync(f)) return "";
    const inner = /<svg\b[^>]*>([\s\S]*)<\/svg>/.exec(readFileSync(f, "utf8").replace(/<!--[\s\S]*?-->/g, ""))?.[1].replace(/\s*\n\s*/g, "") || "";
    return `<symbol id="i-${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</symbol>`;
  }).join("");
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">${symbols}</svg>`;
}
let adminCache = "", spriteCache = "";
const iconSprite = () => (spriteCache ||= adminSprite());
/** The admin page as served: its icons drawn in, its files linked by fingerprint (a deploy never serves an old copy). */
const adminPage = () => (adminCache ||= versioned(withIcons(ADMIN_HTML)).replace("</body>", iconSprite() + "</body>"));

// Icons written into the page: {{icon:name}} — a Lucide icon or a brand logo in the text colour; {{brand:name}} — a
// brand logo in its own colour (light on this dark site when the brand's colour is black).
const BRAND_HEX = { nextdotjs: "#ffffff", react: "#61DAFB", framer: "#ffffff", webflow: "#146EF5", greensock: "#88CE02", wordpress: "#ffffff", figma: "#F24E1E", elementor: "#E2397E", threedotjs: "#ffffff", googlechrome: "#4285F4", claude: "#D97757", googlegemini: "#8E75B2", netlify: "#00C7B7", vercel: "#ffffff", github: "#ffffff", html5: "#E34F26", css: "#1572B6", vite: "#646CFF", tailwindcss: "#06B6D4", anthropic: "#ffffff" };
const iconCache = new Map();
function svgIcon(kind, name) {
  const key = kind + ":" + name;
  if (iconCache.has(key)) return iconCache.get(key);
  const f = [join(SITE, "assets", "icons", name + ".svg"), join(SITE, "assets", "brands", name + ".svg")].find((p) => existsSync(p));
  if (!f) return null;
  let svg = readFileSync(f, "utf8").replace(/<!--[\s\S]*?-->/g, "").replace(/<title>[\s\S]*?<\/title>/g, "").replace(/\s*\n\s*/g, " ").trim();
  // size and class come from the page's CSS: drop them from the outer <svg> only (a <rect> inside needs its own)
  svg = svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/\s+(class|width|height|role)="[^"]*"/g, ""));
  const brand = f.includes("/brands/");
  const color = brand && !/fill="#/.test(svg) ? ` fill="${kind === "brand" ? BRAND_HEX[name] || "currentColor" : "currentColor"}"` : "";
  svg = svg.replace(/^<svg/, `<svg class="i i-${name}${brand ? " logo" : ""}" aria-hidden="true" focusable="false"${color}`);
  iconCache.set(key, svg);
  return svg;
}
function routes(dir = join(SITE, "pages"), pre = "") {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? routes(join(dir, n), pre + n + "/") : n.endsWith(".html") ? [pre + n.slice(0, -5)] : []));
}
/** Every page and what its first line says about it ("" is the home page). */
const pagesWithMeta = () => routes().map((r) => {
  const route = r === "index" ? "" : r;
  const m = META.exec(readFileSync(join(SITE, "pages", r + ".html"), "utf8"));
  return { route, meta: m ? JSON.parse(m[1]) : {} };
});
/** robots.txt, sitemap.xml and llms.txt, made from the pages as they are now. */
let kitPages = () => [], kitTeaser = () => ""; // (the kits' pages and the homepage's section, once the gallery is open below)
const siteFiles = () => {
  const pages = [...pagesWithMeta(), ...kitPages()];
  const intro = existsSync(join(SITE, "llms.md")) ? readFileSync(join(SITE, "llms.md"), "utf8") : "# StyleLift";
  return { "robots.txt": robotsTxt(SITE_URL), "sitemap.xml": sitemapXml(SITE_URL, pages), "llms.txt": llmsTxt(SITE_URL, pages, intro) };
};
// pages: same-origin everything; inline styles allowed (style="--d:…"), scripts only from the site's own files
const DEMO_HEADERS = { "content-security-policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; script-src 'none'; frame-ancestors 'self'; base-uri 'none'" };
// (with analytics on, PostHog's script and its address are allowed too, nothing else)
const PH = POSTHOG_KEY ? ` ${POSTHOG_ASSETS}` : "", PH_CONNECT = POSTHOG_KEY ? ` ${POSTHOG_HOST} ${POSTHOG_ASSETS}` : "";
const PAGE_HEADERS = { "content-security-policy": `default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'${PH}; font-src 'self'; connect-src 'self'${PH_CONNECT}; frame-src 'self'; form-action 'self' mailto:; base-uri 'none'; object-src 'none'`, "referrer-policy": "strict-origin-when-cross-origin" };

if (args.includes("--static")) {
  const out = args[args.indexOf("--static") + 1];
  if (!out || out.startsWith("-")) { console.error("Usage: node web/server.mjs --static <dir>"); process.exit(1); }
  // the kits gallery, built in kits only (no admin storage here): its pages, and its files where the server serves them
  const staticKits = createKits({ send: () => {}, accounts: { isAdmin: () => false, find: () => null }, ledger: null, store: null, builtins: builtinKits(join(here, "kits")), kitsRoot: join(here, "kits"),
    render: { page: (route, meta, body) => renderWith(route, meta, body), headers: PAGE_HEADERS, site: SITE_URL } });
  kitPages = staticKits.pages;
  kitTeaser = staticKits.teaser;
  for (const { route } of staticKits.pages()) {
    mkdirSync(join(out, route), { recursive: true });
    writeFileSync(join(out, route, "index.html"), await staticKits.htmlFor(route));
  }
  for (const k of staticKits.visible()) for (const f of k.files || []) {
    const to = join(out, "kits", k.slug, ["video", "poster", "logo"].includes(f.kind) ? "media" : "files", f.name);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(f.path, to);
  }
  for (const r of routes()) {
    const html = renderPage(r === "index" ? "" : r);
    const dest = r === "index" ? join(out, "index.html") : r === "404" ? join(out, "404.html") : join(out, r, "index.html");
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, html);
  }
  cpSync(join(SITE, "assets"), join(out, "assets"), { recursive: true });
  for (const [name, text] of Object.entries(siteFiles())) writeFileSync(join(out, name), text);
  if (INDEXNOW_KEY) writeFileSync(join(out, INDEXNOW_KEY + ".txt"), INDEXNOW_KEY);
  console.error(`Wrote ${routes().length} pages, ${staticKits.pages().length} kit pages, robots.txt, sitemap.xml, llms.txt and the assets to ${out}`);
  process.exit(0);
}

const jobs = new Map(); // id → { state, message, url, ip, result?, error?, at }
let queue = Promise.resolve();
const recent = new Map(); // ip → [times]

// A public address only: the demo must not be turned on the server's own network
async function publicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return { error: "That isn't a web address." }; }
  if (!/^https?:$/.test(u.protocol)) return { error: "Only http:// and https:// pages." };
  if (u.username || u.password) return { error: "Addresses with a login in them aren't accepted." };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal|.*\.test)$/i.test(host)) return { error: "Only public pages." };
  let addrs = [];
  try { addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }); } catch { return { error: "That site couldn't be found." }; }
  const priv = (a) => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a) || /^(::1|fc|fd|fe80)/i.test(a);
  if (!addrs.length || addrs.some((a) => priv(a.address))) return { error: "Only public pages." };
  return { url: u.href };
}

function allowed(ip) {
  const now = Date.now();
  const t = (recent.get(ip) || []).filter((x) => now - x < 3600000);
  recent.set(ip, t);
  if (t.length >= PER_HOUR) return false;
  t.push(now);
  return true;
}

function send(res, code, body, type = "application/json; charset=utf-8", extra = {}) {
  res.writeHead(code, { "content-type": type, "x-content-type-options": "nosniff", ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

// the bytes are put together before they're read as text: a letter can be split between two pieces
function readBody(req, max = 4096) {
  return new Promise((res, rej) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size > max) { rej(new Error("too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => res(Buffer.concat(parts).toString("utf8")));
    req.on("error", rej);
  });
}
// who's asking: the connection itself, unless a proxy in front says (the last address it adds; the earlier ones are
// whatever the visitor wrote, so they can't be used to get round the limits)
const BEHIND_PROXY = /^(1|true|yes)$/i.test(process.env.STYLELIFT_BEHIND_PROXY || "");
const clientIp = (req) => (BEHIND_PROXY && String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean).pop()) || req.socket.remoteAddress || "";
const aiSet = aiSettings();
const ledger = await openLedger(aiSet); // durable account, usage and test billing state (MongoDB on Render)
const accounts = createAccounts({ send, readBody, ledger, adminKey: aiSet.admin });
// the DESIGN.md write-up's prompt and check (the same code the extension runs with its own key)
// the write-up's prompt and check are bundled from src on first use (the engine takes seconds to build, the server shouldn't wait)
const designer = () => designWriter();
const ai = createAi({ send, readBody, settings: aiSet, ledger, accounts, designer, wait: Number(process.env.STYLELIFT_AI_WAIT_MS) || undefined }); // (the wait setting is for tests)
const reviews = createReviews({ send, readBody, accounts, page: (r) => withIcons(reviewPage(r)), headers: PAGE_HEADERS });
const paystack = createPaystack({ send, readBody, ledger, accounts });
const stripe = createStripe({ send, readBody, ledger, accounts, paystack });
accounts.billing = {
  on: () => paystack.on() || stripe.on(),
  async sync(id) { return (ledger.data.accounts[id]?.billing?.provider === "stripe-test" ? stripe.admin : paystack.admin).sync(id); },
  async cancel(id) { return (ledger.data.accounts[id]?.billing?.provider === "stripe-test" ? stripe.admin : paystack.admin).cancel(id); },
  async refund(id, body) {
    const account = ledger.data.accounts[id];
    const payment = (account?.payments || []).find((entry) => entry.reference === String(body?.reference || ""));
    return (payment?.provider === "stripe-test" ? stripe.admin : paystack.admin).refund(id, body);
  },
}; // admin actions follow the account's payment provider
const auth = createAuth({ send, readBody, ledger, accounts }); // sign-in: email code or Google (auth.mjs)
const partners = createPartners({ send, readBody, ledger, accounts }); // referral links and partner dashboards (partners.mjs)
const scouts = createScouts({ send, readBody, ledger, accounts }); // the people who bring creators, and their dashboards (scouts.mjs)
accounts.signedIn = partners.signedIn;
// the kits gallery (kits.mjs): built-in kits from web/kits, the admin's in MongoDB (GridFS) or the data folder
const kitStore = await openKitStore({ dir: aiSet.dir, client: ledger?.client || null, database: aiSet.mongoDatabase }).catch((e) => { console.error("Kits storage is off: " + e.message); return null; });
/** A measured page (tokens, picture, icons) written as a design system entry's files, with the checked AI write-up
 *  when a key is set, and its name, one line and accent colour for the gallery card. */
async function designFinish(url, cap) {
  const t = cap?.tokens;
  if (!t || typeof t !== "object" || !Array.isArray(t.colors) || !t.typography || typeof t.meta !== "object") throw Object.assign(new Error("What came back isn't a design system."), { status: 422 });
  let shot = typeof cap.shot === "string" && cap.shot.length < 4e6 && /^[A-Za-z0-9+/=]+$/.test(cap.shot) ? cap.shot : "";
  if (shot && !Buffer.from(shot.slice(0, 8), "base64").subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) shot = ""; // a JPEG, nothing else
  // the words written by the AI when it's set up (checked: values stay the measured ones); without it, the measured file
  let write = null;
  if (aiSet.key) {
    try { write = (await writeDesign(t, aiSet, designer, { account: "admin-kits" })).enrichment; }
    catch (e) { console.error("Design write-up skipped: " + (e instanceof Error ? e.message : e)); }
  }
  const as = async (kind) => { try { return await renderDesign(t, kind, write); } catch { return ""; } };
  let logo = null;
  for (const icon of (Array.isArray(cap.icons) ? cap.icons : []).slice(0, 4)) {
    const safe = await publicUrl(String(icon?.href || ""));
    if (safe.error) continue;
    try {
      const got = await fetch(safe.url, { redirect: "error", signal: AbortSignal.timeout(8000) });
      const type = String(got.headers.get("content-type") || "").split(";")[0];
      const ext = { "image/png": ".png", "image/x-icon": ".ico", "image/vnd.microsoft.icon": ".ico", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" }[type];
      const bytes = Buffer.from(await got.arrayBuffer());
      if (got.ok && ext && bytes.length && bytes.length < 400000) { logo = { bytes, ext }; break; }
    } catch { /* the next one */ }
  }
  const tokens = await as("design-tokens");
  // the card's glow: the primary colour when it has a hue, else the first accent
  let name = "", tagline = "", accent = "";
  try {
    const d = JSON.parse(tokens), e = d.$extensions?.["org.stylelift"] || {};
    const hue = (h) => { const m = /^#([0-9a-f]{6})/i.exec(h || ""); if (!m) return 0; const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); return Math.max(...c) - Math.min(...c); };
    name = e.name || ""; tagline = e.tagline || "";
    const p = d.color?.primary?.$value, a = d.color?.accent?.$value;
    accent = (hue(p) > 40 ? p : hue(a) > 40 ? a : p || a || "").slice(0, 7);
  } catch { /* the card's defaults */ }
  return { designMd: await as("design-md"), tokens, tailwind: await as("tailwind"), css: await as("css-variables"), shot, logo, seconds: Math.max(0, Math.round(Number(cap.seconds) || 0)), name, tagline, accent };
}
const kits = createKits({
  send, accounts, ledger, store: kitStore, builtins: builtinKits(join(here, "kits")), kitsRoot: join(here, "kits"),
  maxBytes: Math.max(1, Number(process.env.STYLELIFT_KIT_MAX_MB) || 200) * 1e6,
  render: { page: (route, meta, body) => renderWith(route, meta, body), headers: PAGE_HEADERS, site: SITE_URL },
  // Extract: a site's design system, picture and icon, read in the hosted browser (Browserless); the same finish for
  // what `npm run bulk` reads with Chrome on the admin's computer
  extract: settings().token ? async (raw) => {
    const ok = await publicUrl(raw);
    if (ok.error) throw Object.assign(new Error(ok.error), { status: 400 });
    let r;
    try { r = await captureRemote(ok.url, { kind: "design", sessionMs: 90000, shot: true }); }
    catch (e) { throw Object.assign(new Error("Couldn't read that site: " + (e instanceof Error ? e.message : e)), { status: 502 }); }
    return designFinish(ok.url, r);
  } : null,
  finish: designFinish,
  // bulk adding leaves out a page whose robots.txt asks bots not to read it
  robots: async (raw) => { const ok = await publicUrl(raw); return ok.error ? { ok: false, reason: ok.error } : robotsAllows(ok.url); },
  // the queue stops before the storage fills (MongoDB's free tier holds 512 MB in all)
  storageLimit: Math.max(0, Number(process.env.STYLELIFT_KIT_STORAGE_MB) || (kitStore?.backend === "mongodb" ? 450 : 0)) * 1e6,
  allowLocal: process.env.STYLELIFT_KITS_ALLOW_LOCAL === "1", // (tests only: a page on this computer in the queue)
  // a page that just went live in the gallery: Bing and the other IndexNow engines are told (the live site only)
  announce: process.env.RENDER && INDEXNOW_KEY ? async (paths) => {
    const body = { host: new URL(SITE_URL).host, key: INDEXNOW_KEY, keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`, urlList: paths.map((p) => SITE_URL + p) };
    const r = await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return { ok: r.status === 200 || r.status === 202, status: `IndexNow answered ${r.status}` };
  } : null,
});
kitPages = kits.pages;
kitTeaser = kits.teaser;

setInterval(() => { const now = Date.now(); for (const [id, j] of jobs) if (now - j.at > KEEP_MS) jobs.delete(id); }, 60000).unref();

const server = createServer(async (req, res) => {
  const ip = clientIp(req);
  const path = new URL(req.url || "/", "http://x").pathname;
  kits.wake(); // (the gallery's publishing schedule catches up after Render's sleep)
  try {
    // Lightweight Render health check and optional external uptime ping. Keep this ahead of
    // account/API handlers so a probe never creates state or starts an expensive capture.
    if (req.method === "GET" && path === "/healthz") return send(res, 200, { status: "ok" });
    if ((path === "/kits" || path.startsWith("/kits/") || path.startsWith("/api/kits/") || path.startsWith("/api/admin/kits")) && (await kits.handle(req, res, path, ip))) return; // (before accounts, for its /api/admin/kits)
    if (await partners.handle(req, res, path, ip)) return; // (before accounts: it answers its own /api/admin/partners)
    if (await scouts.handle(req, res, path, ip)) return; // (and /api/admin/scouts)
    if (await accounts.handle(req, res, path, ip)) return;
    if (await auth.handle(req, res, path, ip)) return;
    if (await ai.handle(req, res, path, ip)) return;
    if (await reviews.handle(req, res, path, ip)) return;
    if (await stripe.handle(req, res, path, ip)) return;
    if (await paystack.handle(req, res, path, ip)) return;
    if (res.headersSent) return; // (a handler answered without saying so)
    if (req.method === "GET" && path === "/admin") return send(res, 200, adminPage(), "text/html; charset=utf-8", { ...PAGE_HEADERS, "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
    if (req.method === "GET" && path === "/billing/complete") {
      return send(res, 303, "", "text/plain; charset=utf-8", { location: "/account?payment=return", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
    }
    // for search engines and AI assistants, made from the pages (seo.mjs): robots.txt, sitemap.xml, llms.txt
    if ((req.method === "GET" || req.method === "HEAD") && (path === "/robots.txt" || path === "/sitemap.xml" || path === "/llms.txt")) {
      const type = path === "/robots.txt" ? "text/plain; charset=utf-8" : path === "/sitemap.xml" ? "application/xml; charset=utf-8" : "text/markdown; charset=utf-8";
      return send(res, 200, siteFiles()[path.slice(1)], type, { "cache-control": "public, max-age=3600" });
    }
    if (INDEXNOW_KEY && req.method === "GET" && path === `/${INDEXNOW_KEY}.txt`) return send(res, 200, INDEXNOW_KEY, "text/plain; charset=utf-8");
    // the site's own files (styles, script, fonts, the film, pictures, icons): the assets folder and its named
    // sub-folders only; byte ranges for video (Safari, phones)
    const am = /^\/assets\/((?:(?:fonts|img|brands|icons|product|demo|share)\/)?[\w-][\w.-]*)$/.exec(path);
    if (req.method === "GET" && am) {
      const f = join(SITE, "assets", dirname(am[1]) === "." ? "" : dirname(am[1]), basename(am[1]));
      const TYPES = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8" };
      if (!existsSync(f) || !TYPES[extname(f)]) return send(res, 404, "Not found.", "text/plain; charset=utf-8");
      // fingerprinted (?v=…, how the pages link them): kept for a year; asked for without one: checked again soon
      const pinned = /[?&]v=[0-9a-f]{6,}/.test(req.url || "");
      const size = statSync(f).size, data = readFileSync(f), cache = { "cache-control": pinned ? "public, max-age=31536000, immutable" : "public, max-age=300", "accept-ranges": "bytes" };
      const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (rg) {
        const a = rg[1] ? Number(rg[1]) : Math.max(0, size - Number(rg[2])), b = rg[1] && rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1;
        if (a > b || a >= size) return send(res, 416, "", "text/plain", { "content-range": `bytes */${size}` });
        return send(res, 206, data.subarray(a, b + 1), TYPES[extname(f)], { ...cache, "content-range": `bytes ${a}-${b}/${size}` });
      }
      return send(res, 200, data, TYPES[extname(f)], extname(f) === ".html" ? { ...cache, ...DEMO_HEADERS } : cache);
    }
    if (req.method === "POST" && path === "/api/capture") {
      if (!settings().token) return send(res, 503, { error: "The live demo isn't set up on this server." });
      let body = {};
      try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: "Bad request." }); }
      const kind = body.kind === "figma" ? "figma" : "html";
      if (kind === "figma") { // Figma layers come with the paid plans, here as in the extension
        const id = accounts.find(req);
        if (!id || !["pro", "team"].includes(await accounts.planOf(id))) return send(res, 402, { error: "Figma layers come with Pro and Team.", code: "plan" });
      }
      const check = await publicUrl(String(body.url || "").trim());
      if (check.error) return send(res, 400, { error: check.error });
      if (!allowed(ip)) { log.warn("demo capture refused: hourly limit reached", { per_hour: PER_HOUR }); return send(res, 429, { error: `That's ${PER_HOUR} tries this hour — install the extension for unlimited captures.` }); }
      const id = randomUUID();
      const job = { state: "waiting", message: "Waiting for a free browser…", url: check.url, kind, ip, at: Date.now() };
      jobs.set(id, job);
      queue = queue.then(async () => {
        job.state = "running";
        try {
          const r = await captureRemote(check.url, { kind, say: (t) => { job.message = t; } });
          job.result = r;
          job.state = "done";
          job.message = kind === "figma" ? `Measured as ${r.snapshot.stats.nodes} Figma layers in ${r.seconds} s.` : `Captured in ${r.seconds} s.`;
          log.info("demo capture finished", { kind, seconds: Number(r.seconds) });
        } catch (e) {
          log.error("demo capture failed", { kind });
          job.state = "failed";
          job.error = e instanceof Error ? e.message : String(e);
        }
      });
      return send(res, 202, { id });
    }
    let m = /^\/api\/job\/([\w-]{36})$/.exec(path);
    if (req.method === "GET" && m) {
      const j = jobs.get(m[1]);
      if (!j) return send(res, 404, { error: "Not found (results are kept for an hour)." });
      const out = { state: j.state, message: j.message, error: j.error };
      if (j.state === "done" && j.kind === "html") out.stats = { images: j.result.stats.images, reveals: j.result.stats.scrollReveals || 0, scroll: j.result.stats.scrollLinked || 0, motions: j.result.stats.gsapMotion || 0, kb: Math.round(j.result.html.length / 1024), title: j.result.title };
      if (j.state === "done" && j.kind === "figma") out.stats = j.result.snapshot.stats;
      return send(res, 200, out);
    }
    m = /^\/(preview|download)\/([\w-]{36})$/.exec(path);
    if (req.method === "GET" && m) {
      const j = jobs.get(m[2]);
      if (!j || j.state !== "done") return send(res, 404, "Not found.", "text/plain; charset=utf-8");
      const host = new URL(j.url).hostname.replace(/^www\./, "");
      if (j.kind === "figma") return send(res, 200, JSON.stringify(j.result.snapshot), "application/json; charset=utf-8", { "content-disposition": `attachment; filename="${host}.figma.json"` });
      // the copy is shown sandboxed: no scripts, its own origin
      const headers = m[1] === "download" ? { "content-disposition": `attachment; filename="${host}.html"` } : { "content-security-policy": "sandbox allow-popups; script-src 'none'" };
      return send(res, 200, j.result.html, "text/html; charset=utf-8", headers);
    }
    // the pages: /, /pricing, /blog/<slug>… (a trailing slash or .html redirects to the clean address); anything else is the 404 page
    if (req.method === "GET" || req.method === "HEAD") {
      const route = path.replace(/^\/+|\/+$/g, "").replace(/\.html$/, "").replace(/^index$/, "");
      // one address per page: /pricing/, /pricing.html and /index answer with a permanent redirect to the clean one,
      // and so does an address that moved (search engines then keep one copy, with all its links)
      const clean = MOVED[route] ?? route;
      if ((clean !== route || path !== (route ? "/" + route : "/")) && renderPage(clean)) {
        const q = (req.url || "").includes("?") ? (req.url || "").slice((req.url || "").indexOf("?")) : "";
        return send(res, 301, "", "text/plain; charset=utf-8", { location: (clean ? "/" + clean : "/") + q, "cache-control": "public, max-age=86400" });
      }
      const html = route === "404" ? null : renderPage(route);
      if (html) return send(res, 200, html, "text/html; charset=utf-8", PAGE_HEADERS);
      return send(res, 404, renderPage("404") || "Not found.", "text/html; charset=utf-8", PAGE_HEADERS);
    }
    return send(res, 404, "Not found.", "text/plain; charset=utf-8");
  } catch (e) {
    if (res.headersSent) { res.end(); return; } // already answered: a second answer would throw and stop the server
    return send(res, 500, { error: "Something went wrong." });
  }
});
server.listen(PORT, () => {
  console.error(`StyleLift site on http://localhost:${PORT} (live demo ${settings().token ? "on" : "off — no Browserless token"}; AI edits ${ai.on() ? "on" : "off — no DeepSeek key"})`);
  log.info("web server started", { port: PORT, live_demo: Boolean(settings().token), ai_edits: Boolean(ai.on()) });
});
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { void Promise.allSettled([flushAnalytics(), flushLogs(), partners.flush(), scouts.flush()]).finally(() => process.exit(0)); }); // sends the AI traces still waiting, at most 3 s
