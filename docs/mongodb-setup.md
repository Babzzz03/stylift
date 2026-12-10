# MongoDB Atlas for StyleLift

StyleLift uses MongoDB for account records, AI credit and daily spend totals, and Paystack test checkout state. The server keeps one shared state document and writes changes before replying. Use one Render web-service instance while this storage layout is in use.

## Create the database

1. Create a MongoDB Atlas project and a free shared cluster for development.
2. Create a database user with a strong password. Give it read/write access to the database used by StyleLift.
3. In Atlas Network Access, allow the outbound IP addresses shown for the Render service. Don't put the database password in source code, a GitHub issue, or this chat.
4. Copy the Atlas application connection string. StyleLift uses the `stylelift` database by default; you can override it with `MONGODB_DATABASE`.
5. In Render, open the `stylelift` web service's Environment settings and add `MONGODB_URI` with that connection string. Keep the value private.
6. Save the environment change and wait for Render to redeploy. The server logs should no longer say that accounts are off because `MONGODB_URI` is missing.

`render.yaml` declares `MONGODB_URI` as a secret environment value (`sync: false`), so Render asks for it rather than storing it in the repository.

## What happens to existing records

When the MongoDB collection is empty, startup imports `web/.data/ai-accounts.json` if that file exists, then MongoDB becomes the source of truth. Render's local filesystem may already have been reset, so only records still present in that file can be imported. New accounts and billing state are saved to MongoDB.

The current implementation uses one Render instance and one MongoDB state document. Keep the account ledger small, keep Atlas credentials private, and arrange regular backups before enabling live subscriptions. This is an initial durable store for development and test mode, not a high availability billing setup.

Reviews are still stored as local files and are not migrated by this change. Treat existing review links as temporary until review storage is moved to MongoDB too.

## Check the setup

- Open `https://stylelift.org/healthz`; it should return `{"status":"ok"}`.
- Open `https://stylelift.org/api/billing/status`; test billing stays disabled until its Paystack test key and plan codes are configured.
- Create an account through the app, redeploy the service, and confirm that the same account token still works.

Don't paste the `MONGODB_URI` value into logs or support messages.
