# Kits gallery (/kits)

Free kits made with StyleLift, each credited to the people who designed it. It shows visitors what StyleLift makes,
brings people in from search, and asks for a free account (email) for the bigger downloads.

## Two kinds of entry

| | Full kit | Design system |
| --- | --- | --- |
| What it is | A page you are allowed to share with changes | Any public site, credited like a reference library |
| Files | HTML, React, Next.js, Elementor (WordPress), Figma, DESIGN.md, tokens, Tailwind, CSS variables, animation prompt, guide | DESIGN.md, tokens, Tailwind, CSS variables, a picture |
| Code downloads | Yes | Never (the server refuses code files) |

Only make a **full kit** from something you have the right to share:

- an open source template under a licence that allows changes and redistribution (MIT, Apache 2.0, CC BY), with its credit kept;
- your own design;
- a client's site, with their written OK.

Never make a full kit from a company's live site. Those can only be **design systems**: the colours, type and spacing
measured from the page, a picture, the site's name and a link. No code, text, logos or pictures of theirs.

## Adding one from the dashboard

Open `/admin`, sign in with the admin key, then go to the **Kits** tab.

**A design system:** press *New design system*, type the name and paste the site's address, then press *Add and
extract*. StyleLift opens the site in the hosted browser (this needs `BROWSERLESS_TOKEN`) and writes its DESIGN.md,
tokens, Tailwind theme and CSS variables. It also takes a picture of the page and saves its icon. Check the page,
then tick **Shown**.

**A full kit:**

1. Run StyleLift on the page and export each format. The panel's *Get source code* button does HTML, React, Next.js,
   Elementor and Figma; *Extract from page* does DESIGN.md, tokens, Tailwind and CSS variables.
   `node scripts/make-kit.mjs <url> <folder>` does all of it in one go, with the timings, a poster and a 20 second
   video (it needs Chrome for Testing and the built extension, like the MCP server).
2. In the dashboard press *New kit*. Then upload each file and choose who can download it: *Free*, *Free with
   sign-in* (a free account, which is how the gallery collects emails) or *Pro*.
3. Upload the video (MP4), the picture (1280 × 800) and the original's logo.
4. Fill in the credit: who made it, the original's address, its source code, its licence and the licence link. Add a
   note about sample content to swap (client logos, photos).
5. Write the animation prompt and the guide (Markdown). Enter the times from `made.json`, which the page shows as the
   "Extracted and made by StyleLift" timeline.
6. Tick **Shown**.

Each upload can be up to 200 MB (`STYLELIFT_KIT_MAX_MB`). Bigger files can be linked instead (Google Drive, Dropbox,
R2): visitors pass the same sign-in or Pro check, then go on to the link.

## Adding many sites

In the Kits tab, paste addresses under **Add many sites**, one per line, with an optional category after a comma
(`linear.app, SaaS`). Up to 500 at a time; sites already in the gallery or the queue are left out. Each one becomes a
hidden design system entry with its DESIGN.md, tokens, Tailwind theme, CSS variables, picture and icon, credited to
the site. Then either:

- press **Start on the server**: the hosted browser reads one site at a time (Browserless time, 20 to 40 seconds
  each; keep the page open on Render's free plan), or
- run `npm run bulk` in the StyleLift folder: Chrome on your computer reads them and sends the measurements to the
  site, which finishes them. It costs no Browserless time. It needs `STYLELIFT_ADMIN_KEY` in `.env.local`, the same
  key as the live site's. `npm run bulk -- --help` lists the options (`--watch`, `--show`, `--max`, `--site`).

Pages whose robots.txt asks bots not to read them are skipped. The queue stops before the storage fills:
`STYLELIFT_KIT_STORAGE_MB`, 450 by default on MongoDB (a site takes about 110 to 250 KB). Every design system page
says StyleLift isn't affiliated with the site and has a link for the owner to ask for its removal.

## Publishing a few a day

**Publish automatically** shows the hidden entries added in bulk gradually: up to the number a day you choose (5 to
begin with), spread over the day (UTC), oldest first. When you turn it on, the first one goes live straight away.
Before an entry goes live it's checked. It waits for you instead (*Needs a look*, with the reason in the table) when:

- its name looks like a block, sign in or error page ("Just a moment…", "Access denied", "Log in")
- its picture looks empty
- too little was measured, or there's no main button colour
- it opened another site than the one queued
- files are missing

Fix it (rename it, extract again) and it's checked again, or show it yourself. An entry you hide, or switch off after
it was shown, is *Kept hidden*: the schedule never shows it. *Publish the next one now* shows the next ready one at
once without using up the day's share. The schedule runs every few minutes while the server is awake, and any visit
wakes it (an uptime ping on `/healthz` keeps it on time). With `INDEXNOW_KEY` set on Render, each page is sent to Bing
and the other IndexNow search engines as it goes live; the sitemap has it straight away either way.

## Where things are kept

- **Built-in kits** ship with the site in `web/kits/<slug>/`: a `kit.json` and its files.
  `node scripts/pack-kit.mjs <make-kit folder> <slug> <about.json>` writes one. Editing a built-in kit in the
  dashboard saves your own copy; *Restore built-in version* goes back to the one in the code, and *Hide* takes it
  out of the gallery.
- **Kits added in the dashboard** go to MongoDB on Render: the details in `stylelift_kits` and the files in GridFS
  (`stylelift_kit_files`). Without MongoDB they go to the data folder (`STYLELIFT_DATA_DIR/kits`). The free Atlas
  plan holds 512 MB, so link big files rather than upload them.
- Page views and downloads per file are counted. The dashboard shows them, and PostHog gets `kit_download` and
  `kit_copy` events.

## Downloads

Free files are plain links. For sign-in and Pro files, the page asks the server for a link using the visitor's
account token. The server checks the account and returns a link signed for 5 minutes, which can't be changed to
another file or a later time. A visitor who isn't signed in is sent to `/account?next=/kits/<slug>`, and comes back
to the kit after signing in.

Tests: `node web/verify-kits.mjs`, `web/verify-bulk.mjs` and `web/verify-publish.mjs` (all part of `npm run test:web`).
