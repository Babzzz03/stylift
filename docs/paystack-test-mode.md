# Website billing test mode

Website billing is currently in test mode and cannot collect real payments. Paystack handles NGN checkout; Stripe Checkout handles a visitor's selected non-NGN currency. The displayed converted prices are estimates based on a daily reference rate, and the Stripe account must support the selected currency. Live billing is not enabled.

## Test prices

Create recurring plans in Paystack's **Test** environment using the exact NGN prices and intervals shown here:

| Plan | Interval | Amount |
| --- | --- | ---: |
| Pro | Monthly | ₦10,000 |
| Pro | Annually | ₦100,000 |
| Team | Monthly | ₦20,000 |
| Team | Annually | ₦200,000 |

The yearly price equals ten monthly payments. All prices are set in `web/prices.mjs`: US dollars are the base (Pro $7 monthly or $70 yearly, Team $15 monthly or $150 yearly) and naira is fixed, so make the Paystack test plans match these naira amounts exactly. A Paystack plan's amount can't follow a changed price: when the prices change, create new plans and replace the plan codes. Copy each generated plan code into its matching Render variable below. Stripe charges US dollars exactly and converts the dollar price to any other selected currency using the daily reference rate at checkout.

Which currency a visitor sees first is decided by the server (`web/geo.mjs`): the country the hosting network reports when it passes one on (Cloudflare's `cf-ipcountry`), then the browser's time zone, then the region in its language setting, then US dollars. A currency the visitor picks in the menu is kept in their browser and wins over all of these. Exchange Rate API attribution is shown wherever estimates appear.

## Render test environment

Configure MongoDB as described in [mongodb-setup.md](./mongodb-setup.md). Checkout remains off without durable MongoDB storage. Then set these values on the `stylelift` Render service. Never put a secret key in source control or in the extension:

| Environment variable | Value |
| --- | --- |
| `PAYSTACK_TEST_SECRET_KEY` | Paystack test secret (`sk_test_…`) |
| `PAYSTACK_TEST_WEBHOOK_SECRET` | Paystack test webhook signing secret (`whsec_…`) |
| `PAYSTACK_TEST_PLAN_PRO_MONTHLY` | Test plan code for Pro at ₦10,000 monthly |
| `PAYSTACK_TEST_PLAN_PRO_ANNUAL` | Test plan code for Pro at ₦100,000 yearly |
| `PAYSTACK_TEST_PLAN_TEAM_MONTHLY` | Test plan code for Team at ₦20,000 monthly |
| `PAYSTACK_TEST_PLAN_TEAM_ANNUAL` | Test plan code for Team at ₦200,000 yearly |
| `STRIPE_TEST_SECRET_KEY` | Stripe test secret key (`sk_test_…`) |
| `STRIPE_TEST_WEBHOOK_SECRET` | Stripe test webhook signing secret (`whsec_…`) |

Set the webhook endpoints in each provider's **Test** environment:

- Paystack: `https://stylelift.org/api/paystack/webhook`
- Stripe: `https://stylelift.org/api/stripe/webhook`

For Stripe, subscribe the endpoint to `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, and `customer.subscription.deleted`. Copy the endpoint's test signing secret to `STRIPE_TEST_WEBHOOK_SECRET`. The server grants access only after verifying a test checkout session and its subscription, and records recurring payments from verified invoice events. Enable the Stripe customer portal in the Stripe Dashboard so users can manage their subscriptions from `/account`.

Paystack verifies successful test transactions before granting access. The original plan variable names above remain supported; adding `_NGN` to the end is accepted too. Pro checkout becomes available after its two NGN test plan codes and test secret are set; Team appears after both Team codes are set too. Stripe checkout appears for non-NGN currencies when both Stripe test variables are set and MongoDB is connected. Save the Render environment changes and restart/deploy the service.

## Test the website flow

Visit `/pricing`, choose a currency and plan, and sign in with an email code at `/account`. NGN checkout uses Paystack; other selected currencies use Stripe. The account page lets a signed-in user view the plan and manage a test subscription. Test payments do not collect real money.

The Chrome extension's sandbox controls require a separate local build:

```sh
VITE_STYLELIFT_API=https://stylelift.org VITE_STYLELIFT_PAYSTACK_TEST=1 npm run build
```

The controls are marked as sandbox checkouts. Do **not** upload this build to the Chrome Web Store. Build the public release without `VITE_STYLELIFT_PAYSTACK_TEST`.

## Before any live billing

- Live billing needs separately reviewed implementations, live credentials and live webhooks; these integrations deliberately reject live keys.
- Obtain Paystack approval for NGN collections and verify the merchant's settlement and payout setup before accepting real payments.
- Confirm that the Stripe account country and payment configuration can present every currency offered by the site. Currency support varies by account country.
- Add clear payment, cancellation, renewal, and refund details to the Terms page and review those additions.
- Review the privacy policy's disclosure of billing email and transaction information sent to Paystack and Stripe.
- Use a production database plan with backups and recovery before keeping live billing records.
- Verify subscription, renewal, cancellation, and refund behavior in test mode before launch.

Paystack account operation and payment acceptance must be handled by an eligible adult and an approved business account holder.
