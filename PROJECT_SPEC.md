# Project: Tomorrow's Tray — Demand Intelligence for Local Food Shops

Tomorrow's Tray helps independent bakeries, boba shops, and similar local food businesses turn **store context + customer research** into actionable prep and sales decisions. Flashpoint.AI runs surveys and synthetic baselines; Claude plans research and synthesizes results into the dashboard alongside the shop’s own data.

This document has two layers:

1. **Product north star** — multi-tenant research OS for local businesses  
2. **Hackathon MVP (Phase 0)** — waste → QR survey → synthetic baseline → claim promo (executable demo wedge)

---

## 0. Product north star

### Vision

Business owners **sign in (Clerk)**, upload basic business context (profile, menu, **SOPs / ops docs**), then ask natural-language questions (“Why isn’t matcha selling after 2pm?”, “How do we clear croissants without killing morning margin?”). Claude uses that context to design Flashpoint research, field it to **real customers** (default: counter QR / first-party), sync results, and render a dashboard that combines **survey insights ∪ store ops data ∪ recommendations**.

### Core loop (north star)

```text
Clerk shop  →  profile + SOP context in our DB
      →  owner ask (NL) → plan + budget quote → owner approve
      →  Flashpoint MCP (tool_survey / panel / demographics) via server-only client
      →  sync responses → dashboard cards + research history
```

### Respondent strategy (be precise)

| Phase | “Real customers” means |
| --- | --- |
| MVP / default | Customers who scan the **counter QR** (Flashpoint public link) |
| Phase 2+ | QR + Flashpoint first-party email lists (`create_email_list` / `send_email_list`, confirm-gated; no per-recipient USDC) |
| Later optional | Paid panels (Prolific / Dynata / Cint) — slower, costlier, confirm/checkout heavy |

Do **not** imply every free-form ask immediately fields a paid panel study.

### Context & secrets rules

- SOPs and docs are stored in **our** app (DB + blob). Flashpoint MCP does **not** accept arbitrary file uploads from chat; inject **sanitized excerpts** into Claude’s system/user prompt.
- Claude always receives: shop profile + SOP excerpts + recent metrics + user ask.
- Flashpoint only receives: survey/panel briefs (never Clerk session tokens; avoid pasting secrets into briefs).
- All Flashpoint + Anthropic calls stay in **Route Handlers / server code**. Never `NEXT_PUBLIC_*` for `WALLET_PRIVATE_KEY` or `ANTHROPIC_API_KEY`.

### Phased roadmap

| Phase | Goal |
| --- | --- |
| **0 — Hackathon MVP** | Seeded shop, waste quick-log, fixed copilot chips, QR survey, synthetic baseline, snapshot charts |
| **1 — Auth + context** | Clerk, `Shop.ownerUserId`, onboarding, `BusinessDocument` SOP upload → text into orchestrator context |
| **2 — Open research** | Free-form asks, `ResearchJob`, quote → approve → run, job history |
| **3 — Rich store data** | CSV/POS (or `StoreMetric`) imports; fuller dashboard synthesis; optional paid panels |

---

## 1. MVP product overview (Phase 0)

Hackathon wedge. **Single demo shop** (no Clerk yet). Capture **unmet demand** (sold out early) and **end-of-day surplus** via quick waste logs, then turn those logs into Flashpoint QR surveys + a synthetic neighborhood baseline so owners can adjust prep—not just read POS sales.

This foreshadows the north star:

- Waste log = first **store data** feed  
- Pulse survey = first **ask Flashpoint about a product problem**  
- Prep notes = first **synthesize into advice**  
- Seeded shop = stand-in for Clerk until Phase 1  

Tomorrow's Tray MVP:

1. Logs leftovers / sold-outs in a few taps.  
2. Generates a short customer pulse survey (Flashpoint public link + counter QR).  
3. Runs a synthetic neighborhood panel for instant baseline charts.  
4. Surfaces survey history under Insights and syncs responses via MCP for prep decisions.

## 2. Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js App Router, TypeScript |
| UI | Tailwind CSS, shadcn/ui, Lucide |
| Charts | Recharts |
| DB | SQLite + **Prisma** (no Drizzle) |
| Flashpoint | [`src/lib/flashpointClient.ts`](src/lib/flashpointClient.ts) + [`src/lib/orchestrator.ts`](src/lib/orchestrator.ts) → `https://api.flashpoint.ai/mcp` |
| LLM | `@anthropic-ai/sdk` via `runFlashpointOrchestrator` / local Claude for prep text |
| QR | `qrcode.react` |
| Auth (Phase 1+) | **Clerk** |

**Not in MVP:** Vercel AI SDK (add later only for streaming chat UX). Do **not** use the AI SDK to execute Flashpoint MCP tools.

**Env (server-only):** `WALLET_PRIVATE_KEY`, `ANTHROPIC_API_KEY`, `DATABASE_URL`, plus Clerk keys in Phase 1, `APP_ORIGIN` for public links. Prefer `TOMORROWS_TRAY_*` with `SHELFPULSE_*` fallbacks.

## 3. Architecture (MVP)

```text
Browser (landing / dashboard)
        │
        ▼
Next.js Route Handlers  ──►  Prisma / SQLite
        │
        ├─► runFlashpointOrchestrator / FlashpointMCPClient
        │         │
        │         ▼
        │   Flashpoint MCP + x402 (wallet JWT)
        │
        └─► Local Claude only (prep tips from waste + snapshots)
```

Phase 1+ adds: Clerk session → `shopId` scoping; load `BusinessDocument` excerpts into copilot prompts before calling the orchestrator.

- Domain prompts live in `src/server/copilot/*`, **not** inside the agnostic orchestrator.
- All Flashpoint calls from **Route Handlers only**.
- Confirm gates: reuse `conversation_id` and reply `"confirm"` when Flashpoint asks.

### x402 cost guardrails

| Action | Tools (batched) | Suggested `maxBudgetUsdc` |
| --- | --- | --- |
| Pulse survey | `tool_survey` (design + SurveyCheck + quotas + up to 2 publish confirms) | ≤ `$2.00` |
| Neighborhood baseline | `demographics` + `panel` `create_and_run` | ≤ `$0.70` |
| Prep tips | Local Claude only | `$0` Flashpoint |
| Phase 2 free-form research | Varies | **Owner must approve budget** before MCP runs |

## 4. MVP user flows (Phase 0)

### A. Dashboard (`/dashboard`) — demo shop seed

**Hero metrics (simple counts only):**

- Waste logs today  
- Survey responses (QR / real)  
- Synthetic completes  

**Out of MVP heroes:** “Weekly Waste Saved ($)”, redemption rate, happy-hour elasticity.

**Quick-log:** `[Item] → [Leftover | Sold Out] → [Qty]` (menu from `Shop.menuItems`).

**Copilot chips (exactly two Flashpoint actions + one local):**

1. *Generate Pulse Survey from Today's Waste* → Flashpoint `tool_survey` (one batched brief).  
2. *Run Local Neighborhood Synthetic Baseline* → `demographics(zip)` + `panel` `create_and_run` (N=30).  
3. *Tomorrow's Prep Notes* → **local Claude** from today’s waste + latest `AnalyticsSnapshot` (no MCP `chat`).

**QR modal:** Printable QR for `Campaign.publicLinkUrl` (store whatever URL Flashpoint returns on publish).

**Segmented chart:**

- Real QR: `sourceType = QR_REAL` (public link; `panel_id` null)  
- Synthetic: `sourceType = SYNTHETIC` (`panel_id = Shop.syntheticPanelId`)  

Data from `POST /api/surveys/sync` (MCP) → `AnalyticsSnapshot.rawJson` / research `flashpointJson`, **not** live MCP on every page load.

### B. Survey history & sync (Insights)

- `GET /api/surveys` lists pulse campaigns + published research surveys.
- `POST /api/surveys/sync` MCP-wallet syncs public-link frequencies for every shop survey (`tool_survey`, ~$0.50 each when live).
- Promo claim / redeem flows are retired (`/claim` and redeem APIs return gone).

### C. Phase 1–2 flows (spec now, build later)

**Onboarding (Phase 1):** Clerk sign-in → create/link `Shop` → upload SOP/menu docs → extract/store text on `BusinessDocument`.

**Open research (Phase 2):** Owner types ask → local plan + estimated USDC quote → UI **Approve** → create `ResearchJob` → Claude orchestrator runs Flashpoint `tool_survey` (same pattern as pulse) → sync → dashboard card + job history.

## 5. API surface

### Phase 0 (MVP)

| Route | Purpose |
| --- | --- |
| `GET/POST /api/waste` | List / create waste logs for demo shop |
| `POST /api/copilot` | `{ action: "pulse_survey" \| "neighborhood_baseline" \| "prep_notes" }` |
| `GET /api/campaigns` | Active campaign + public link |
| `GET /api/surveys` | Unified survey history (campaign + research) |
| `POST /api/surveys/sync` | MCP sync-all public-link responses |
| `GET/POST /api/claim` | Retired (410 promos disabled) |

### Phase 1–2 (add)

| Route | Purpose |
| --- | --- |
| Clerk middleware / webhooks | Session → `ownerUserId` → `shopId` |
| `GET/POST /api/documents` | Upload / list business docs (SOP text extraction server-side) |
| `POST /api/research` | Create job: `{ prompt, maxBudgetUsdc }` → returns plan for approval |
| `POST /api/research/[id]/approve` | Owner confirms → execute Flashpoint run |
| `GET /api/research` | Job history for shop |

## 6. Database schema

### Phase 0 (ship in MVP)

```prisma
model Shop {
  id               String   @id @default(cuid())
  name             String
  zipCode          String
  menuItems        String   // JSON string[]
  activeSurveyId   String?
  syntheticPanelId String?
  createdAt        DateTime @default(now())
  wasteLogs        WasteLog[]
  campaigns        Campaign[]
  // Phase 1+:
  // ownerUserId   String?  // Clerk user id
  // timezone      String?
  // category      String?
  // documents     BusinessDocument[]
  // researchJobs  ResearchJob[]
}

model WasteLog {
  id        String   @id @default(cuid())
  shopId    String
  shop      Shop     @relation(fields: [shopId], references: [id])
  itemName  String
  status    String   // LEFTOVER | SOLD_OUT
  quantity  Int
  timeNoted DateTime
  createdAt DateTime @default(now())
}

model Campaign {
  id              String   @id @default(cuid())
  shopId          String
  shop            Shop     @relation(fields: [shopId], references: [id])
  surveyId        String
  publicLinkUrl   String
  rewardOfferText String
  maxRedemptions  Int
  conversationId  String?
  status          String   // DRAFT | LIVE | CLOSED
  createdAt       DateTime @default(now())
  redemptions     Redemption[]
}

model Redemption {
  id                   String   @id @default(cuid())
  campaignId           String
  campaign             Campaign @relation(fields: [campaignId], references: [id])
  flashpointResponseId String   @unique
  promoCode            String
  redeemed             Boolean  @default(false)
  createdAt            DateTime @default(now())
}

model AnalyticsSnapshot {
  id         String   @id @default(cuid())
  surveyId   String
  sourceType String   // QR_REAL | SYNTHETIC
  rawJson    String
  syncedAt   DateTime @default(now())
}
```

Seed: one `Shop` with zip + menu items (bakery or boba).

### Phase 1–3 additions

```prisma
model BusinessDocument {
  id          String   @id @default(cuid())
  shopId      String
  shop        Shop     @relation(fields: [shopId], references: [id])
  title       String
  kind        String   // SOP | MENU | OTHER
  storageUrl  String?  // blob/object storage
  textContent String   // extracted / pasted text for Claude context
  createdAt   DateTime @default(now())
}

model ResearchJob {
  id            String   @id @default(cuid())
  shopId        String
  shop          Shop     @relation(fields: [shopId], references: [id])
  prompt        String
  status        String   // DRAFT | AWAITING_APPROVAL | RUNNING | DONE | FAILED
  surveyId      String?
  maxBudgetUsdc Float
  spentUsdc     Float    @default(0)
  resultSummary String?
  createdAt     DateTime @default(now())
}

// Phase 3 optional
model StoreMetric {
  id        String   @id @default(cuid())
  shopId    String
  shop      Shop     @relation(fields: [shopId], references: [id])
  metricKey String   // e.g. units_sold, revenue
  itemName  String?
  value     Float
  observedAt DateTime
  source    String   // CSV | POS | MANUAL
  createdAt DateTime @default(now())
}
```

## 7. Flashpoint MCP integration rules

- Wire tools only through [`src/lib/flashpointClient.ts`](src/lib/flashpointClient.ts) / [`src/lib/orchestrator.ts`](src/lib/orchestrator.ts).
- **Pulse survey (`tool_survey`):** 4–5 questions max. Skip logic: sold-out path vs slow-afternoon path. Quotas ≈ `Campaign.maxRedemptions`. Batch design + SurveyCheck + publish in **one** brief. Confirm with `"confirm"` + same `conversation_id`.
- **Neighborhood baseline:** `demographics` for `Shop.zipCode`, then `panel` `create_and_run` (`num_respondents: 30`) with demographics as `context`. Persist ids on `Shop`.
- **Segmentation:** Always store/analyze by `QR_REAL` vs `SYNTHETIC` / `panel_id`.
- **Publish:** public link only — no completion redirect / promo claim.
- **Phase 2:** free-form jobs must pass shop + SOP excerpts into the orchestrator `systemPrompt`; require explicit budget approval before paid tools.

## 8. Explicitly out of scope (Phase 0 MVP)

- Multi-shop auth, billing, roles (→ Phase 1)  
- Free-form research inbox (→ Phase 2)  
- SOP file upload pipeline (→ Phase 1)  
- Hero “$ waste saved” and redemption-rate KPIs  
- Happy-hour elasticity simulator  
- Routing prep notes through Flashpoint `chat`  
- Live MCP on every dashboard render  
- Paid panel recruitment as default path  
- Vercel AI SDK streaming chat  

## 9. Backlog (ordered)

1. Clerk + multi-tenant `Shop` + document upload (`BusinessDocument`)  
2. Free-form research + `ResearchJob` approve flow  
3. Webhooks / scheduled response sync  
4. CSV / POS `StoreMetric` imports + richer dashboard  
5. Elasticity / markdown simulator once QR N is large enough  
6. Dollarized waste-saved estimates with explicit methodology  
7. Optional paid panels; streaming copilot UI; printable QR pack  

## 10. Demo script (Phase 0)

1. Seed shop → log 3 waste events (2 sold out, 1 leftover).  
2. Chip 1: pulse survey → show QR modal.  
3. Chip 2: synthetic baseline → chart populates.  
4. Chip 3: prep notes (local Claude).  
5. Insights → Sync all responses → survey history frequencies.  
6. (Pitch) “Next: Clerk login, paste your SOP, ask any sales question—same Flashpoint loop.”
