<p align="center">
  <img src="./public/brand/logo.png" alt="Tomorrow’s Tray logo" width="100%">
</p>
# Tomorrow’s Tray

**Know what to make before you bake.** Tomorrow’s Tray helps independent bakeries and cafés decide what to make tomorrow. Owners log what sold out and what was left over, ask customers what they would buy, and use both signals to make better prep decisions.

[Quick demo](#quick-demo) · [Visual architecture](#visual-architecture) · [Tech stack](#tech-stack) · [Run locally](#run-locally)

## Quick demo

| Screen | What to try |
| --- | --- |
| **Overview** | Log a sellout or leftover in Quick Log. Try “Sold out of croissants, 3 matcha lattes left” in the plain-language form. Today’s logs and recent history support editing and deletion. |
| **Research** | Ask “Should we bake a second batch of croissants?” Preview and approve a $0 plan using saved shop evidence, or choose a Flashpoint survey. The Pulse survey is a shortcut to a counter QR. An owner can also prepare and approve an email invite to their own list. |
| **Insights** | Select **Sync all responses**, expand a survey to see counts by answer, and review the numbered action items for tomorrow’s prep. |

In **Shop settings**, owners manage their profile, menu, ZIP code, and time zone. They can upload a menu or operating procedure as TXT, Markdown, CSV, or a PDF with selectable text. Uploads are capped at 256 KB and 60,000 extracted characters. PDFs are limited to 20 pages.

The seeded local demo uses sample Flashpoint results and simulates email sends. The [Vercel setup guide](DEPLOY_VERCEL.md) also uses fixtures for judging, with real Clerk sign-in and hosted persistence.

## Visual architecture

### Owner access and shop data

```mermaid
flowchart TB
    accTitle: Owner access and shop data
    accDescr: The React dashboard uses a Clerk session to access the Next.js server. Next.js uses Prisma for shop data and PDF.js for text extraction.
    Owner["Shop owner"] --> UI["React dashboard<br/>Tailwind CSS and QR rendering"]
    UI <--> App["Next.js on Node.js<br/>Vercel or localhost"]
    UI --> Clerk["Clerk sign-in"]
    Clerk -->|"Owner session"| App
    App <-->|"Shop records"| Data["Prisma<br/>SQLite locally<br/>Postgres on Vercel"]
    App -->|"Text extraction"| PDF["PDF.js"]
```

Next.js route handlers validate requests and use the Clerk session to resolve the owner’s shop before reading or writing its records. PDF extraction runs on the server. Prisma stores the original documents and extracted text, and research uses bounded, redacted excerpts where applicable.

### Live survey services

```mermaid
flowchart TB
    accTitle: Live survey services
    accDescr: Next.js coordinates Claude and Flashpoint. The server wallet authorizes charges, and shoppers answer on Flashpoint.
    Claude["Anthropic Claude"] <-->|"Tool plans and outputs"| App["Next.js server"]
    App <-->|"Survey calls and results"| FP["Flashpoint MCP"]
    App --> Pay["viem wallet and x402<br/>USDC on Base"]
    Pay -->|"Auth and payments"| FP
    FP --> Survey["Public survey<br/>QR link or email invite"]
    Survey <-->|"Views and answers"| Shopper["Shopper"]
```

The app executes Claude’s tool requests. The server wallet authenticates to Flashpoint and authorizes metered calls. Shoppers answer on Flashpoint, and the app saves synced response counts through Prisma.

### From a shop question to customer evidence

```mermaid
flowchart TB
    accTitle: Research from question to insights
    accDescr: The owner approves either local analysis or a Flashpoint survey. Synced public-link responses become evidence for prep decisions.
    Logs["Sellouts, leftovers<br/>and shop documents"] --> Plan["Open research<br/>previews a plan"]
    Plan --> Approve["Owner approves"]
    Approve -->|"Saved evidence"| Local["Local findings<br/>and survey draft"]
    Approve -->|"Flashpoint"| Publish["Draft and confirm<br/>publication"]
    Publish --> Share["Share QR or link<br/>Approve email separately"]
    Share --> Answer["Customers respond"]
    Answer --> Sync["Sync public-link responses"]
    Sync --> Insights["Insights inform prep decisions"]
```

Live publishing uses Flashpoint’s Model Context Protocol (MCP) survey tool. The app confirms publication on the same conversation and checks for live status before offering the public survey link. If confirmation is interrupted, it can resume the saved survey. The public-link sync requests customer responses with synthetic and recruited panels excluded.

## Tech stack

| Technology | Contribution |
| --- | --- |
| **Next.js App Router, React, TypeScript** | Runs the landing page, shop setup, and owner dashboard alongside the server API. |
| **Tailwind CSS, Lucide, qrcode.react** | Power the responsive interface, icons, and QR rendering for the Flashpoint public link. |
| **Clerk and Zod** | Clerk handles owner identity and sessions. Zod validates inputs and structured results. |
| **Prisma, SQLite, Prisma Postgres** | Persist shop profiles, waste logs, documents, research history, survey response snapshots, and spend reservations. SQLite supports local development. Prisma Postgres persists hosted data across deployments. |
| **PDF.js** | Extracts selectable text from PDFs in the app’s server runtime. |
| **Anthropic Claude** | Orchestrates live survey tool calls and can parse plain-language waste entries or generate action items. Local rules handle these text features in demo mode. Saved-evidence research runs locally. |
| **Flashpoint MCP, viem, x402** | Flashpoint provides surveys, first-party invitations, and response analytics. The server signs wallet authentication with viem and uses x402 to authorize metered Flashpoint calls in USDC on Base. |
| **Vercel and Node.js** | Vercel builds and hosts Next.js with the PostgreSQL Prisma schema. Node.js also runs the local app against the SQLite schema. |
| **Vitest, Testing Library, Playwright** | Cover server logic, API routes, React interactions, and full browser workflows against isolated SQLite databases and mocked Flashpoint. |

## Run locally

Use **Node.js 24**. For a fresh checkout, the seeded demo needs no Clerk, Anthropic, or wallet credentials.

```bash
npm ci
cp .env.example .env
npm run db:push
npm run db:seed
TOMORROWS_TRAY_DEMO_MODE=1 MOCK_FLASHPOINT=1 npm run dev
```

Open [localhost:3000](http://localhost:3000/). For owner sign-in locally, leave the demo switch off and add the Clerk keys from [`.env.example`](.env.example). Keep `MOCK_FLASHPOINT=1` if you want to sign in and use survey fixtures together. The [Vercel deployment guide](DEPLOY_VERCEL.md) covers Postgres setup and migrations.

```bash
npm test
npx playwright install chromium
npm run test:e2e
```

Live Flashpoint is opt-in. Publishing requires a funded wallet and an Anthropic key. Open research shows its 2.50 USDC approval cap before publishing. Pulse, email, and sync can incur tool charges, and the app reserves spend against an aggregate database budget. The [project spec](PROJECT_SPEC.md) records the original roadmap.
