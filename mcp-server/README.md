# StyleLift MCP server

Lets AI assistants use StyleLift: capture a web page (or a whole site) as an editable project, or read its design
system. The work is done by the StyleLift extension itself, so the results are the same as its panel's buttons —
Framer, Webflow and GSAP animations, tablet and phone layouts, fonts and pictures included.

Only capture sites you own or have permission to copy.

## Tools

| Tool | What it does |
| --- | --- |
| `stylelift_export_page` | One page as `html`, `react`, `nextjs`, `elementor`, `figma`, `single-file` or `live-mirror`. Returns where the files were saved, unpacked. |
| `stylelift_export_site` | A whole site (up to `pages` pages) as `html-site`, `nextjs-site` or `single-file-pages`. |
| `stylelift_design_system` | The page's design system as `design-md` (DESIGN.md), `tailwind` (a Tailwind v4 theme), `css-variables` or `design-tokens`. |
| `stylelift_setup_check` | Says whether everything StyleLift needs was found. |

Exports are saved under `~/StyleLift/exports/<site>/<date>-<format>/` (change it with `STYLELIFT_OUT`).

## Setup

1. Build StyleLift once (in the StyleLift folder): `npm install && npm run build`
2. Install the server's packages: `cd mcp-server && npm install`
3. Chrome for Testing (branded Chrome no longer loads extensions this way): `npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer`
4. Add the server to your assistant. Use full paths — apps started from the Dock don't see your shell's `PATH`.
   Find yours with `which node` and `pwd` (in `mcp-server`).

**Claude Code**

```sh
claude mcp add stylelift -- /usr/local/bin/node /path/to/style-lift/mcp-server/server.mjs
```

**Claude Desktop** — Settings → Developer → Edit Config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "stylelift": {
      "command": "/usr/local/bin/node",
      "args": ["/path/to/style-lift/mcp-server/server.mjs"]
    }
  }
}
```

**Gemini CLI** — `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "stylelift": {
      "command": "/usr/local/bin/node",
      "args": ["/path/to/style-lift/mcp-server/server.mjs"]
    }
  }
}
```

**ChatGPT** connects only to MCP servers on the internet (HTTPS), not to programs on your computer — not supported yet.

Then ask, for example: *"Use StyleLift to export https://example.com as a Next.js project"*, or *"Get the DESIGN.md of
https://example.com and build a pricing page in that style."*

## Settings (environment variables)

| Variable | Default |
| --- | --- |
| `STYLELIFT_OUT` | `~/StyleLift/exports` |
| `STYLELIFT_DIST` | the `dist/` folder next to `mcp-server/` |
| `STYLELIFT_CHROME` | the newest Chrome for Testing in `~/.cache/puppeteer` |

## How it works

`server.mjs` is the MCP server (stdio). `driver.mjs` starts Chrome for Testing with the StyleLift extension on first
use (a window opens — leave it in front: Chrome slows hidden windows), opens the page at 1440 × 900 and clicks the
panel's buttons; the browser closes after 10 minutes without work. One job runs at a time. Test: `npm run test:mcp`
in the StyleLift folder (after `npm run build:test`).
