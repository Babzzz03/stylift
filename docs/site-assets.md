# Website artwork: prompts for ChatGPT

The site already has a slot for each picture below. Until a file exists, the page shows a drawn version; once you save
the file into `web/site/assets/img/` under the listed name, it appears on its own (no code change). Any format is fine:
send the files over and they'll be converted to WebP and sized.

All brand logos (React, Next.js, Figma…) are real logos already in the site, and the icons are Lucide. Don't generate
logos.

## The icon set (10 files, used on the home and contact pages)

In the site now (as WebP, 256 px). To make a new one in the same style, paste this, then one subject per image:

> Create a single 3D icon of [SUBJECT]. Style: soft glossy clay and frosted glass, rounded friendly shapes, a periwinkle
> blue (#6E8BFF) to deep blue (#4F6AE6) gradient with white highlights, a subtle inner glow, soft studio light from the
> top left, three quarter view, centered with even padding on all sides, premium SaaS look. No text, no letters, no
> logos. Background: fully transparent. Export as a PNG with a real alpha channel. Do not draw a checkerboard, a white or
> grey backdrop, a floor, or a shadow on the ground. The icon floats on nothing. Size: 1024 × 1024.

If the checkerboard still shows: "The checkerboard is painted into the image. Make the background truly transparent with
an alpha channel and send the PNG again." The site draws the soft shadow under each icon itself.

| File | Subject |
|---|---|
| `icon-motion.png` | a glossy diamond shaped keyframe sitting on a curved motion path, with two smaller diamonds trailing behind it |
| `icon-devices.png` | a laptop, a tablet and a phone standing together, their screens showing simple blue layout blocks |
| `icon-editor.png` | a pen tool cursor editing a small floating card that has a blue selection box with corner handles |
| `icon-designers.png` | three translucent rounded sheets stacked and floating above each other, like design layers |
| `icon-developers.png` | an angle brackets code symbol made of glossy blue glass |
| `icon-agencies.png` | a sleek briefcase with a small glowing blue diamond badge on it |
| `icon-wordpress.png` | a small website window with a plug connecting into it |
| `icon-support.png` | a rounded speech bubble with three dots |
| `icon-ideas.png` | a glowing light bulb |
| `icon-owners.png` | a shield with a check mark |

## Hero background (`hero-glow.webp`, behind the headline)

> Wide background for a SaaS landing page hero. Very light off white background (#F5F6F8). Translucent frosted glass
> panels shaped like web page sections (rounded rectangles of different sizes) float and lift upward from the bottom
> left and bottom right corners, softly lit by periwinkle blue (#6E8BFF) light, with faint blue light trails curving
> upward. The whole center and top center must be completely empty and plain, for a headline. Airy, calm, premium,
> minimal, subtle depth of field. No text, no logos, no interface details. Wide format, about 2400 × 1400.

## Blog covers (dark, 16:10, about 1600 × 1000)

Style for all three:

> Dark navy background (#0B0C12), minimal premium tech illustration, soft bloom and glow, periwinkle blue (#6E8BFF)
> light. No text, no numbers, no logos, no robots.

| File | Subject |
|---|---|
| `cover-animations.webp` | a glowing motion path curving across the frame with four diamond shaped keyframe markers on it, and a translucent glass card sliding along the path with a soft motion blur trail |
| `cover-measure.webp` | two translucent glass frames of the same website layout overlapping slightly, one outlined in white and one in mint green (#4FD99B), with a fine pixel grid and a precise measuring crosshair |
| `cover-mcp.webp` | a friendly abstract orb of soft light connected by glowing lines to a floating glass browser window and a small palette of color swatches, like an assistant reading a design system |

## Final call to action background (no longer artwork)

Drawn in CSS since 2026-12-22 (`.final` in site.css: a night sky with faint stars and a fading grid, a planet's horizon
with a bright rim and violet, blue and cyan light rising off it, and the StyleLift mark on a light tile), so it is the
same on all 14 pages that end with it and needs no image. `cta-glow.webp` is no longer used.

## Not needed from ChatGPT

- **The social share image** (when a link is posted on X, LinkedIn, WhatsApp): better made from the real page with exact
  text; it can be rendered from the site itself.
- **Product screenshots** (side panel, Studio, Figma plugin): these should be real captures of StyleLift, recorded from
  the extension, not generated. Real screens are what make a product page believable.
