# Publishing StyleLift for Figma — checklist and listing

Publishing happens from the owner's Figma account (Figma desktop app), and Figma reviews it before it goes public
(usually a few days). Everything below is ready to paste.

## Steps

1. `npm run build` (makes `figma-plugin/dist/`).
2. Figma desktop → **Plugins → Development → Manage plugins in development** → StyleLift → **Publish**.
3. Figma gives the plugin its real ID. Put it in `figma-plugin/manifest.json` (`"id"`, now `stylelift-import`) and
   rebuild, so every bundle the extension exports carries the published plugin.
4. Fill in the listing with the text below, add the cover (1920 × 960) and a few screenshots, choose a category
   (*Import & export* / *Design tools*), then submit for review.

## Listing

**Name:** StyleLift

**Tagline (≤ 100 characters):** Turn any web page into editable Figma layers — and your Figma frames into code.

**Description:**

StyleLift turns a web page into a real Figma design, and a Figma design back into a website.

Website → Figma
- Export a page from the StyleLift Chrome extension (This page → Figma) and open the .zip here.
- You get real layers, not a screenshot: frames where the page had them, editable text with its fonts, weights, sizes,
  line heights and links, pictures (fill, fit, tile or exact crop), vector icons and logos, strokes, radii, shadows
  and blurs.
- Auto Layout wherever the page's own layout reproduces the measured positions, so the design stays editable.
- The page's colours become variables and its type becomes text styles.

Figma → website
- Select frames and choose "Figma → StyleLift": the plugin packs them into a .stylelift.zip.
- Open it in StyleLift Studio ("Open a Figma design") and export the page as HTML, React or Next.js.

Private by design: the plugin reaches nothing online — everything it builds comes from the file you open.

Only import pages you own or have permission to use.

**Tags:** import, html, website, code, design system, auto layout, export, react

**Support contact:** the support email set for the StyleLift extension (VITE_SUPPORT_EMAIL).

## Before submitting

- [ ] Cover image (1920 × 960) and 3–5 screenshots: a page imported as layers; the Layers panel with Auto Layout; the
      variables and text styles; the Figma → StyleLift tab.
- [ ] Test once more in the Figma desktop app on a fresh file (fonts installed vs. missing).
- [ ] The manifest's `networkAccess` stays `["none"]` (reviewers check that the reasoning matches the behaviour).
