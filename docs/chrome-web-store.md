# Chrome Web Store listing — draft

Positioning: a tool for **learning, prototyping and moving your own sites into new code** — never "copy other
people's websites". No "clone / copy / rip / steal" in the title or descriptions.

## Title (≤ 75 characters)

StyleLift – Website to Code (HTML, React, Next.js, Figma)

## Short description (≤ 132 characters)

Turn a web page into clean, editable HTML, React, Next.js or Figma — animations included. Prototype faster, learn from great design.

## Category

Developer Tools

## Full description

Go from a page you're working on to code you can build on — in a minute.

StyleLift reads a web page in your own browser and turns it into an editable project: the layout, fonts, pictures and
its animations (scroll effects, entrances, hovers — Framer, Webflow and GSAP sites included), plus its tablet and
phone layouts.

What you can do
• Export a page or a whole site as HTML, React (Vite), Next.js or an Elementor template
• Open it in StyleLift Studio: edit text, styles and animations visually, side by side at desktop, tablet and phone
  sizes, then export
• Send a page to Figma as real layers (text, Auto Layout, colour variables, text styles) with the StyleLift Figma
  plugin — and turn Figma frames back into code
• Get the page's design system as DESIGN.md, a Tailwind v4 theme, CSS variables or design tokens — ready for AI coding
  tools
• Preview the result before you download, and publish to Netlify, Vercel or GitHub

Built for frontend developers, freelancers and agencies prototyping and migrating their sites, designers handing off
to code, and anyone learning how real layouts and animations are built.

Private by design: pages are captured in your own browser; nothing is sent to a StyleLift server.

Please use it responsibly: capture and reuse only pages you own or have permission to use. Respect copyright and
trademarks — don't reuse other brands' logos, pictures or copy.

## Screenshots (1280 × 800, up to 5)

1. "A page → clean code in a minute" — the panel next to a page, the export menu open
2. Before / after — the live page beside StyleLift Studio's three artboards
3. Export options — HTML, React, Next.js, Elementor, Figma
4. A clean code sample (the React export in an editor)
5. Figma — the page as layers, the Layers panel with Auto Layout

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

Needs a privacy policy URL. Draft: StyleLift captures pages locally in the user's browser. It doesn't collect, sell or
send personal data or browsing history to StyleLift. Projects are stored on the user's computer (extension storage).
Publishing to Netlify / Vercel / GitHub happens only when the user connects an account and asks for it, directly
between their browser and that service.

## Before submitting

- [ ] Check whether the broad host permission can become optional (asked per site) — it shortens review and reassures
      users; the debugger permission will draw questions, so keep the justification above.
- [ ] Privacy policy page live on the landing site.
- [ ] Support email set (VITE_SUPPORT_EMAIL).
