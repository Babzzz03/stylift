# Search engines and AI assistants

Everything crawlers read is made from the pages in `web/site/pages/` by `web/seo.mjs`. Nothing has to be kept in step by hand.

## What each page gets

- **Its own address.** `<link rel="canonical">` and `og:url` are the page's full address (`https://stylelift.org/pricing`). `/pricing/`, `/pricing.html` and `/index` answer with a 301 to the clean address. So do addresses that moved (`MOVED` in `web/server.mjs`, for example `/case-studies` → `/use-cases`).
- **A share card.** `og:image` and `twitter:image` are absolute, and blog posts are `og:type` article with their dates.
- **Structured data.** Each page carries one JSON-LD `@graph`:
  - Organization and WebSite on every page.
  - The page itself (WebPage, CollectionPage for /blog, ContactPage for /contact) and its breadcrumb.
  - SoftwareApplication on home, pricing and get-started.
  - BlogPosting on posts only.
  - FAQPage wherever the page shows two or more questions (`<details><summary>question</summary>answer</details>`). It is made from those questions, so the data always matches what people see.
- **Robots.** Pages are indexable unless their meta says otherwise. 404, /account and /partners are `noindex`.

## Site-wide files

- `/robots.txt` lets every crawler in, search engines and AI assistants alike. It keeps out `/api/`, `/admin`, `/billing/` and `/healthz`, and names the sitemap.
- `/sitemap.xml` lists every indexable page, with `lastmod` taken from `modified_time` (or `published_time`).
- `/llms.txt` (format: llmstxt.org) is a guide to StyleLift for AI assistants. It starts with the hand-written introduction in `web/site/llms.md`, then lists every public page with its description, grouped as Product, Guides, Comparisons, Blog and Optional. **When the product changes (plans, formats, what's included), update `llms.md`.** Assistants quote it.

`node web/server.mjs --static <dir>` writes all three files at the root of the export.

## Adding a page

The first line of a page is its meta:

```html
<!-- {"title": "Page title | StyleLift", "description": "Under about 160 characters, no dashes.", "page": "nav-key",
      "crumb": "Short name", "image": "/assets/img/cover.webp", "modified_time": "2026-12-21"} -->
```

- `crumb` is the page's name in breadcrumbs and in llms.txt. It defaults to the title without "| StyleLift".
- `robots`: `"noindex, follow"` keeps a page out of search and out of the sitemap.
- Posts in `blog/` also take `published_time` and `author`.
- Change `modified_time` when you change a page meaningfully. Search engines trust `lastmod` only while it stays honest.
- Link new public pages from somewhere on the site, for example the footer's Guides column. Pages that only appear in the sitemap rank poorly.

`node web/verify-seo.mjs` (part of `npm run test:web`) checks all of the above on every page.

## Things to do once, outside the code

1. **Google Search Console** (search.google.com/search-console): add the domain `stylelift.org` (DNS check), then submit `https://stylelift.org/sitemap.xml` under Sitemaps. Use URL Inspection, then Request indexing for the home page and the guides.
2. **Bing Webmaster Tools** (bing.com/webmasters): sign in and choose *Import from Google Search Console*, or add the site and submit the sitemap. Bing's index feeds ChatGPT search and Copilot, so this matters for AI answers as much as for Bing.
3. **IndexNow**, so Bing hears about changes at once:
   - Make a key: `node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"`.
   - Set it as `INDEXNOW_KEY` on Render. The server then shows it at `/<key>.txt`.
   - After each deploy that changes pages, run `INDEXNOW_KEY=<key> node web/indexnow.mjs`.
