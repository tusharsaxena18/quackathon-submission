# UnderLay Orchestrator PRD

**Status:** built and tested, from the command line and through the [API](api.md). How to run it and add an agent: [README](../src/agents/orchestrator/README.md).

**Left to do:**
- A source of real visit counts for Traction. OpenPageRank measures links only, so traffic claims are reported as unverifiable.
- One live run with all seven agents on the same startup, with SearXNG (Docker) running. Each agent has run live, but never all together.
- When a run is deleted through the API, also delete the deck text kept in `.cache/`.

## Goal

A TypeScript orchestrator agent, built with LangGraph, that picks the relevant agents, runs them in parallel or in sequence as their dependencies require, shows progress, and returns one combined result.

**Build order: the orchestrator first, the API later.** The orchestrator is built and tested through a command-line runner. The API was a separate, later phase and is now built: see [api.md](api.md).

## Phase 1: Agent inventory

No Stage 1 agent sees another agent's output. The `.traces/` folders under "Writes" are for the command line. API runs save the same data in MongoDB ([api.md](api.md)).

| Agent | Needs | Returns | External services | Writes | Depends on |
|---|---|---|---|---|---|
| **Business Model** | Startup name, document (PDF path or text), category, stage, sector | Business model findings, confidence, flags | Gemini, benchmark table | `.traces/`, `.cache/ingestion` | None |
| **Traction** | Company, domain, keyword, country; optional Google Play app ID, founder claims and documents | Revenue, traffic, app rank, LinkedIn and archive findings | SearXNG, OpenPageRank, Apify, Internet Archive, Gemini | Nothing | None |
| **Market Intelligence** | Company ID, stage, category, ICP, problem statement, geography, known competitors, unit economics | TAM/SAM/SOM, competitors, market timing, confidence, sources | Gemini, SearXNG, Wikipedia pageviews | `.traces/market-intelligence` | None |
| **Founder DNA** | Startup name, 1-8 founders with claimed roles and backgrounds | Founder background findings, confidence | Gemini, SearXNG, Apify | `.traces/founder-dna` | None |
| **Financial Forensics** | Company ID, stage, category (from a fixed list), PDF files | Scenarios, anomalies, valuation findings | Gemini | `.traces/financial-forensics`, `.cache/financial-forensics` | None |
| **AI Visibility** | Name, customer, problem, category, competitors, known facts | Written analysis, score | Gemini, Groq, Mistral on Cloudflare | `.traces/ai-visibility` | None |
| **Visibility Advisor** | The audit's `run_id` | Action plan | Gemini | `.traces/ai-visibility-advisor` | AI Visibility |

Not built, so not listed as sources: Market Intelligence's paid-data connectors (Crunchbase, SimilarWeb, Google Trends).

### Overlaps and gaps

- **Overlaps:** Traction and Financial Forensics can both report revenue. Market Intelligence and AI Visibility both cover competitors. Disagreements go in the report's conflicts section.
- **Gaps:** there is no Risk & Consistency or Technical Due Diligence agent yet. Risk & Consistency will run after the specialist agents and before the final report.

### Problems to handle

| Problem | Effect | Handling |
|---|---|---|
| Financial Forensics and the current AI Visibility are not on master | They cannot run from this branch | Merge both locally. Financial Forensics merges cleanly; AI Visibility conflicts in `.env.example`, `docs/market.md` and `package-lock.json` |
| Traction returns no status, summary or confidence | It does not fit the common result format | Its adapter derives the status and summary from its results and errors, and leaves confidence as `null` rather than inventing one |
| Traction kept only the last error when several tools failed at once | Failures went unreported | Fixed: its state now keeps every error |
| `OPENPAGERANK_API_KEY` is not set | The traffic check cannot run | Report it as not verified |
| SearXNG needs Docker, which may not be running | Weaker Market Intelligence, Founder DNA and Traction results | Check before the run and warn |
| Each agent has a different input format | One input cannot be passed to every agent | One adapter per agent maps the company profile to that agent's input |

Gemini keys need no special handling. All agents run in one process and share one key rotation, so calls are already spread across the keys.

## Phase 2: Design

```mermaid
flowchart TD
    R[Request and company profile] --> S0[Stage 0: intake and plan]
    S0 --> BM[Business Model]
    S0 --> TR[Traction]
    S0 --> MI[Market Intelligence]
    S0 --> FD[Founder DNA]
    S0 --> FF[Financial Forensics]
    BM --> B1{{Wait for all of Stage 1}}
    TR --> B1
    MI --> B1
    FD --> B1
    FF --> B1
    B1 --> AV[Stage 2: AI Visibility]
    AV --> VA[Stage 3: Visibility Advisor]
    VA --> S4[Stage 4: combine, find conflicts, report]
```

| Stage | What runs | Mode | Why |
|---|---|---|---|
| 0 | Intake: check the profile, choose agents, build the plan | Sequential | Every agent needs the same company facts |
| 1 | Business Model, Traction, Market Intelligence, Founder DNA, Financial Forensics | Parallel | None needs another's output, and none writes to the same files |
| 2 | AI Visibility | Sequential | It needs no earlier output, but its burst of Gemini calls has a 20-second limit, so competing agents could cause timeouts |
| 3 | Visibility Advisor | Sequential | It needs the audit's `run_id` |
| 4 | Combine, find conflicts, report | Sequential | It needs every result |

**LangGraph shape:** the graph loops over the plan's stages. Each stage is a `Send` fan-out to its agents, then a barrier that waits for all of them; after the last stage comes the report. Stages with no selected agents are left out of the plan. The loop reads the pipeline table, so adding an agent does not change the graph. This follows `AGENTS.md` ("Agent inputs and orchestration").

## Rules

### Choosing agents

- **First version:** the request carries an explicit `agents` list. Without one, every agent whose required input is available is selected.
- **Later option:** Gemini turns a free-text request such as "check the founders" into that same list. Code validates the list before anything runs.
- The Visibility Advisor always needs AI Visibility. Selecting it adds AI Visibility, unless the request gives an existing audit `run_id`.
- Agents that do not run are listed with the reason.

### Company profile

- Every fact carries its source: founder input, a document or a URL.
- Missing facts are never guessed. An agent whose required facts are missing is skipped, and the report names those facts.
- A category that does not match Financial Forensics' fixed list is reported as a missing fact, not mapped to the nearest match.

### Failures and time limits

- Retry a failed agent once. Do not retry invalid input, which would fail again.
- Each agent has its own time limit. A timed-out agent is not retried, because its calls may still be running in the background.
- Starting limits: 15 minutes for Market Intelligence, which took 3-12 minutes in past runs, and 5 minutes for the others. Adjust them from recorded timings.
- When an agent fails, only the agents that depend on it are skipped. The rest finish.
- A run is `partial` when some agents fail, and `failed` only when none returns a usable result.

### Finding conflicts

- Code compares fixed fields that more than one agent reports, starting with revenue and competitors.
- Revenue is compared only when the currency and period match. Otherwise the report says the figures are not comparable.
- Each conflict shows both values, the agents they came from and their sources.
- A conflict is resolved only when one value has a stronger source, such as a financial document over a web estimate. Otherwise it stays unresolved. Values are never averaged.
- An LLM may propose findings that say the same thing in different words. Code refuses a match when the numbers differ, and the report keeps the other wording.
- An LLM may word the outcome summary from the computed facts. It never decides conflicts or adds numbers. A fixed template is the fallback.

### Safety

- Ask before anything destructive or irreversible.
- Existing agents change only after the diff has been shown.
- Saved runs never contain API keys.
- Each agent runs outside the orchestrator's LangGraph context. LangGraph passes its settings to nested graphs, and the orchestrator's step limit stopped the audit on the first live run.

## Phase 3: What will be built

### Files

| File | Contents |
|---|---|
| `src/types/orchestrator.ts` | All shared types and zod schemas |
| `src/agents/orchestrator/orchestratorAgent.ts` | Exported functions: `planRun`, `runOrchestrator`, `getRun` |
| `src/agents/orchestrator/pipeline.ts` | Editable pipeline table: agent, stage, dependencies, required inputs, outputs, retry limit, time limit |
| `src/agents/orchestrator/plan.ts`, `preflight.ts` | Agent selection, and the check for missing services |
| `src/agents/orchestrator/graph.ts`, `runAgent.ts` | LangGraph flow, and one agent's retries and time limit |
| `src/agents/orchestrator/adapters/` | One file per agent: profile to agent input, agent output to the common result |
| `src/agents/orchestrator/results.ts`, `dedupe.ts`, `conflicts.ts`, `outcome.ts` | Merging and the report, matching findings worded differently, conflict detection, and the outcome wording |
| `src/agents/orchestrator/render.ts`, `diagram.ts` | Terminal output and the Mermaid diagram |
| `src/agents/orchestrator/standalone.ts` | Command-line runner, with `--dry-run` |
| `src/agents/orchestrator/README.md` | How to add an agent to the pipeline |
| `src/services/persistence/orchestratorRunStore.ts` | Run store interface and its local-disk version |
| `src/tests/orchestrator/` | Tests |

- The empty placeholder `src/agents/orchestrator.ts` is replaced by this folder.
- `package.json` gains `orchestrate` and `test:orchestrator` scripts.
- `.gitignore` gains `.orchestrator/`, because saved runs contain company data.
- The pipeline is a typed TypeScript table, not YAML, so it needs no new dependency and mistakes are caught by the compiler.

### Exported functions

- `planRun(request)`: returns the plan (agents, stages, skipped agents and reasons) without calling any agent. Used by `--dry-run`.
- `runOrchestrator(request, options?)`: runs the plan and returns the combined result. `options.onProgress` is called when each stage and agent starts and ends. It throws only on an invalid request; agent failures are part of the result.
- `getRun(runId)`: returns a saved run, or `null`. The ID is checked against the expected format before it is used in a path.

### Core types

- `OrchestratorRequest`: company profile, optional `agents` list, optional existing audit `run_id`.
- `AgentResult`: `agent_name`, `status` (success, partial or failed), `summary`, `findings`, `confidence` (or `null`), `sources_used`, `raw_trace_id`, `errors`, `open_questions`.
- `OrchestratorResult`: `run_id`, `status`, and the report sections below.
- `RunMetadata`: run ID, start and end times, requested agents, input summary.

### Final report order

1. Outcome: a direct answer in 2-3 lines
2. Results, merged and de-duplicated
3. Conflicts between agents, and how each was resolved
4. Table: agent, stage, parallel or sequential, status, time
5. What failed, was skipped or was not verified
6. Decisions needed and the suggested next step

### Saved runs

Each run is saved to `.orchestrator/runs/<run_id>/`. The run ID is a UTC timestamp plus a random suffix, so two runs cannot collide.

| File | Contents |
|---|---|
| `metadata.json` | Run ID, start and end times, requested agents, question |
| `plan.json` | Selected and skipped agents, with reasons |
| `inputs/` | The input each agent received |
| `outputs/` | Each agent's result |
| `timings.json` | Time per stage and agent |
| `diagram.mmd` | Mermaid text of what actually ran |
| `report.json` | The final result |

The store sits behind an interface, so a database can replace local disk later.

## Phase 4: Tests

- **Dry run:** returns the plan and calls no agent.
- **Unit tests with fake agents:** agent selection, missing input, adapters, merging, conflict detection and run ID validation.
- **Flow tests with fake agents:** Stage 1 agents start together, and Stage 2 waits for all of them.
- **Simulated failure:** the agent is retried once, only its dependents are skipped, and the report says so.
- **Timeout:** the run continues and is marked `partial`.
- **One small real run:** Unstop with AI Visibility and the Visibility Advisor.
- The existing agents' tests must still pass.

## Build steps

1. Merge the two agent branches locally.
2. Types, pipeline table and `planRun`, with the dry run.
3. Adapters for each agent, and the Traction error fix once its diff is approved.
4. The LangGraph flow: parallel stage, retries, time limits and progress.
5. Merging, conflicts, the report and saved runs.
6. Tests, the real run and the README.

## The API

Built after the orchestrator. How it works and how to use it is in [api.md](api.md).

## Decisions

**Decided:** orchestrator before API; runs on local disk from the command line, and in MongoDB through the API; progress through a callback.
