# StyleLift

> StyleLift turns a live website or a Figma design into an editable project, with its animations and its desktop, tablet and phone layouts, and exports it as HTML, React (Vite), Next.js (App Router), an Elementor template for WordPress, or Figma layers.

StyleLift has three parts:

- The web version at {{site}}: paste the address of a public page and get it back as a project, with nothing to install.
- The Chrome extension: captures the page open in your browser, including pages behind your own login, and keeps projects on your computer.
- StyleLift Studio: a visual editor for the captured page. Change text, styles, images and animation timing on desktop, tablet and phone artboards, ask the AI tab for edits, send a client a review link, then export.

What StyleLift keeps from a page: its layout at every screen size, fonts and images, and motion such as scroll effects, entrances, hovers, tickers, pinned sections and custom cursors. Motion is recorded from the running page and replayed with CSS plus a small script; live 3D scenes can keep running. The median pixel match between live pages and their exports is 97% on the sites we test, and how that is measured, including the sites that still beat StyleLift, is described in the blog post on measuring accuracy.

Figma works both ways: designs come in through the StyleLift plugin for Figma and open in Studio, and any captured page can go out to Figma as editable layers. AI assistants such as Claude Code, Claude Desktop and Gemini CLI can drive StyleLift through its MCP server.

Plans: Free (the web version, HTML export of single pages, animations, Studio for single pages, 15 AI edit credits a month, DESIGN.md), Pro (adds React, Next.js, Elementor and Figma exports, whole sites, publishing to Netlify, Vercel or GitHub, review links, the MCP server, 300 AI edit credits a month) and Team (Pro for up to 5 people). Current prices are on the pricing page.

StyleLift is meant for pages you own or have permission to use: your own sites, client sites with their agreement, templates you bought, and learning how layouts and animations are built. The code StyleLift writes belongs to you; the words, pictures, logos and fonts of a page still belong to whoever owns them.

Contact: {{site}}/contact
