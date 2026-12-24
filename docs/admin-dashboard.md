# StyleLift admin dashboard

The dashboard is served at `/admin`. It shows:

- **Totals:** all accounts, signed in, Pro, Team, active subscriptions, and revenue over the last 30 days (after
  refunds), with pending checkouts and subscriptions that are ending.
- **Accounts:** search by email or account ID, filter by plan, and change an account's access plan by hand (marked
  "manual"; it doesn't charge, refund or cancel anything in Paystack).
- **Details** for one account (click its row): its sign-in and billing emails, signed-in devices, plan and this month's AI credits
  (with **Reset this month's credits**), its Paystack subscription (**Sync from Paystack**, **Cancel subscription**),
  its payments (**Refund**, all or part of one), and what an admin did to it.

Cancel stops renewals in Paystack; the customer keeps access until the end of what they paid for. Refund sends money
back through Paystack's refund API. Both work in Paystack test mode (live billing isn't built yet). The dashboard never
shows account tokens, their hashes, or Paystack secrets.

## Configure access

1. Keep `STYLELIFT_ADMIN_KEY` private. It must be at least 24 characters; a random key is recommended.
2. Set the same value in the project's ignored `.env.local` for local use and the Render `stylelift` service's Environment settings for the deployed dashboard.
3. Deploy the server code, then open `https://stylelift.org/admin` and enter the key. The browser keeps it only for the current tab session; sign out clears it.

`render.yaml` declares `STYLELIFT_ADMIN_KEY` as a secret value (`sync: false`). Never put it in Git, a URL, or a shared screenshot.

Customers can still cancel themselves through Paystack's subscription manager (Studio's AI tab → Manage subscription).

## Partners

The **Partners** tab lists referral partners (creators and affiliates) with their clicks, sign-ups, subscribers,
verified subscribers, earnings and what's owed. Add partners, set each deal, record payouts and stop counting a
suspicious referral there. Each partner has their own dashboard at `/partners`. See `docs/partners.md`.

## Layout

A sidebar switches between Accounts, Partners and Kits (on a phone, the Menu button opens them as a grid), with the
light or dark theme and sign out at its foot. Each section opens with its totals; the longer explanations sit
behind the small (i) buttons, and hovering a total explains what it counts. Click any row to open its details. In
Kits, ticking rows brings up a bar at the bottom to show, hide or delete them together (Escape clears the ticks).
The **Updated** pill at the top right shows when the numbers last loaded; its button loads them again. If a load
fails, one note at the top says so and the last numbers stay on screen.

The styles follow the website's design tokens (`web/site/assets/admin.css`), the shared helpers are in
`web/site/assets/admin-ui.js`, and the icons are Lucide's (ISC), served as one sprite from `ADMIN_ICONS` in
`web/server.mjs`.
