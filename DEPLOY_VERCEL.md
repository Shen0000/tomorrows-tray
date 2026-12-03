# Deploy the judging app with Prisma Postgres on Vercel

The `deploy/vercel` branch uses PostgreSQL for its Vercel build. In either checkout, `npm run dev`, `npm test`, and `npm run build` still use the SQLite schema. To return to SQLite in a checkout where you ran the Vercel build, run `npx prisma generate --schema prisma/schema.prisma` before starting Next.js.

## 1. Connect Prisma Postgres in Vercel

1. In the Vercel project, open **Storage** and select **Prisma Postgres**. Create a Free database, or open the one you already created, and connect it to the project's **Production** environment for judging.
2. Under **Settings → Environment Variables**, check that the integration added `DATABASE_URL` and `DATABASE_URL_POOLED` for Production. Prisma CLI uses the direct `DATABASE_URL`. App requests prefer `DATABASE_URL_POOLED` and fall back to the direct URL if the pool URL is absent.
3. If you entered credentials for another database earlier, remove those project variables before connecting the integration. The integration manages its own variables.

See [Prisma's Vercel Marketplace guide](https://www.prisma.io/docs/guides/postgres/vercel) for the connection settings.

## 2. Create the tables once

From the `deploy/vercel` checkout, install dependencies with `npm ci` if needed. Use Node 24. In the database's connection settings, copy the direct PostgreSQL URL from the Prisma Postgres resource connected to Production. Its host is `db.prisma.io`. Run this in zsh or Bash, then paste the URL and press Enter. The shell reads the URL without echoing it and makes it available only to the migration command.

```sh
(
  printf 'Paste the Prisma Postgres direct URL, then press Enter: '
  IFS= read -r -s PRISMA_DIRECT_DATABASE_URL
  printf '\n'
  DATABASE_URL="$PRISMA_DIRECT_DATABASE_URL" npm run db:migrate:vercel
)
```

Prisma should report that it applied `20261203000000_init`. A second run reports that there are no pending migrations. The tables include `Shop`, `BusinessDocument`, and `ResearchJob`. The migration creates an empty database for onboarding and demo data. Your local SQLite history stays in its own database.

## 3. Deploy from Vercel

Import the GitHub repository into Vercel, use the Next.js preset, and select `deploy/vercel` for this deployment. The repo root contains `package.json`, and `vercel.json` selects `npm run build:vercel`. If you reuse an existing Vercel project, check for a dashboard Build Command override. Use Node 24 and enable Fluid Compute.

Add these variables to the environment you deploy to. Use **Production** for the stable judging URL or **Preview** for a trial deployment.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Your Clerk development instance’s `pk_test_…` key |
| `CLERK_SECRET_KEY` | The same instance’s `sk_test_…` key |
| `APP_ORIGIN` | Your hosted URL, such as `https://tomorrows-tray.vercel.app` |
| `MOCK_FLASHPOINT` | `1` |
| `TOMORROWS_TRAY_DEMO_MODE` | `0` |

Use the production domain shown in Vercel for the submission link. If the URL opens a Vercel team login, check **Settings → Deployment Protection** and test the stable production domain in an incognito window. In the app, sign in through Clerk, create a shop, log waste, upload a PDF with selectable text, and run saved-evidence research. Redeploy and reopen the shop to check that its records persist.

Flashpoint runs in fixture mode on this deployment. Live publishing may exceed the Hobby request limit and should run through a separate execution path before being enabled for judges.

## Troubleshoot browser requests

Open the browser developer tools, select **Console**, and filter for `[tray:api]`. Entries show the request number, method, API path, HTTP status, elapsed time, and Vercel request ID when available. Pulse survey results include reported spend and individual Flashpoint tool charges when the run reports them. Research approvals, survey syncs, and document uploads log a short result summary. For provider logs while a survey is running, use the **Logs** tab in Vercel.
