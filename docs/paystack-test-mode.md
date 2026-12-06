# Paystack test mode

This integration is a sandbox for development. It accepts `sk_test_` credentials only and does not enable live payments. The public Chrome Web Store build must be built without `VITE_STYLELIFT_PAYSTACK_TEST=1`.

## Plans used by the test checkout

The existing StyleLift pricing page lists Pro at $9 monthly and $90 annually. Create these two plans in Paystack's **Test** environment, with USD currency and the matching intervals. Team is not included because its current pricing page uses a contact-sales flow.

## Render test environment

Add these test values to the `stylelift` Render service. Never put a secret key in source control or in the extension:

| Environment variable | Value |
| --- | --- |
| `PAYSTACK_TEST_SECRET_KEY` | Paystack test secret (`sk_test_…`) |
| `PAYSTACK_TEST_WEBHOOK_SECRET` | Paystack test webhook signing secret (`whsec_…`); the legacy signed header is also accepted while Paystack sends it |
| `PAYSTACK_TEST_PLAN_PRO_MONTHLY` | Test plan code for Pro at $9 USD, monthly |
| `PAYSTACK_TEST_PLAN_PRO_ANNUAL` | Test plan code for Pro at $90 USD, annually |

Set the Paystack test webhook URL to `https://stylelift.org/api/paystack/webhook`. The server verifies successful transactions with Paystack before granting test Pro access. Test checkout is enabled only when both test plan codes and a test secret key are present.

Paystack lists USD as available in Nigeria, but the merchant account must have that currency enabled. If Paystack has not enabled USD on the account, the test plans need to use a different agreed currency and the listed prices must be updated before testing. See [Paystack supported currencies](https://paystack.com/docs/v2/api/supported-currencies).

## Build a local test extension

With the test values configured on the backend, build a separate unpacked test extension:

```sh
VITE_STYLELIFT_API=https://stylelift.org VITE_STYLELIFT_PAYSTACK_TEST=1 npm run build
```

The test controls appear in Studio's AI panel. They are labeled as sandbox checkouts. Do **not** upload this build to the Chrome Web Store. Build the public release without `VITE_STYLELIFT_PAYSTACK_TEST`.

## Before any live billing

- Move account, subscription, and webhook-event state to durable storage. Render's current free service stores these records on an ephemeral filesystem; its free Postgres expires after 30 days. See [Render's storage FAQ](https://render.com/docs/faq).
- Add and review payment, cancellation, renewal, and refund terms. The current Terms page still has a draft note.
- Update the privacy policy to disclose the billing email and transaction details sent to Paystack, then review the updated policy before publishing checkout.
- Set up live Paystack plans, credentials, webhook signing secret, and currency activation only after the merchant account is approved.
- Run and verify end-to-end test-mode checkout and cancellation, then remove the test-only UI before building the public extension.
