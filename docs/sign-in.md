# Sign-in

StyleLift accounts can be signed in, so a plan and its credits follow the person to every device. Trying StyleLift
needs no account: Studio makes an anonymous free account the first time it needs one. Signing in is asked for when
buying a plan, and offered in Studio's AI tab. The first sign-in keeps the browser's anonymous account (its credits and
plan); signing in on another device reaches the same account.

Two ways in, both handled by `web/auth.mjs`:

- **A 6-digit code by email.** Valid for 10 minutes and 5 tries, stored only as a hash.
- **Continue with Google.** Studio opens Google's sign-in in Chrome's own window (`chrome.identity`), and the server
  checks the ID token against Google's signing keys.

## What you need to set up

### 1. An email service for the codes (Resend)

1. Make an account at resend.com (the free tier sends 3,000 emails a month).
2. Domains → Add domain → `stylelift.org`. Resend shows DNS records (SPF, DKIM, and a return path).
3. Add those records where stylelift.org's DNS is managed (Spaceship, or wherever the domain points). Wait until Resend
   shows the domain as verified. Without this, the codes land in spam or aren't delivered.
4. API Keys → Create API key (sending access only).
5. On Render, `stylelift` service → Environment, add:

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | the key from step 4 (`re_…`) |
| `STYLELIFT_AUTH_FROM` | `StyleLift <hello@stylelift.org>` (any address at the verified domain) |

Email sign-in turns on by itself once both are set (`GET /api/auth/config` says `"email": true`).

### 2. Google sign-in

1. In Google Cloud Console, make a project (or use one), then APIs & Services → OAuth consent screen: External,
   app name StyleLift, the support email, and the scopes `openid` and `email`. Publish it.
2. Credentials → Create credentials → OAuth client ID → type **Web application**.
3. Authorized redirect URIs: `https://<extension id>.chromiumapp.org/` for each StyleLift build that should offer
   Google: the Chrome Web Store ID once listed, and your unpacked test build's ID (shown on `chrome://extensions`).
4. On Render add `GOOGLE_CLIENT_ID` = the client ID (`….apps.googleusercontent.com`). Several, comma separated, if
   you make more than one client.

Studio shows "Continue with Google" once the server reports a client ID.

### 3. Data

The account's email is kept with the account (MongoDB on Render). Nothing else about the person is stored. The privacy
page should mention sign-in emails before this goes live.

## Local development

Without an email service, `STYLELIFT_AUTH_OUTBOX=/tmp/outbox.jsonl` writes each sign-in email to that file instead of
sending it (read the code from there). It is ignored on Render, so it can't run in production.

## Tests

- `node web/verify-auth.mjs`: the server half: codes, wrong and used-up codes, a first sign-in keeping the account,
  a second device, Google ID tokens (signed with a stand-in key), signing out, the admin seeing the email.
- `node scripts/verify-ai-studio.mjs`: signing in inside the real Studio, end to end.
