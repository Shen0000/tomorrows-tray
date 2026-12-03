# Deploy the judging app with Vercel and Neon

The `deploy/vercel` branch uses PostgreSQL for its Vercel build. In either checkout, `npm run dev`, `npm test`, and `npm run build` still use the SQLite schema. To return to SQLite in a checkout where you ran the Vercel build, run `npx prisma generate --schema prisma/schema.prisma` before starting Next.js.

## 1. Create the Neon database

1. Open the [Neon Console](https://console.neon.tech/) and create a Free project such as `tomorrows-tray-demo`. Choose an East US region if one is available near your Vercel functions.
2. Open **Connect**. Keep the default branch, database, and owner role selected. Choose a connection string display that starts with `postgresql://`; copy the URL itself, including its query parameters.
3. With **Connection pooling** on, copy the URL for `DATABASE_URL`. Its hostname contains `-pooler`. Turn pooling off and copy the second URL for `DIRECT_URL`. Both URLs point to the same database. Prisma uses the direct URL to apply migrations and the pooled URL to serve requests.

See [Neon’s connection guide](https://neon.com/docs/connect/connect-from-any-app) for the Connect dialog.

## 2. Create the tables once

From the `deploy/vercel` checkout, install dependencies with `npm ci` if needed. Use Node 24. Run this in zsh or Bash, then paste the unpooled URL and press Enter. The shell reads the URL without echoing it and makes it available only to the migration command.

```sh
(
  printf 'Paste the Neon direct URL, then press Enter: '
  IFS= read -r -s NEON_DIRECT_URL
  printf '\n'
  DATABASE_URL="$NEON_DIRECT_URL" DIRECT_URL="$NEON_DIRECT_URL" npm run db:migrate:vercel
)
```

Prisma should report that it applied `20261203000000_init`. A second run reports that there are no pending migrations. You can confirm that `Shop`, `BusinessDocument`, and `ResearchJob` appear under **Tables** in Neon. The migration creates an empty database for onboarding and demo data. Your local SQLite history stays in its own database.

## 3. Deploy from Vercel

Import the GitHub repository into Vercel, use the Next.js preset, and select `deploy/vercel` for this deployment. The repo root contains `package.json`, and `vercel.json` selects `npm run build:vercel`. If you reuse an existing Vercel project, check for a dashboard Build Command override. Use Node 24 and enable Fluid Compute.

Add these variables to the environment you deploy to. Use **Production** for the stable judging URL or **Preview** for a trial deployment.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Pooled Neon URL |
| `DIRECT_URL` | Unpooled Neon URL |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Your Clerk development instance’s `pk_test_…` key |
| `CLERK_SECRET_KEY` | The same instance’s `sk_test_…` key |
| `APP_ORIGIN` | Your hosted URL, such as `https://tomorrows-tray.vercel.app` |
| `MOCK_FLASHPOINT` | `1` |
| `TOMORROWS_TRAY_DEMO_MODE` | `0` |

Use the production domain shown in Vercel for the submission link. If the URL opens a Vercel team login, check **Settings → Deployment Protection** and test the stable production domain in an incognito window. In the app, sign in through Clerk, create a shop, log waste, upload a PDF with selectable text, and run saved-evidence research. Redeploy and reopen the shop to check that its records persist.

Flashpoint runs in fixture mode on this deployment. Live publishing may exceed the Hobby request limit and should run through a separate execution path before being enabled for judges.
