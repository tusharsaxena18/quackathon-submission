# Plan: Financial Forensics Agent

Status: built (phases 0–7), not committed. Phase 8 (route and orchestrator) is not started. Source: `PRD_financial_forensics_agent.md`. As of 2026-12-25.

## Build status (2026-12-25)

**Done**
- Phase 0:
  - The PDF reader moved to `src/services/pdf/`; Business Model now uses it.
  - Number parsing moved to `src/services/text/numbers.ts`; Market Intel now uses it.
  - Types and config added.
- Phases 1–7:
  - classify and extract, with every value checked against its page;
  - fill missing values;
  - calibration and DCF;
  - burn and runway;
  - the five anomaly checks;
  - valuation sanity;
  - confidence, summary, trace, CLI and npm scripts.
- **Tests:** 43 offline tests pass. Every other suite still passes: Business Model 88, Market Intel 33, Founder DNA 28, AI Visibility 155 + 22, Traction 27 (3 skipped, as before).
- **Deck internal consistency (added 2026-12-28):** a deck's own P&L tables and period figures are read, verified and checked against each other. Run on a real 40-page deck (deck only, all pages read by vision), it found 14 contradictions with their pages. Examples: Year 1 revenue given four ways (₹15,00,000 / ₹5,50,410 / ₹4,68,719 / a monthly row summing to ₹5,34,610); "5 units in Year 1" against a monthly row of 126 units; net profit "after tax" equal to EBITDA while the deck states a 25% tax rate.
- **Live run:** real Gemini on generated PDFs of a model, a deck and a term sheet.
  - The model and deck were read with no rejected values.
  - Deck ARR ($762,000) and the model's calculated ARR ($762,480) agree.
  - Tier: model + deck. Confidence 0.64. Status `partial`.
  - The run was `partial` because the cap-table read hit Gemini's 90-second timeout, and because there is no benchmark table yet.

**Left**
1. **Benchmark gaps.** `data/forensics_benchmarks.json` was filled on 2026-12-26 from public sources (see "Benchmark sources" below). It covers only `saas` at `seed`, `series_a` and `series_b`. Still missing:
   - private ARR multiples by stage (no primary source found);
   - a Series B burn-multiple ceiling;
   - the other categories and `pre_seed`;
   - fresher data: the newest band data is Q2 2025, so every run flags the entry as stale.
2. **Phase 8:** the route and orchestrator wiring.
3. **Gemini free-tier latency.** One vision call took 139 s and one cap-table read timed out at 90 s. The run stays `partial`, not `failed`, and the trace shows which call it was.

**Where the build differs from the plan**
- **Files:** deck and cap-table extraction share `tools/extractDocuments.ts`. The quote and number checks are in `tools/verify.ts`. New shared types are in `src/types/pdf.ts` and `src/types/numbers.ts`.
- **Extra tier, `ledger_only`:** a ledger with no model.
  - Its actuals are calculated from the transactions; the ceiling is 0.55.
  - The round-number check is off, because invoices and salaries are legitimately round.
- **Output extensions:**
  - `findings.data_tier`, `findings.flags` (calibration findings, stated-vs-calculated gaps, failed consistency checks) and `findings.limitations`
  - each scenario's `months_to_next_raise`
  - `valuation_sanity.ask_valuation`, `ask_basis` and `implied_arr_multiple`
  - `extracted_data.company_metrics`, `consistency_checks` and `stated_vs_calculated`
- **Runway per scenario:** costs scale with revenue at the scenario's margin. While the margin is negative, the faster-growing bull case runs out of cash sooner than bear. Each scenario's `key_assumptions` says so.
- **A missing round type** is inferred only from which fields the cap table states (a cap alone means a SAFE or note; a pre- or post-money valuation alone means a priced round). The derivation says it was inferred.
- **Missing data in the summary:** for a `partial` run, the missing data is appended to the summary by code, not left to the LLM.
- **Deck tables and internal consistency (extension, anomaly type `internal_inconsistency`):**
  - **Why:** a real deck held a full year-1 P&L that the agent ignored, because the deck reader only looked for ARR, burn, runway, growth and cash, and only cross-document checks existed.
  - **Reading:** a second LLM step, `readDeckTables`, reads only the deck's numeric pages (at least 2 numbers), 6 pages per call. One call over a 40-page deck dropped different tables on each run; chunked reads returned the same tables on repeated runs. It returns tables (months tables with an optional Total column, or years tables) and period figures (callouts such as "Year 1 revenue").
  - **Verification** (`tools/extractTables.ts`): every row and figure quote must be on its page. Every cell must appear in its row, in order, so a row with one bad cell is dropped whole. The period must be named in the quoted title, heading or text ("Year 1", "first year", "FY2025"). Only `year_N` and `fy_YYYY` periods are compared.
  - **Checks** (`tools/internalChecks.ts`, pure):
    - a printed total vs the sum of its month cells;
    - gross profit = revenue − COGS and EBITDA = gross profit − opex, column by column;
    - with a stated tax rate, net profit after tax ≤ EBITDA × (1 − rate);
    - one figure (field × period) repeated on several slides, table totals, year columns or row sums, listed together with every value and page.
  - **Thresholds** (`config.internal`): ≤0.5% is rounding, ≤5% low, ≤15% medium, above that high. These are tighter than the cross-document thresholds because arithmetic inside one document should be exact.
  - **Tiers:** the check runs in every tier, deck-only included, because it is arithmetic on what one document prints. The tier ceilings and the confidence formula are unchanged; a high finding costs 0.05, like any other high anomaly.
  - **Not done, and why:** the deck's table pages are **not** re-classified as a financial model. That would raise the confidence ceiling from 0.3 to 0.7 for founder slides, and the deck-vs-model check would compare the deck with itself. The model reader also needs calendar months, while deck tables use "Month 1–12".
  - **Vision caveat:** values read only from the vision transcript can carry a misread digit. In the run above, page 33's November COGS was transcribed as 12,871 where the slide prints 12,971. Those findings say so in `method_confidence` and ask for the cited cells to be confirmed.
  - **Resilience:** the headline read and the table reads are independent. When one fails, the other's values are kept and the failure is named in the limitations.

## Context

UnderLay's orchestrator coordinates specialist agents. This one checks whether a startup's financial documents agree with each other: does the deck match the financial model, does the model match the ledger, and are the numbers normal for the company's stage and category. **The checking is the product, not a summary of the numbers.**

Its confidence score acts as a gate in the orchestrator's weighted scoring: when confidence is low, valuation conclusions further down are suppressed. The agent gathers no external facts. It reads only the PDFs it is given, and which documents a startup has varies a lot, so it has to degrade gracefully.

**Where it sits (see [roadmap-and-research.md](roadmap-and-research.md)).**
- It is a Stage 1 agent: it reads its own files and runs in parallel with the other agents.
- It never treats another agent's output as fact. `context.prior_agent_flags` is passed to the summary as context only.
- It owns P&L, burn, runway, valuation and consistency between documents. Traction owns users, growth signals and outside traffic. Business Model owns unit economics and already leaves cash and burn to this agent ([businessmodel.md](businessmodel.md)).

**What it reuses.** It adds no new dependencies.

| Need | Existing code | Where |
| --- | --- | --- |
| PDF page text and OCR | `ingestDocument`, `createVisionExtractor`, `parseTextBlob`. Uses the pdf-parse-fork text layer plus a Gemini vision pass over the whole PDF, with a content-hash cache. | [businessModel/tools/ingestion.ts](../src/agents/businessModel/tools/ingestion.ts) → moves to `src/services/pdf/` in phase 0 |
| Structured LLM calls | `invokeStructured`, with a timeout, retries and key rotation | [structuredLlm.ts](../src/services/structuredLlm.ts) |
| Model | `createGeminiModel` (Gemini free tier only) | [gemini.ts](../src/services/gemini.ts) |
| Trace | `traceEvent`, `FileTraceStore`, `InMemoryTraceStore` | [businessModel/tools/trace.ts](../src/agents/businessModel/tools/trace.ts) |
| Versioned benchmark table | `loadVersionedTable`, `isStale`, `normalizeKey`. Entries with a `REPLACE` source are never used, and old entries are flagged. | `src/services/data/versionedTable.ts` on `yuvika/market-intel` |
| Number checks | `scaled`, `amountInText`, `scaleInText`, `currencyCode`. Handles K/M/B, lakh and crore, Indian digit grouping, and ₹/Rs. | `marketIntelligence/tools/figures.ts` on `yuvika/market-intel` → moves to `src/services/text/numbers.ts` |
| FX conversion | The FX table and its World Bank generator (`npm run market:update-fx`). Used only when the deck and the model are in different currencies. | `src/services/data/worldBankFx.ts` on `yuvika/market-intel` |
| Run timings | `timeAsyncMethods` | `src/services/callTimings.ts` on `yuvika/market-intel` |

The last four rows only exist on `yuvika/market-intel`. That branch must be merged into master, or this branch rebased onto it, before phase 0.

Verified versions: `@langchain/langgraph` 1.8, `langchain` 1.6, `zod` 4.

## Input

The input is PDF files only. Each file's type is detected by the agent, not supplied by the caller.

```json
{
  "company_id": "string",
  "stage": "pre_seed | seed | series_a | series_b",
  "category": "saas | marketplace | deep_tech | fintech | consumer",
  "files": ["path/to/document.pdf"],
  "context": { "founder_claims": ["string"], "prior_agent_flags": ["string"] }
}
```

## Agent responsibilities (from the PRD)

1. **Validate input** against the contract above. Every file must exist and start with `%PDF-`. An invalid input returns `failed` straight away.

2. **Read each PDF once** through the shared PDF service. The result per page is the text-layer text and the vision transcript. Scanned pages and chart-only slides come only from the vision pass (Gemini works as the OCR). Everything that follows checks quotes against this per-page text.

3. **Classify documents.** The LLM tags each file as `financial_model | pitch_deck | ledger_export | cap_table | other`, with a quote from page 1 or 2.
   - Code fixes each document's reliability: ledger is high, model is medium-high, deck is low.
   - The data tier follows from which documents are present (see [Data tiers](#data-tiers)).
   - A missing document never blocks the run.

4. **Extract, one extractor per document type.** The LLM only finds values. For each one it returns `{field, page, quote, raw_value}`. Code then:
   - checks that the quote appears on that page, in the text layer or the vision transcript;
   - parses the number itself, including K, M, lakh and crore, and checks the number and its scale both appear in the quote;
   - sets the value to `null` if either check fails. This is never repaired by guessing.

   What each extractor reads:
   - **Financial model:**
     - monthly actuals: `month, revenue, cogs, opex, cash_balance, customers, churned_customers`
     - projections: `month, revenue, opex, headcount`

     The model is read table by table. Code then checks that months run in order with no duplicates, and that subtotals add up. For example, a stated total opex must equal the sum of its lines, and cash must change by about the net burn. A row that fails is flagged, which catches misread or wrongly assigned numbers.
   - **Pitch deck:** `arr`, `burn_monthly`, `runway_months`, always tagged low reliability. Values read off a chart are marked approximate. They mainly feed cross-document checks.
   - **Cap table:**
     - `round_type`: `priced` or `safe_or_note`
     - priced round: `post_money_valuation` and date, or pre-money
     - SAFE or note: `valuation_cap`, `discount_pct`, date
     - `total_raised`, `raise_amount`, `ask_valuation`
     - `valuation_basis`: `pre_money | post_money | cap`

     `raise_amount` (money raised) and `ask_valuation` (valuation asked) are separate fields and are never swapped.
   - **Ledger export:** `source` (`quickbooks | mercury | brex | none`) and transactions.
     - **Rows are parsed by code, not by the LLM.** The LLM sees one sample page and returns only the column layout: which column is the date, amount, description and counterparty.
     - Code then reads every row from the text layer. Hundreds of rows cost one LLM call, and Benford gets the exact digits.
     - A ledger with no text layer can only come from the vision pass. That makes it vision-only: Benford is turned off, and the trace says why.

5. **Fill missing values** in the PRD's order. Each value is first read from the PDF; otherwise calculated in code from raw data; otherwise `null`. Nothing is guessed.

   | Value | Calculated from |
   | --- | --- |
   | Monthly revenue, COGS, opex | Ledger transactions, classified and summed by month |
   | Monthly net burn | cogs + opex − revenue |
   | ARR | Latest monthly revenue × 12. If revenue isn't recurring, it is labelled a run rate. |
   | Runway (months) | Cash balance ÷ monthly net burn. `null` if burn ≤ 0. |
   | Cash balance | Opening balance + net transactions. `null` without an opening balance. |
   | Churned customers | Customer IDs that stop appearing, only if the data identifies customers |

   - Every value in `extracted_data` is tagged `stated`, `calculated` or `missing`.
     - Stated values carry the document, page and quote.
     - Calculated values carry the formula and the source pages.
   - If a value is both stated and calculable, both are kept and any mismatch is flagged.
   - **A deck value is never filled from the model.** Otherwise the deck-to-model check would compare the model with itself.

6. **Calibrate** with a lookup in `data/forensics_benchmarks.json`, keyed by stage × category. The table holds:
   - the gross-margin band and the burn-multiple ceiling;
   - the year-on-year growth range (low / base / high);
   - the rule-of-40 threshold;
   - the discount-rate range, the target operating margin and the terminal multiple;
   - the comparable ARR-multiple range.

   **Each field has its own `source`, and any field may be `null`.** A field whose source starts with `REPLACE` is treated as `null`. Each entry also has an `as_of` date, and stale entries are flagged. There is **no fallback to another category**: if an entry or field is missing, the checks that depend on it return `null`, with a limitation. The DCF needs all four of growth, discount rate, target margin and terminal multiple; without them it is skipped and the limitation names the missing field.

   **Benchmark sources (filled 2026-12-26, `saas` only):**

   | Field | Source | Values |
   |---|---|---|
   | Growth YoY, gross margin | High Alpha, *2025 SaaS Benchmarks Report*, p.11, quartiles by ARR band (Q2 2025) | seed: growth 29 / 100 / 300%, GM 60–80%; series_a: 24 / 50 / 100%, 60–85%; series_b: 15 / 31 / 72%, 70–86% |
   | Discount rate | Damodaran, *Valuing Young, Start-up and Growth Companies*, Table 2, VC target returns; base is the midpoint | seed 50–70%; series_a 40–60%; series_b 35–50% |
   | Target operating margin | Damodaran margins by industry, Jan 2026, Software (System & Application) | 32.98%, one figure with no spread |
   | Terminal revenue multiple | Damodaran EV/Sales by industry, Jan 2026, Software (System & Application) | 11.41×, one figure with no spread |
   | Burn-multiple ceiling | Sacks, *The Burn Multiple* (2020) | seed 3, series_a 2, series_b `null` |
   | Rule of 40 | The rule itself, with High Alpha's definition (p.10) | 40 |
   | ARR multiple | none found | `null` |

   **Stage mapping (a judgment, not from the sources):** seed = High Alpha's <$1M ARR band and Damodaran's "Start up"; series_a = $1–5M and "First stage"; series_b = $5–20M and "Second stage". Because margin and terminal multiple have no spread, the scenarios differ only in growth and discount rate.

7. **Model scenarios (DCF).** There are three scenarios: bear, base and bull.
   - Each starts from the latest actual revenue, stated or calculated.
   - Each varies the growth rate, the margin path and the discount rate, all taken from the stage norms. **The founder's projections are not used.**
   - Each projects 5 years, with a terminal value from the norms' terminal multiple, and produces `implied_valuation` plus `key_assumptions`.
   - The founder's projections are compared with the base case only, as input to the growth check.
   - **Deck-only tier:** scenarios are directional, and their assumptions say so.

8. **Analyze burn and runway.** This runs only when there is a financial model.
   - For each scenario, runway = cash ÷ the scenario's net burn, or `null` if burn ≤ 0.
   - Time to the next raise = runway − a fundraising buffer, set in config (default 6 months).

9. **Detect anomalies.** Each check is a pure function in its own file and runs only in the tiers that allow it.

   | Type | What is checked | Severity |
   | --- | --- | --- |
   | `round_number_pattern` | The share of P&L cells that are round, e.g. exact multiples of 1,000 or of 1 lakh in INR | One cell: low. A pattern in one line: medium. A pattern across several P&L lines: high. **A single round number is not fraud.** |
   | `growth_reconciliation` | The stated growth rate vs. the month-on-month rate computed from actuals, and the projected growth vs. the trailing actual rate | Grows with the size of the gap |
   | `margin_inconsistency` | COGS above revenue, gross-margin swings outside the stage band, a step change in projected margin | low / medium / high |
   | `cross_document_mismatch` | Deck vs. model on ARR, burn and runway. Ledger vs. model on monthly revenue and opex. Often the strongest signal. | Gap ≤ 10%: low. ≤ 25%: medium. Above that: high. Thresholds are in config. |
   | `benford_deviation` | First-digit distribution of the ledger amounts. Needs ≥ 300 transaction rows from the text layer. | Nigrini's MAD bands: ≤ 0.006 close, ≤ 0.012 acceptable, ≤ 0.015 marginal, above that nonconforming |

   Every anomaly has a `location` (document, page, line or month) and an `explanation`. It also has a `method_confidence`, which names the tier the check ran on, e.g. "model + deck: no ledger to confirm".

10. **Check valuation sanity.** Priced rounds and SAFEs or notes take separate paths.
    - **Priced round:** compares on post-money. If only pre-money is stated, post-money = pre-money + `raise_amount`. That figure is compared with the DCF base case's implied valuation.
    - **SAFE or note:** uses the valuation cap, on the basis the document states, with the discount noted. The cap is compared with the base case and with current ARR.
    - Both paths then compare the implied ARR multiple with the stage's comparable range.
    - Verdict, with thresholds in config:
      - **reasonable:** ≤ 1.5× the base case and inside the range;
      - **stretched:** ≤ 3×;
      - **disconnected:** above that.
    - If the valuation or cap is missing or can't be derived, `valuation_sanity` is `null` and the run is `partial`.

11. **Score confidence** using the PRD's starting values, which are to be tuned on real cases.
    1. Start from the tier ceiling.
    2. Multiply by the share of required values present. The required list depends on the tier and is listed in config.
    3. Subtract 0.15 for each high cross-document mismatch and 0.07 for each medium one.
    4. Subtract 0.05 for each other high anomaly.
    5. Floor at 0. Any high cross-document mismatch caps the score at 0.35.

    The result: a model that is internally clean but contradicts the deck scores low. A model that matches the deck, and the ledger when there is one, scores high.

12. **Write the summary.** The LLM writes 2–3 plain sentences using only facts that code computed. The summary names the document tier it rests on and any missing data. If the LLM call fails, a deterministic template is used instead.

13. **Set the status:**
    - `failed`: the input is invalid, or no financial data was found at all.
    - `partial`: a check, scenario or valuation was skipped because its inputs were missing. The summary names what was missing.
    - `success`: otherwise.

14. **Output** follows the PRD contract below. The full extraction and calculation log is saved under `raw_trace_id`.

**Rule for every step:** the LLM only classifies documents, locates values and words the summary. Every number is parsed, calculated, checked and scored in code.

## Data tiers

There is one pipeline for every tier. Fewer documents turn on fewer checks and lower the confidence ceiling.

| Tier | Documents | Anomaly checks | Scenarios and burn | Confidence ceiling |
| --- | --- | --- | --- | --- |
| Ledger | model, deck, ledger | All, including Benford if there are ≥ 300 rows from the text layer | Full | 0.90 |
| Model + deck | model, deck | Round number, growth, margin, cross-document | Full | 0.70 |
| Model only | model | Round number, growth, margin | Full | 0.55 |
| Deck only | deck | None | Directional scenarios only, no burn analysis | 0.30 |

The model + deck tier is the expected common case, since ledgers are rare before a term sheet. A cap table doesn't change the tier: it only feeds the valuation check, and without it `valuation_sanity` is `null`.

## Output

```json
{
  "agent_name": "financial_forensics",
  "status": "success | partial | failed",
  "findings": {
    "summary": "2-3 sentences, names the document tier",
    "scenarios": {
      "bear": { "implied_valuation": 0, "runway_months": 0, "key_assumptions": {} },
      "base": { "implied_valuation": 0, "runway_months": 0, "key_assumptions": {} },
      "bull": { "implied_valuation": 0, "runway_months": 0, "key_assumptions": {} }
    },
    "valuation_sanity": {
      "round_type": "priced | safe_or_note",
      "ask_vs_implied_base_case": "2.3x implied",
      "comparable_stage_multiple_range": [0, 0],
      "verdict": "reasonable | stretched | disconnected"
    },
    "anomalies": [{
      "type": "round_number_pattern | growth_reconciliation | cross_document_mismatch | benford_deviation | margin_inconsistency",
      "location": "string",
      "severity": "low | medium | high",
      "method_confidence": "string",
      "explanation": "string"
    }],
    "data_tier_used": { "financial_model": "present | absent", "pitch_deck": "present | absent", "ledger_export": "present | absent" }
  },
  "extracted_data": {},
  "confidence": 0.0,
  "source_type": "verified",
  "sources_used": ["financial_model", "pitch_deck", "cap_table", "ledger_export"],
  "raw_trace_id": "string"
}
```

- `scenarios` and `valuation_sanity` are nullable when their inputs are missing.
- `extracted_data` holds every value with its status (`stated | calculated | missing`), the document, the page, and either the quote or the formula.
- `sources_used` lists only documents that were present and read.

## LangGraph design

`StateGraph` with `Annotation.Root`, as in the Business Model and Market Intelligence graphs.

```
START → validateInput ──invalid──→ assembleFailed → END
            │ valid
            ▼
       readDocuments            (shared PDF service, one read per file)
            ▼
     classifyDocuments ──no financial documents──→ assembleFailed
            │
   ┌────────┼─────────┬──────────┐   Send fan-out, one per document present
extractDocument (one Send per document: model, deck, ledger or cap table)
   └────────┼─────────┴──────────┘   barrier
            ▼
       fillMissing → calibrate → modelScenarios → analyzeBurn
            ▼
     detectAnomalies → checkValuation → score → summarize
            ▼
       persistTrace → END
```

- **No loops.** The only branching is on which documents are present. Conditional edges handle the failed paths, and checks inside each node handle the rest. A node whose inputs are missing records why and passes the state on.
- The extractors' results are merged by concat reducers. One extractor failing makes the run `partial`, and the others' results are kept.
- Calculation, calibration and the anomaly checks are pure modules in `tools/`, so each can run standalone (PRD §8). The graph nodes are thin wrappers around them.
- Every LLM step and the PDF reader are injected through `createFinancialForensicsGraph(deps)`, so tests run offline.
- The public entry point is `runFinancialForensicsAgent(input, options)`. It always returns schema-valid output, even on failure.

## Files

**New**
- `src/types/financialForensics.ts`: zod schemas for:
  - the input and output;
  - each extracted value, with its status;
  - the LLM read shapes (classification, field reads, ledger column layout);
  - anomalies, scenarios, valuation and benchmark entries.
- `src/services/pdf/readPdf.ts` and `src/services/pdf/visionTranscript.ts`: the text layer, the vision pass and the cache, moved out of Business Model's `ingestion.ts`.
- `src/services/text/numbers.ts`: number and scale parsing, `amountInText`, `currencyCode`, moved out of Market Intel's `figures.ts`.
- `src/agents/financialForensics/`:
  - `financialForensicsAgent.ts`, `standalone.ts`, `config.ts` (tolerances, verdict thresholds, the required-value list per tier, the fundraising buffer)
  - `graph/state.ts`, `graph/deps.ts`, `graph/forensicsGraph.ts`
  - `tools/`:
    - `classify.ts`
    - `verify.ts` (quote-on-page and number checks), `extractModel.ts`, `extractDocuments.ts` (deck and cap table), `extractLedger.ts`
    - `fillMissing.ts`, `calibration.ts`, `dcf.ts`, `burn.ts`
    - `anomalies.ts`, `benford.ts`, `valuation.ts`, `confidence.ts`, `llmSteps.ts`
- `data/forensics_benchmarks.example.json`: format only, with `REPLACE` sources.
- `src/tests/financialForensics/*.test.ts` plus a `live/` test.

**Modified**
- `businessModel/tools/ingestion.ts`: imports the shared PDF service. Business Model's unit tests must still pass unchanged.
- `marketIntelligence/tools/figures.ts`: imports `services/text/numbers`. Market Intel's tests must still pass.
- `package.json`: adds the scripts `test:financial-forensics`, `test:financial-forensics-live` and `forensics:run`.
- `.env.example`: adds `FORENSICS_TEXT_MODEL` and `FORENSICS_BENCHMARK_FILE`. **Needs approval.**

## Tests

The tests use `node:test` with fakes. Page texts and LLM reads are injected, so offline tests need no real PDFs and no API key.

**Extraction**
- A quote that isn't on its page gives `null`.
- "₹2.5 crore" parses to 25,000,000; "$1.2M" parses to 1,200,000.
- A misread row that breaks a subtotal is flagged.
- `raise_amount` is never used as the valuation.

**Calculated values**
- Calculated burn and runway carry their formula and pages.
- Runway is `null` when burn ≤ 0.
- Cash balance is `null` without an opening balance.
- A deck value is never filled from the model.

**Anomalies**
- One round number is low severity; the same pattern across the P&L is high.
- Deck ARR 40% above model ARR is a high cross-document mismatch.
- Benford is off below 300 rows, passes a natural sample and flags a fabricated one.

**Valuation**
- Priced round: post-money = pre-money + raise.
- A SAFE keeps the cap and the basis it states.
- A missing valuation gives `valuation_sanity: null` and status `partial`.

**Confidence**
- Each tier's ceiling and the checks it turns on.
- An internally clean model that contradicts the deck scores ≤ 0.35.
- A model that matches the deck and the ledger scores near 0.90.

**Whole graph**
- No financial documents gives `failed`.
- Deck only gives directional scenarios and no burn analysis.
- A failed extractor gives `partial`, and the other extractors' results are kept.
- Every path produces schema-valid output.

**Live test**
- Runs on a PDF set the user supplies.
- Skipped when the files or a Gemini key are missing.

## Phases

0. **Shared services and types.** Move the PDF reader to `services/pdf` and number parsing to `services/text`. Add types and config. Business Model and Market Intel tests stay green.
1. **Classify and extract,** with quote-on-page checks and the subtotal checks. The ledger gets its column-layout parser.
2. **Fill missing values,** tagging each as stated, calculated or missing.
3. **Calibration and DCF:** the benchmark loader and the three scenarios.
4. **Burn and runway** per scenario.
5. **Anomaly checks,** one file each, including Benford.
6. **Valuation sanity,** with separate priced and SAFE/note paths.
7. **Confidence, summary, trace and CLI:** add the scripts and the live test.
8. **Route and orchestrator wiring.** Needs approval.

## Verification

- `npx tsc --noEmit`.
- `npm run test:financial-forensics`.
- Every existing suite, especially Business Model and Market Intelligence after the phase 0 moves.
- A live run with `npm run forensics:run -- input.json` on a real or sample deck plus model PDF. Check that:
  - every stated value's quote is on its page;
  - calculated values show their formulas;
  - the tier and confidence match the documents given.

## Known limits

- **There is no free public dataset of stage benchmarks.** The table is pieced together from public SaaS surveys and Damodaran's data, so it covers SaaS only, and its terminal multiple and margin come from mature US public software. Fields with no source stay `null`, and the checks that need them are skipped (status `partial`). No value is invented to fill a gap.
- Deck numbers read off charts are approximate, and deck reliability is always low.
- A ledger PDF with no text layer can only be read by vision, so Benford is turned off for it.
- Gemini free-tier rate limits apply. PDFs over about 14 MB exceed the inline request limit, so the vision pass is skipped and only the text layer is used.
- A DCF for a pre-seed company is very sensitive to its assumptions. The output shows the three scenarios' spread rather than one number.
- Re-asking the founder about a large deck-to-model gap is out of scope for v1.

## Open questions

1. **Benchmark table (partly resolved 2026-12-26):** filled for SaaS from public sources. Open: private ARR multiples, non-SaaS categories, and the email-gated 2026 High Alpha + Visible report.
2. **Thresholds:** are the mismatch tolerances (10% / 25%) and the verdict thresholds (1.5× / 3×) acceptable as starting values?
3. **Environment (resolved 2026-12-26):** `FORENSICS_TEXT_MODEL` and `FORENSICS_BENCHMARK_FILE` were approved and are documented in `.env.example`.
4. **`founder_claims`:** in v1 they are context only. Should a numeric claim be checked like a deck value?
5. **Business Model's ingestion:** confirm that Business Model's ingestion can be moved to `services/pdf` in phase 0. The cache version bumps, so old cache entries are ignored.
