# StyleLift landing page — guide and inspiration

The page has one job: get a visitor to **see StyleLift work** within 10 seconds, then install it. Everything below
serves that. The site lives in `web/site/` (pages in `pages/`, shared nav and footer in `layout.html`; run `node web/server.mjs`, open http://localhost:8787). Artwork prompts: `docs/site-assets.md`.

## Positioning (keep this everywhere)

- Sell the time saved, not the features: *"Stop rebuilding layouts from scratch."*
- Prototyping, learning, moving **your own** sites into new code. Never "clone/copy any site" — that wording invites
  takedowns (Chrome Web Store) and the wrong customers.
- What only StyleLift does (say these out loud — competitors don't):
  1. **The animations come along** — scroll effects, entrances, hovers, Framer/Webflow/GSAP sites.
  2. **Tablet and phone layouts** captured and merged, not just the desktop.
  3. **A real editor** (Studio) before you export.
  4. **Figma both ways** and **Elementor** for WordPress people.
  5. **Works with AI assistants** (MCP) and gives them a DESIGN.md.

## The page, top to bottom

| # | Section | What makes it work |
|---|---|---|
| 1 | Hero: one-line promise + sub-line + the live "paste a URL" box + "Add to Chrome" | The demo *is* the hero. Promise ≤ 8 words. |
| 2 | Hero video (autoplay, muted, loop, 15–25 s) | Capture → Studio → React export, captioned. Put it right under the box. |
| 3 | "Works with" strip | Framer · Webflow · GSAP · WordPress · React · Next.js |
| 4 | Before / after slider | The live page on the left, the editable Studio artboard on the right, drag to compare. |
| 5 | How it works — 3 steps | Capture · Edit · Export, each with a 3–5 s looping clip instead of an icon. |
| 6 | Features — 6 cards | Lead with **animations included**. Short, concrete, no jargon. |
| 7 | Exports | A tabbed code sample (HTML / React / Next.js) — real code from a real capture. |
| 8 | Social proof | 3 short quotes from your first users (ask your first 20), counts ("2,300 pages captured"). |
| 9 | Pricing | Free / Pro / Team. One plan highlighted. Monthly ↔ yearly toggle later. |
| 10 | FAQ | Is it legal to use? Does it keep animations? Where does capture happen? Phone? What's in the export? |
| 11 | Final CTA + footer | Repeat the promise and the install button. Privacy, terms, responsible use. |

Mobile: the paste box first, the video second; everything else stacked. Visitors from TikTok/Reels land on phones.

## Inspiration — what to borrow

| Site | Borrow |
|---|---|
| [Screen Studio](https://screen.studio) | The product video **is** the page: big, early, autoplaying; every feature shown as a short clip. |
| [Linear](https://linear.app) | Calm dark design, crisp type, subtle motion on scroll; confident one-line headlines. |
| [Raycast](https://www.raycast.com) | Dev-tool polish; keyboard-first feel; screenshots framed like real app windows. |
| [html.to.design](https://html.to.design) | The closest product: a dead-simple "URL → Figma" promise and a single obvious action. |
| [v0](https://v0.dev) | A prompt/URL box as the hero; results shown immediately. |
| [same.new](https://same.new) | "Paste a URL" as the whole first screen — copy its clarity, not its wording. |
| [Framer](https://www.framer.com) | Interactive "see it work" sections — great reference for showing motion. |
| [Anima](https://www.animaapp.com), [Locofy](https://www.locofy.ai), [Builder.io](https://www.builder.io) | How design-to-code tools explain exports and frameworks. |

Galleries for more: [Land-book](https://land-book.com), [Lapa Ninja](https://www.lapa.ninja),
[SaaS Landing Page](https://saaslandingpage.com), [Godly](https://godly.website) — filter by SaaS / developer tools.

## Demo videos — the plan

All clips come from real StyleLift footage (recorded automatically from the extension in Chrome), edited with captions:

1. **Hero (20 s, 16:9 + 9:16):** a Framer site → Capture → Studio's three artboards → Export React → the code. Caption
   beats: "Any page you're working on" · "Layout, fonts, animations" · "Edit it" · "Export React".
2. **Animations (15 s):** the live site's scroll effects next to the exported copy doing the same.
3. **Figma (15 s):** a page → Figma layers with Auto Layout → back to code.
4. **Studio (15 s):** editing text and an animation's timing, three screen sizes at once.
5. **AI (15 s):** "Claude, get the DESIGN.md of this page and build a pricing page in its style."

Post one a day on X and TikTok/Reels/Shorts; put #1 in the hero, #2–#4 in "How it works", #1 in the Chrome Web Store
listing (YouTube link).

## Before it goes live

- [ ] Real prices, contact email, privacy policy and terms (the draft has placeholders).
- [ ] The Chrome Web Store link on every "Add to Chrome" button (`data-store-link` in the draft).
- [ ] Host it behind HTTPS with the Browserless token as a server secret (never in the page).
- [ ] Analytics that respect privacy (e.g. Plausible) — track paste-box tries → installs.
