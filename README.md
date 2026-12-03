# ShelfPulse

Demand intelligence for local food shops: **waste → Flashpoint QR pulse → synthetic neighborhood baseline → late-day promo claim**.

Hackathon Phase 0 wedge on Next.js + Prisma SQLite + Flashpoint MCP (x402) + Claude. Product north star and schema live in [`PROJECT_SPEC.md`](PROJECT_SPEC.md).

## Quick start

```bash
cp .env.example .env
# Fill WALLET_PRIVATE_KEY (Base USDC), ANTHROPIC_API_KEY
# DATABASE_URL="file:./dev.db" and APP_ORIGIN=http://localhost:3000 are required

npm install
npm run db:push
npm run db:seed
npm run dev
```

Open [http://localhost:3000/dashboard](http://localhost:3000/dashboard).

**Cost warning:** Copilot chips `pulse_survey` (≤ ~$2) and `neighborhood_baseline` (≤ ~$0.70) spend real USDC via x402 unless `MOCK_FLASHPOINT=1`. Prep notes are local Claude only ($0 Flashpoint). Keep a few dollars of USDC on Base for demos.

Flashpoint’s efficient survey path is **one** `tool_survey` brief (design + SurveyCheck + publish intent) then **`confirm`** on the same `conversation_id` (~$0.50 + ~$0.50). The orchestrator auto-drains confirm gates so Claude does not burn extra paid redesign calls. Incomplete publishes save as `DRAFT`; clicking pulse again finishes confirms.

### Env (server-only)

| Variable | Purpose |
| --- | --- |
| `WALLET_PRIVATE_KEY` | EVM key for Flashpoint wallet JWT + x402 |
| `ANTHROPIC_API_KEY` | Claude orchestrator / prep notes |
| `DATABASE_URL` | Prisma SQLite, e.g. `file:./dev.db` |
| `APP_ORIGIN` | Origin for claim redirects (`/claim?response_id={{response_id}}`) |
| `MOCK_FLASHPOINT=1` | Use fixture orchestrator (no USDC) — useful for UI/e2e |
| `RUN_LIVE_FP=1` | Opt-in live Vitest suite |

Never put wallet or Anthropic keys in `NEXT_PUBLIC_*`.

### Tunnel for real phone QR → claim

Flashpoint complete redirects must hit a URL your phone can open:

1. Run `npm run dev`
2. Expose with ngrok / Cloudflare Tunnel HTTPS
3. Set `APP_ORIGIN` to that HTTPS origin and restart
4. Publish pulse survey so the redirect is `{APP_ORIGIN}/claim?response_id={{response_id}}`

## Scripts

| Script | What |
| --- | --- |
| `npm run dev` | Next.js App Router |
| `npm run build` / `start` | Production |
| `npm run db:push` / `db:seed` / `db:reset` | Prisma SQLite |
| `npm test` | Vitest unit + API + RTL (mocked Flashpoint, no USDC) |
| `npm run test:e2e` | Playwright against `next dev` with `MOCK_FLASHPOINT=1` |
| `npm run test:live` | Opt-in live Flashpoint Vitest (`RUN_LIVE_FP=1`) |
| `npm run smoke` | Live wallet JWT + paid `demographics` (~$0.05) |
| `npm run orchestrator_test` | Live Claude ↔ MCP tool loop |

## Phase 0 demo script

1. Seed shop → log 3 waste events (2 sold out, 1 leftover).
2. Copilot: **Generate pulse survey** → show QR modal.
3. Copilot: **Neighborhood baseline** → chart populates after sync/snapshots.
4. Copilot: **Tomorrow's prep notes** (local Claude).
5. Open `/claim?response_id=…` (from sync or a pending redemption) → one promo code.
6. Pitch: next is Clerk + SOP context + free-form research on the same Flashpoint loop.

## Architecture (MVP)

```
Browser (/dashboard, /claim)
  → Route Handlers
      → Prisma / SQLite
      → src/server/copilot/* (domain prompts + actions)
      → src/server/flashpoint/runResearch.ts façade
          → src/lib/orchestrator.ts + flashpointClient.ts  (agnostic)
              → Flashpoint MCP + x402 + Anthropic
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
