# Flashpoint.AI hackathon

Research platform integration notes based on [Flashpoint.AI docs](https://docs.flashpoint.ai/llms-full.txt).

## Core libraries (server-side)

Project-agnostic modules (no domain UI):

- [`src/lib/flashpointClient.ts`](src/lib/flashpointClient.ts) — wallet JWT, MCP `listTools` / `callTool` with x402 + `maxBudgetUsdc`
- [`src/lib/orchestrator.ts`](src/lib/orchestrator.ts) — Claude (`claude-sonnet-5-5`) tool loop over Flashpoint MCP tools

Requires `WALLET_PRIVATE_KEY` and `ANTHROPIC_API_KEY` (see `.env.example`). Never expose these via `NEXT_PUBLIC_*`.

```bash
npm run orchestrator_test
```

## MCP + x402 smoke test

Standalone script that proves wallet JWT auth → MCP handshake → paid `demographics` via x402 USDC on Base (~$0.05).

```bash
cp .env.example .env   # set WALLET_PRIVATE_KEY (Base USDC-funded)
npm install
npm run smoke
```

Artifacts land in `artifacts/` (`tools-list.json`, `demographics.json`). Human OAuth MCP in Cursor is a no-payment alternative; this script is specifically for the wallet + x402 path.

### Visualize demographics

```bash
npm run viz
```

Open [http://localhost:4173/viz/](http://localhost:4173/viz/) to chart `artifacts/demographics.json`.

## What Flashpoint is

A research platform: natural-language brief → plan survey → recruit (synthetic or real panels) → analyze → export. Same domain model across Chat UI, MCP, and REST.

## Three entry points

| Surface | Best for | Auth |
| --- | --- | --- |
| Chat UI (`app.flashpoint.ai`) | Humans | Auth0 |
| MCP (`https://api.flashpoint.ai/mcp`) | Agents / apps driving research via tools | OAuth (humans) or wallet JWT + x402 USDC (autonomous) |
| REST (`https://api.flashpoint.ai/api/v1/...`) | Server-side survey CRUD / analyze / export | Bearer JWT (no static API keys) |

**Hackathon default:** MCP from Cursor/Claude, or call MCP tools from an app. Use REST when you need programmatic survey document control without the agent loop.

## MCP tools

Six top-level tools; survey work goes through one of them:

- **`tool_survey`** — all survey work via NL `brief` (+ optional `survey_id`, `conversation_id`). Internally ~150 tools (design, quotas, publish, Prolific/Dynata/Cint, analysis, export). Confirm gates on money/destructive actions; reuse `conversation_id`.
- **`panel`** — `create` / `create_and_run` synthetic personas (max 200), or `recruit` paid sample.
- **`demographics`** — census-backed place stats to ground panels.
- **`presentation`** — `.pptx` from analysis.
- **`chat`** — orchestrator for multi-domain / ads / maps / files; **not** for survey work.
- **`payment_confirmation`** — wallet agents only (x402).

Transport: MCP Streamable HTTP JSON-RPC `tools/call`. Humans on OAuth are subscription-billed; wallet agents pay per call (e.g. `tool_survey` $0.50, `panel` create $0.50 / create_and_run $0.60).

### Connect MCP (human OAuth)

```
https://api.flashpoint.ai/mcp
```

First tool call opens Auth0 login → team picker → 24h JWT bound to `(user_id, team_id)`.

## Core research loop

```
brief → tool_survey → draft survey
demographics → panel create (optional grounding)
draft + panel → panel create_and_run
responses → tool_survey analyze / export
analysis → presentation (.pptx)
```

Typical hackathon path: draft survey → optional `demographics` → synthetic `panel` `create_and_run` → crosstabs / AI summary → optional PPTX. Paid Prolific/Dynata/Cint needs confirm + Stripe (or x402 for agents).

## REST highlights

- Create: `POST /api/v1/surveys`
- Document model: Survey → Blocks → Questions (20+ types: select, grid, NPS, MaxDiff, conjoint, etc.)
- Lifecycle: draft → publish (gated by `surveycheck`) → pause / complete; versioned
- Analyze: frequencies, crosstabs, NPS, exports CSV/XLSX/DOCX/PDF
- Synthetic responses tagged `source=synthetic` and segmentable by `panel_id`

Example create:

```bash
curl -X POST https://api.flashpoint.ai/api/v1/surveys \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "name": "Brand Perception Study",
    "objective": "Understand buyer perception vs competitors",
    "language": "en",
    "subtype": "online",
    "audience_description": "US adults 25-54 who purchased SaaS in the last 12 months",
    "sample_size": 500,
    "survey_time_minutes": 12
  }'
```

## Auth takeaway

No API keys. Bearer JWT only.

- Human-driven hackathon app: MCP OAuth (team-scoped, 24h)
- Fully autonomous agent: wallet challenge → EIP-191 sign → 1h JWT + x402 on paid tools

```
Authorization: Bearer <token>
```

## Docs

- Full docs: https://docs.flashpoint.ai/llms-full.txt
- Quickstart: https://docs.flashpoint.ai/quickstart
- Auth: https://docs.flashpoint.ai/authentication
- API reference: https://docs.flashpoint.ai/api-reference
- MCP capabilities: https://docs.flashpoint.ai/mcp-capabilities
