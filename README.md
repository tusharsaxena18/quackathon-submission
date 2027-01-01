# Underlay

Underlay is an AI-powered startup due-diligence platform. You submit a company profile (plus optional pitch deck, financial files, and website URL), and the backend picks the specialist agents that have the required inputs, runs them in staged parallel and sequential pipelines using LangGraph, and returns one combined, source-backed evaluation report.

## Links
Live Link: https://underlay.ul1.workers.dev/
Youtube Link: https://youtu.be/zF_C5WYuoNg

## Backend Architecture & Orchestrator Flow

```mermaid
flowchart TB
    Req["Evaluation Request + Company Profile"] --> Plan["buildPlan (plan.ts)"]
    Plan --> Start["Orchestrator: startStage"]

    subgraph S1["Stage 1 · Parallel (LangGraph Send)"]
        BM["business_model<br/>5m · gemini"]
        TR["traction<br/>5m · gemini, searxng,<br/>openpagerank, apify"]
        MI["market_intelligence<br/>15m · gemini, searxng"]
        FD["founder_dna<br/>5m · gemini, searxng, apify"]
        FF["financial_forensics<br/>5m · gemini"]
    end

    Start -->|Send| BM & TR & MI & FD & FF
    BM & TR & MI & FD & FF --> Barrier1["finishStage (barrier)"]

    subgraph S2["Stage 2 · Sequential (own quota)"]
        AIV["ai_visibility<br/>5m · gemini"]
    end

    Barrier1 -->|next stage| AIV
    AIV --> Barrier2["finishStage"]

    subgraph S3["Stage 3 · Sequential (depends_on: ai_visibility)"]
        ADV["ai_visibility_advisor<br/>5m · gemini"]
    end

    Barrier2 -->|"handoff: audit_run_id"| ADV
    Req -.->|"existing audit_run_id<br/>(skips Stage 2)"| ADV

    ADV --> Report["writeReport<br/>(buildReport + dedupe + writeOutcome)"]
    Report --> End["Final OrchestratorResult"]

    HotSeat["hot-seat (standalone)<br/>not in orchestrator pipeline"]
```

- **Stage 1** fans out 5 independent specialist agents in parallel via LangGraph `Send` (`retries: 1` each) and waits at `finishStage`.
- **Stage 2 (`ai_visibility`)** runs separately so its burst of Gemini calls does not share Stage 1's quota.
- **Stage 3 (`ai_visibility_advisor`)** depends on `ai_visibility` and receives `audit_run_id` via `handoff` (or skips Stage 2 if an `audit_run_id` is already provided).
- **Fault isolation:** if a dependency fails or is skipped, downstream agents are marked `skipped` rather than failing the whole evaluation.
- **`hot-seat`** runs as a standalone server outside the orchestrator pipeline.

## Repository Structure

```text
underlay/
├── backend/
│   ├── data/                           # Reference benchmarks & FX tables
│   ├── docs/                           # Architecture, API & agent docs
│   ├── searxng/                        # SearXNG config
│   ├── src/
│   │   ├── server.ts                   # Express entrypoint (:5050)
│   │   ├── config/                     # MongoDB connection
│   │   ├── routes/                     # /api router, auth, evaluations, AI visibility
│   │   ├── agents/
│   │   │   ├── orchestrator/           # LangGraph staged pipeline (graph.ts, pipeline.ts, plan.ts)
│   │   │   ├── businessModel/          # Stage 1 agent
│   │   │   ├── traction/               # Stage 1 agent
│   │   │   ├── marketIntelligence/     # Stage 1 agent
│   │   │   ├── founderDna/             # Stage 1 agent
│   │   │   ├── financialForensics/     # Stage 1 agent
│   │   │   ├── aiVisibility/           # Stage 2 agent + advisor/ (Stage 3)
│   │   │   └── hot-seat/               # Standalone interview server
│   │   ├── services/                   # Shared LLM, search, PDF, competitors, persistence
│   │   ├── types/                      # Shared TypeScript types
│   │   └── tests/                      # Unit & live test suites
│   ├── docker-compose.yml              # MongoDB 8.0 + SearXNG
│   ├── package.json
│   └── tsconfig.json
└── frontend/                           # Next.js client app
    ├── src/
    ├── package.json
    └── next.config.ts
```

## Problem Statement

Early-stage startup due diligence is slow, fragmented, and hard to verify:

- **Unverified claims:** Pitch decks and founder profiles mix hard facts with optimistic projections, and manually cross-checking each claim across financials, web traction, market benchmarks, and founder history takes days.
- **Siloed analysis:** Reviewing business model, market sizing, finances, traction, and AI search visibility separately makes it easy to miss contradictions or blind spots between them.
- **Unreliable AI shortcuts:** Handing a deck to a single general-purpose LLM prompt produces ungrounded opinions with no citations, no clear distinction between verified facts and gaps, and silent guessing when data is missing.

Underlay solves this by running dedicated, source-backed specialist agents in parallel, isolating missing or failed inputs instead of guessing, and combining everything into one structured report that separates verified findings from what could not be verified.

## How It Works

1. **Submit an evaluation** via the Express API (`backend/src/server.ts`) with a company profile and optional uploaded documents (pitch deck / financial files). Every route is protected by a shared Bearer `API_SECRET_KEY`.
2. **Plan the run** — the orchestrator (`buildPlan`) inspects the profile and selects only the agents whose required inputs are present, marking anything missing as skipped rather than guessing.
3. **Execute in stages** — independent agents run in parallel inside a LangGraph loop, saving each agent's result to MongoDB as it finishes. Failures are isolated: one agent failing or timing out produces a partial report instead of failing the entire run.
4. **Synthesize the report** — `writeReport` merges findings, deduplicates overlapping claims, and writes the final `OrchestratorResult`. Every finding cites its source, and unchecked items are explicitly listed under `not_verified`.

## Specialist Agents

| Agent | Stage | What It Does | Key Services |
|---|---|---|---|
| `business_model` | Stage 1 (parallel) | Analyzes the pitch deck, category, stage, and sector to evaluate the business model and unit economics. | Gemini |
| `traction` | Stage 1 (parallel) | Checks website presence, search visibility, and traction signals for the startup. | Gemini, SearXNG, OpenPageRank, Apify |
| `market_intelligence` | Stage 1 (parallel) | Researches market sizing, ICP, geography, problem space, and stage norms. | Gemini, SearXNG |
| `founder_dna` | Stage 1 (parallel) | Investigates founder backgrounds and credibility claims from public sources. | Gemini, SearXNG, Apify |
| `financial_forensics` | Stage 1 (parallel) | Reviews uploaded financial documents and/or deck numbers for consistency and anomalies. | Gemini |
| `ai_visibility` | Stage 2 (sequential) | Runs a burst of prompts to audit how the startup appears across AI answers against competitors; produces an `audit_run_id`. | Gemini |
| `ai_visibility_advisor` | Stage 3 (sequential) | Reads the `ai_visibility` audit (`audit_run_id`) and produces recommendations to improve AI visibility. | Gemini |
| `hot-seat` | Standalone | Separate interactive interview server for testing/rehearsing founder claims; not part of the orchestrator pipeline. | Gemini |

## Local Development

### Prerequisites
- Node.js **22+**
- Docker & Docker Compose

### 1. Start MongoDB & SearXNG

```bash
cd backend
docker compose up -d
```

- MongoDB binds to `127.0.0.1:27017`
- SearXNG runs on `http://localhost:3750`

### 2. Configure environment variables

Copy `backend/.env.example` to `backend/.env` and fill in your secrets. Make sure `API_SECRET_KEY` is at least 32 characters:

```bash
openssl rand -hex 32
```

### 3. Install dependencies & run

```bash
cd backend
npm install
npm run dev
```

The API listens on `http://localhost:5050/api`.

### 4. Health check

All routes require Bearer authentication:

```bash
curl -H "Authorization: Bearer <API_SECRET_KEY>" http://localhost:5050/api/health
```

Expected response:

```json
{"message":"API is running"}
```

## Production (EC2 / PM2)

```bash
cd backend
npm install
docker compose up -d
pm2 start node --name underlay-backend -- --require dotenv/config --require ts-node/register src/server.ts
pm2 save
pm2 startup
```

To deploy updates:

```bash
git pull
cd backend
npm install
pm2 restart underlay-backend
```

## Key Scripts (`backend/`)

| Command | Description |
|---|---|
| `npm run dev` | Run backend with `nodemon` hot-reload |
| `npm run typecheck` | Run TypeScript type check (`tsc --noEmit`) |
| `npm run orchestrate` | Run the orchestrator standalone |
| `npm run hot-seat:server` | Start the standalone `hot-seat` server |
| `npm run test:orchestrator` | Run orchestrator unit tests |
| `npm run test:api` | Run evaluation API tests |
