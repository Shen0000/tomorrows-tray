# Tomorrow's Tray

Test 2

Demand intelligence for local food shops: **waste → Flashpoint QR/email surveys → owner action items → tomorrow's prep**.

Phase 2 adds open research with an explicit approval step and shop-scoped history. The dashboard is split into **Ops / Research / Insights** tabs. It builds on Clerk owner sign-in and private shop documents. See the [project spec](PROJECT_SPEC.md) for the roadmap.

For the hosted demo, follow the [Vercel and Prisma Postgres setup guide](DEPLOY_VERCEL.md).

## Run Tomorrow's Tray

1. Copy `.env.example` to `.env`. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` to your Clerk application's keys. Open research and local action items use SQLite and need no Flashpoint credentials (Anthropic is optional for richer action items / waste parsing).
2. Run `npm install`. For a fresh or Phase 1 SQLite database, run `npm run db:push` to create the Phase 2 tables. For an older Phase 0 database, back it up and run `npm run db:upgrade-phase1` first.
3. Run `npm run dev` and open [the home page](http://localhost:3000/). Sign in, save your shop name, ZIP, business type, time zone, and menu, then upload any SOP or menu documents in **Shop settings**.
4. Ask a question in **Open research** and choose saved evidence or a Flashpoint survey. Preview the quote, approve it, then reopen the result from **Research history**. Survey response sync lives under **Insights → Sync all responses**.

The upload supports UTF-8 `.txt`, `.md`, and `.csv` files and PDFs with selectable text. Files can be up to 256 KB and 60,000 extracted characters. PDFs can be up to 20 pages. The PDF parser runs locally on the server and requires Node.js 22.13 or newer. For a scanned or password-protected PDF, upload a text export or an unlocked text-based PDF. SQLite stores both the original file bytes and extracted text. Research uses bounded, redacted excerpts scoped to the signed-in owner's shop.

To link a Phase 0 seed shop to a specific account, set `TOMORROWS_TRAY_LEGACY_OWNER_USER_ID` (or legacy `SHELFPULSE_LEGACY_OWNER_USER_ID`) to that account's Clerk user ID before its first profile save. The configured user adopts the existing shop and its linked records. Other accounts start with their own shop.

## Run the seeded demo

Set both `TOMORROWS_TRAY_DEMO_MODE=1` (or `SHELFPULSE_DEMO_MODE=1`) and `MOCK_FLASHPOINT=1`, run `npm run db:push` and `npm run db:seed`, then start Next.js. Use this mode locally. With only `MOCK_FLASHPOINT=1`, Clerk stays enabled and Flashpoint calls use fixtures.

## Research costs

Open research offers two methods:

- **Analyze saved evidence** is $0. A plan captures relevant recent waste, SOP excerpts, and saved QR / email-list results. On approval, Tomorrow's Tray analyzes that evidence locally and drafts customer questions.
- **Flashpoint survey** uses the Flashpoint wallet plus the Claude orchestrator (same path as pulse). The approved cap is 2.50 USDC for design, SurveyCheck/QA, publish confirms, and optional Claude follow-ups. The app shows the public link and QR on that job. Share the link at the counter or send it via Flashpoint first-party email lists after picking the survey from history. An interrupted run can resume publishing the saved survey after approval.

**Insights → Sync all responses** pulls public-link frequencies for every shop survey via MCP wallet `tool_survey` (~$0.50 per survey when live). There is no Surveys REST analytics path and no late-day promo claim flow.

Wallet-funded dashboard actions reserve their cap against the persistent `DEMO_MAX_USDC` limit (default $10). Live pulse and first-party email sends use `tool_survey` (~$0.50/call); email invites have **no per-recipient USDC charge**, but Flashpoint enforces a weekly invite cap (default 100/team). Set `TOMORROWS_TRAY_ENABLE_PAID_RESEARCH=0` (or `SHELFPULSE_ENABLE_PAID_RESEARCH=0`) to keep the app in local mode. Mock fixtures use $0.

Flashpoint’s efficient survey path is **one** `tool_survey` brief (design + SurveyCheck + publish intent) then **`confirm`** on the same `conversation_id` (~$0.50 + ~$0.50). The orchestrator auto-drains **publish** confirms only — email/send gates always require an explicit owner Approve send. Incomplete publishes save as `DRAFT`; clicking pulse again finishes confirms.

### Env (server-only)

| Variable | Purpose |
| --- | --- |
| `WALLET_PRIVATE_KEY` | EVM key for Flashpoint wallet JWT + x402 |
| `FLASHPOINT_SURVEYS_BEARER_TOKEN` | Optional provider-issued bearer (publish checks only; analytics sync is MCP) |
| `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` | Claude orchestrator, waste parse, action items |
| `DATABASE_URL` | Prisma SQLite, e.g. `file:./dev.db` |
| `APP_ORIGIN` | Public app origin for links |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk public and server credentials for owner sign-in |
| `TOMORROWS_TRAY_LEGACY_OWNER_USER_ID` / `SHELFPULSE_LEGACY_OWNER_USER_ID` | Optional Clerk user ID allowed to adopt the Phase 0 seed shop |
| `TOMORROWS_TRAY_DEMO_MODE=1` / `SHELFPULSE_DEMO_MODE=1` | Use the seeded shop when mock Flashpoint is also enabled |
| `TOMORROWS_TRAY_ENABLE_PAID_RESEARCH=0` / `SHELFPULSE_ENABLE_PAID_RESEARCH=0` | Optional switch to disable live metered actions |
| `DEMO_MAX_USDC` | Aggregate Flashpoint budget for this SQLite database |
| `MOCK_FLASHPOINT=1` | Fixture research and mock survey data |
| `RUN_LIVE_FP=1` | Opt-in live Vitest suite |

Never put wallet or Anthropic keys in `NEXT_PUBLIC_*`.

## Scripts

| Script | What |
| --- | --- |
| `npm run dev` | Next.js App Router |
| `npm run build` / `start` | Production |
| `npm run db:push` / `db:seed` / `db:reset` | Prisma SQLite |
| `npm test` | Vitest unit + API + RTL (mocked Flashpoint, no USDC) |
| `npm run test:e2e` | Playwright with an isolated seeded SQLite database and mocked Flashpoint. Run `npx playwright install chromium` first. |
| `npm run test:live` | Opt-in live Flashpoint Vitest (`RUN_LIVE_FP=1`) |
| `npm run smoke` | Live wallet JWT + paid `demographics` (~$0.05) |
| `npm run orchestrator_test` | Live Claude ↔ MCP tool loop |

## Demo script

1. Seed shop → **Ops** tab: log waste (quick log and/or plain-language chat).
2. **Research** tab: **Generate pulse survey** → show QR modal; pick that survey in **Email list**, paste addresses, and **Approve send**.
3. **Insights** tab: action items + **Survey history**; click **Sync all responses**.
4. Ask a follow-up in **Open research**, approve a Flashpoint survey, and open its result from history (sync still lives under Insights).

## Architecture

```
Owner (Clerk) → landing / onboarding / shop-scoped dashboard
  → Route Handlers
      → Survey history + MCP sync-all: src/server/surveys.ts
      → Open research: src/server/research/* → Prisma / SQLite, Flashpoint MCP + x402
      → Fixed copilot actions: src/server/copilot/* → Flashpoint MCP + x402 + Anthropic
```

Tests inject doubles via `setResearchRunner`. CI default never spends USDC.

## Core libs (server-side)

- [`src/lib/flashpointClient.ts`](src/lib/flashpointClient.ts) — wallet JWT, MCP, x402, `maxBudgetUsdc`
- [`src/lib/orchestrator.ts`](src/lib/orchestrator.ts) — Claude (`claude-sonnet-5-5`) tool loop

```bash
npm run smoke              # ~$0.05 demographics
npm run orchestrator_test  # live multi-tool run
```

Artifacts: `artifacts/tools-list.json`, `artifacts/demographics.json`. Viz: `npm run viz` → [http://localhost:4173/viz/](http://localhost:4173/viz/).

## Flashpoint notes

Docs: [llms-full](https://docs.flashpoint.ai/llms-full.txt) · [quickstart](https://docs.flashpoint.ai/quickstart) · [auth](https://docs.flashpoint.ai/authentication) · [MCP](https://docs.flashpoint.ai/mcp-capabilities)

MCP tools: `tool_survey`, `panel`, `demographics`, `presentation`, `chat`, `payment_confirmation`. Wallet agents pay USDC on Base via x402; confirm gates need `"confirm"` + same `conversation_id`.
