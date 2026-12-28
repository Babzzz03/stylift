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
- **Each scout** (someone who brings creators, see [Scouts](#scouts)) has their own dashboard at
  `https://stylelift.org/scouts`, in the same shell: **Overview**, **Creators** and **Payouts**.
- **You** see every partner in `/admin` → **Partners**: totals, each partner's numbers, the referred accounts with full
  emails, payouts, and checks. Scouts and creators' applications are in `/admin` → **Scouts**.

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

## Scouts

A scout introduces creators to the partner program and earns on the subscribers those creators bring. The code is
`web/scouts.mjs`; the tests are `web/verify-scouts.mjs` (part of `npm run test:web`).

**The deal** (the defaults match the scout agreement, each can be changed per scout):

- **$2 for every verified subscriber** of every creator they brought, with no limit. It isn't held to the creator's own
  target or cap. Their creators are usually on **$8** per verified subscriber, so StyleLift pays $10 for each in all.
- **A $5 bonus**, once, as soon as the first subscriber from their creators is verified. It's paid with the first payout.
- **Paid out from $5**: the scout can ask for a payout whenever they're owed $5 or more.

A *verified subscriber* means the same as for partners: someone the creator referred who paid for Pro or Team, wasn't
refunded in full, and whose first payment is older than the creator's hold (14 days unless set). For a scout it's
always a paying subscriber, even when the creator's own deal pays for sign-ups. Only payments made after the creator
was linked to the scout count, and none made after the scout was set to **Ended**.

**How creators are credited to a scout:**

1. The scout's link is `https://stylelift.org/partners/apply?via=<code>`. It opens the partner application page with
   "<scout> introduced you to StyleLift" on it. Visits are counted on the scout's dashboard.
2. A creator who applies through it is marked as that scout's. (Applying again changes the open application; the
   first scout keeps it.) You get an email for each new application at `STYLELIFT_NOTIFY_EMAIL`.
3. In `/admin` → **Scouts** → **Applications**, **Make partner** opens the partner form filled in from the
   application, with **Brought by** set to the scout and the deal at $8. Agree the deal with the creator, then save.
4. A partner who came another way can be linked by hand: the scout's details → **Link partner**, or **Brought by** in
   the partner's own form. **Unlink** stops their subscribers counting for the scout.

**Add a scout:** `/admin` → **Scouts** → **New scout**: name, the email they sign in with, a code, and the deal. Send
them their link and `https://stylelift.org/scouts`.

**The scout's dashboard** shows their link and code, link visits, the applications through their link (names only,
with where each one stands), their creators with each one's sign-ups, subscribers, verified subscribers and what the
scout earned from them, the last 30 days, and their payouts. They never see creators' emails, notes or earnings. A
person can be a partner and a scout at once; each dashboard links to the other.

**Payouts:** **Ask for a payout** on their dashboard (from the minimum, once until it's paid) emails you and shows in
the Scouts tab ("asked for $9"). Pay them the way you agreed, then **Record payout** in their details: that answers
the request and shows on their dashboard.

**Paused** stops their link marking new applications as theirs; their creators keep counting. **Ended** also stops
counting subscribers from that day. What they're owed stays either way.

## Settings

| Variable | |
|---|---|
| `STYLELIFT_SITE_URL` | The site address used in partner and scout links. Default `https://stylelift.org`. |
| `STYLELIFT_PARTNERS_COUNT_TEST` | `1` counts test-mode payments as subscribers. On by default only off Render (local testing). |
| `STYLELIFT_NOTIFY_EMAIL` | Who gets an email when a creator applies or a scout asks for a payout. Default `STYLELIFT_CONTACT_EMAIL`, else `stylelift01@gmail.com`. Sent with `RESEND_API_KEY` and `STYLELIFT_AUTH_FROM`. |

## What's stored

- **For each partner:** their deal, payouts, and a count of clicks per day.
- **On a referred account:** which partner, when, how (link, code, or added by hand), whether it was a new sign-up, and a
  short salted hash of the network it came from (for the shared-network check). No IP addresses are stored.
- **For each scout:** their deal, payouts, an open payout request, and link visits per day. On a partner: which scout
  brought them and since when.
- **For each application:** what the creator typed (name, email, where they post, audience, note), its scout and status,
  and the salted network hash. At most 500 are kept; declined ones make room first.

The privacy page's *Partner links* paragraph describes this for visitors.
