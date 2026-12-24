# Partners: referral links and partner dashboards

Creators and affiliates get a link of their own and a dashboard of their own. You set each one's deal, see everyone's
numbers in the admin dashboard, and record what you've paid them. The code is `web/partners.mjs`; the tests are
`web/verify-partners.mjs` (part of `npm run test:web`).

## Many dashboards

- **Each partner** has their own dashboard at `https://stylelift.org/partners`. They sign in with the email you added
  them under (the same email code sign-in as `/account`) and see only their own link, numbers, referrals and payouts.
  People they referred appear as masked emails (`m•••@e•••.com`), never in full. It looks like `/admin`: a sidebar
  with **Overview** (their totals, link and code, goal and the last 30 days, as a chart or a table), **Referrals**
  (filtered by status) and **Payouts**. What each total counts is in its tooltip. The page is
  `web/site/pages/partners.html` with `"layout": "app"`, set in `web/site/app.html`; the script is
  `web/site/assets/partners.js`.
- **You** see every partner in `/admin` → **Partners**: totals, each partner's numbers, the referred accounts with full
  emails, payouts, and checks.

## Add a partner

1. Open `/admin`, sign in with the admin key, choose **Partners** → **New partner**.
2. Fill in their name, the email they'll sign in with, and a code (`ada` makes the link `https://stylelift.org/?ref=ada`).
3. Pick the deal. **Quick fill** has both deals from the campaign offer:
   - **$150 for 15 verified**: a fixed amount, paid once 15 verified subscribers are reached.
   - **$10 for each verified**: per subscriber, with no limit (or set **Most paid for**).
4. **What counts**: *Paying subscribers* (the default), or *Verified sign-ups* if the deal pays for free accounts.
5. **Hold before verified**: days a payment must stay unrefunded before it counts (14 by default).
6. **Premium access**: Pro (or Team) on the partner's own StyleLift account while the partnership runs, so they can
   make content from real use. It's applied when they sign in, and only to a free account. A paying customer's plan is
   never touched. Setting the partner to **Ended**, or access to **None**, takes it back.

Then send the partner:

- their link, `https://stylelift.org/?ref=<code>`. It works on any page, for example `/pricing?ref=<code>`.
- their code, for people who sign up inside the Chrome extension (Studio's sign-in has a **Referral code** field).
- the dashboard address, `https://stylelift.org/partners`, and the email to sign in with.

## What the numbers mean

| | |
|---|---|
| Clicks | Visits through the link. *Visitors* counts each browser once a day. Link preview bots aren't counted. |
| Sign-ups | Accounts that signed in with their email for the first time after coming through the link or code. |
| Subscribers | Referred accounts that paid for Pro or Team afterwards, and weren't refunded in full. |
| Verified | What the deal pays for: a subscriber whose first payment is older than the hold, or (for *Verified sign-ups*) a sign-up, one per person. |
| Earned | Per deal: amount × verified (up to the limit). Fixed deal: the amount, once verified reaches the target. |
| Owed | Earned minus the payouts you've recorded. |

How a visitor is credited:

- **On the website:** the link's code is remembered in that browser for 60 days. When they sign in or start a checkout
  on `/account`, the account is credited to the partner.
- **In the extension:** they type the partner's code in the sign-in form.
- **Neither:** if someone says a partner sent them, use **Count by hand** in the partner's details and enter their
  StyleLift email.

## Rules that keep it fair

- A customer counts once, for the first partner that claims them. A partner can't refer themselves.
- Someone who has already paid for StyleLift can't be claimed.
- A full refund removes a subscriber. A refund during the hold means they never become verified.
- *Verified sign-ups* counts one per person: `john.doe+1@gmail.com` and `johndoe@gmail.com` are the same person.
- Referrals are flagged in the admin when 3 or more come from one network. Use **Don't count** on fakes or duplicates;
  the partner sees them as "Not counted". **Count again** undoes it.
- **Paused** stops counting new visits and sign-ups but keeps what was counted. **Ended** does that too and removes the
  premium access.

## Paying partners

StyleLift doesn't send money. Pay the partner the way you agreed (bank transfer, Payoneer, PayPal), then open their
details and **Record payout** with the amount, date and method. It shows on their dashboard and lowers what's owed.
The note field stays private to you.

## Before a paid campaign starts

- **Live payments.** Checkout accepts Paystack and Stripe **test** keys only for now. Test payments don't count as
  subscribers on Render: a test card would otherwise make a free "subscriber". Until live billing is built, a deal for
  *paying subscribers* can't reach a verified subscriber, so either wait for live billing or use *Verified sign-ups*.
- **Email sign-in** must work in production (`RESEND_API_KEY` and `STYLELIFT_AUTH_FROM`, see `docs/sign-in.md`), or
  partners can't open their dashboard.
- **The extension's referral code field** ships with the next extension build sent to the Chrome Web Store.

## Settings

| Variable | |
|---|---|
| `STYLELIFT_SITE_URL` | The site address used in partner links. Default `https://stylelift.org`. |
| `STYLELIFT_PARTNERS_COUNT_TEST` | `1` counts test-mode payments as subscribers. On by default only off Render (local testing). |

## What's stored

- **For each partner:** their deal, payouts, and a count of clicks per day.
- **On a referred account:** which partner, when, how (link, code, or added by hand), whether it was a new sign-up, and a
  short salted hash of the network it came from (for the shared-network check). No IP addresses are stored.

The privacy page's *Partner links* paragraph describes this for visitors.
