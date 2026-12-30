# Chrome Web Store listing — draft

Positioning: a tool for **learning, prototyping and moving your own sites into new code** — never "copy other
people's websites". No "clone / copy / rip / steal" in the title or descriptions.

## Title (≤ 75 characters)

StyleLift – Website to Code (HTML, React, Next.js, Figma)

## Short description (≤ 132 characters; the manifest's description, which the store checks, is the same text)

Turn a web page into clean, editable HTML, React, Next.js or Figma, animations included. Prototype faster, learn from great design.

## Category

Developer Tools

## Full description

(No dashes in listing copy. This is the text pasted into the dashboard.)

Go from a web page to code you can build on, in a minute.

StyleLift reads a page in your own browser and turns it into an editable project: its layout, fonts, pictures and
animations, including scroll effects, entrances and hovers on Framer, Webflow and GSAP sites, plus its tablet and
phone layouts.

What you can do
• Export a page or a whole site as HTML, React (Vite), Next.js or an Elementor template
• Edit it in StyleLift Studio: change text, styles and animations visually at desktop, tablet and phone sizes side by
  side, then export
• Ask StyleLift's AI to edit a selected part of a page (optional)
• Send a page to Figma as real layers (text, Auto Layout, colour variables, text styles) with the StyleLift Figma
  plugin, and turn Figma frames back into code
• Get the page's design system as DESIGN.md, a Tailwind v4 theme, CSS variables or design tokens, ready for AI coding
  tools
• Preview the result before you download, and publish to Netlify, Vercel or GitHub

Free exports single pages as HTML, with Studio and the design system included. React, Next.js, Elementor, Figma, whole
sites and publishing come with Pro and Team.

Built for frontend developers, freelancers and agencies prototyping and moving their own sites to new code, designers
handing off to developers, and anyone learning how real layouts and animations are built.

Private by design: captures and saved projects stay in your browser. If you ask for an AI edit, StyleLift sends the
selected part of the page and your instruction to its server, which passes them to DeepSeek. See the privacy policy
for details.

Please use it responsibly: capture and reuse only pages you own or have permission to use. Respect copyright and
trademarks, and don't reuse other brands' logos, pictures or text.

## Screenshots (1280 × 800, up to 5)

Five composed screenshots are prepared at 1280 × 800 in `release/cws-screenshots/`. Each uses genuine StyleLift extension or Studio UI with a short feature caption:

1. `01-capture-pages.jpg` — capture a page into the extension
2. `02-measure-design.jpg` — inspect measured colors, type, and spacing
3. `03-responsive-studio.jpg` — edit desktop, tablet, and phone layouts
4. `04-visual-editing.jpg` — edit page content and recorded motion
5. `05-export-projects.jpg` — export code and design formats

Review them in the Web Store preview before submitting; do not claim a feature in the listing if it is not enabled and usable in the submitted release. `release/cws-screenshots/contact-sheet.jpg` is for internal review and should not be uploaded.

Plus a short promo video (YouTube) — 30–60 s of a real capture → Studio edit → export.

## Permissions — justification for the review form

| Permission | Why StyleLift needs it |
| --- | --- |
| `activeTab`, `scripting` | To read the page the user chose to capture (its layout, styles and pictures) when they click Capture. |
| `sidePanel` | StyleLift's controls live in Chrome's side panel next to the page. |
| `downloads` | To save the exported project (.zip / .json) the user asked for. |
| `storage` | To keep the user's Studio projects and settings on their own computer. |
| `debugger` | To capture the page's tablet and phone layouts (viewport emulation), record its intro animation from the first frame, take pictures of 3D scenes that can't be read back, and show the Preview — only while the user runs a capture or Preview, on that tab. |
| host access (`http://*/*`, `https://*/*`) | Captures work on any page the user opens, and the export downloads the page's own pictures and fonts so the project works offline. Single purpose: turn the page the user is on into an editable project. |

Single purpose statement: *Turn the web page the user chooses into an editable code or design project.*

## Privacy

Privacy policy URL: https://stylelift.org/privacy

The extension reads page content when the user starts a capture; captured projects are stored in Chrome on the user's
computer. It does not record browsing history or send ordinary captures to StyleLift. Optional AI edits send the
selected page section and instruction to StyleLift's server, then DeepSeek. The server also keeps an account identifier,
plan and monthly AI credit usage. Publishing to Netlify, Vercel or GitHub happens only when the user connects an account
and asks for it.

In the Web Store privacy fields, disclose website content and the account/usage information handled by these optional
features. Make the dashboard declarations match the live privacy policy and the extension's in-product disclosures.

## Before submitting

- [ ] Check whether the broad host permission can become optional (asked per site) — it shortens review and reassures
      users; the debugger permission will draw questions, so keep the justification above.
- [x] Review and approve the live privacy policy; the stale internal draft note has been removed.
- [x] Review and approve the live Terms page; the stale draft banner has been removed.
- [x] Set the support contact to `stylelift01@gmail.com`; verified on the live contact page.
- [x] Prepare four actual product screenshots at the Chrome Web Store's 1280 × 800 size in `release/cws-screenshots/`.
- [x] Set `DEEPSEEK_API_KEY` in Render; the live AI route is now enabled (an unauthenticated check returns 401, not the prior 503/off response).
- [ ] Make one successful AI edit in the extension before advertising AI edits; a live edit uses the configured API and may consume credits.
- [x] Keep review links out of the launch listing; the current extension says they aren't available yet.
- [x] Build the release with `npm run release` (below), not by hand.

## Making a release

```sh
npm run release                      # the zip of the pushed commit, as it is (same version)
npm run release -- --bump patch      # 0.2.0 → 0.2.1: makes a "Release 0.2.1" commit first (push it after uploading)
npm run release -- --version 0.3.0   # a version of your choosing
npm run release -- --check <zip>     # only checks a zip (or a folder) you already have
```

It builds a clean checkout of the commit (so nothing uncommitted gets in), with the settings in `.env.local` that the
extension needs (`VITE_SUPPORT_EMAIL`, `VITE_POSTHOG_PROJECT_TOKEN`, `VITE_POSTHOG_HOST`) and the server forced to
`https://stylelift.org`, runs `npm test` there, then checks the build and the zip as written: one `manifest.json`, the
description within 132 characters, the 128 px icon, every file the manifest names, no file names starting with `_`, the
settings above really in the code, and no server key from `.env.local` anywhere in it. The zip lands on the Desktop as
`stylelift-<version>-chrome-web-store.zip`. Nothing is uploaded or pushed; it prints what to do next.

A version the store already has can't be uploaded again: use `--bump patch` for each new upload.

Browser tests and the screenshot tools load `dist-test/` (`npm run build:test`), never `dist/`: `npm run build` takes the
live server address and the analytics key from `.env.local`, so a test on it would make accounts and AI edits on
stylelift.org and send analytics. scripts/test-build.mjs picks the folder and stops with a clear message when the test copy
is missing, older than the code, or talks to the live site. `SL_DIST=dist SL_LIVE_BUILD=1` loads the release build on
purpose (never in the AI and review tests, which have their own server).
