// src\tests\financialForensics\graph.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { FinancialForensicsOutputSchema } from "../../types/financialForensics";
import { createBenchmarks } from "../../agents/financialForensics/tools/calibration";
import { capTableDocument, deckDocument, defaultModel, ledgerDocument, modelDocument, NOW, run, TEST_BENCHMARK } from "./harness";

const fullSet = () => ({ model: modelDocument(defaultModel()), deck: deckDocument(), cap: capTableDocument() });

test("model + deck + cap table that agree: success in the model + deck tier", async () => {
    const { output } = await run(fullSet());
    assert.equal(FinancialForensicsOutputSchema.safeParse(output).success, true);
    assert.equal(output.status, "success");
    assert.equal(output.findings.data_tier, "model_and_deck");
    assert.deepEqual(output.findings.data_tier_used, { financial_model: "present", pitch_deck: "present", ledger_export: "absent" });
    assert.equal(output.findings.anomalies.filter((a) => a.type === "cross_document_mismatch").length, 0);
    assert.equal(output.confidence, 0.7);
    assert.deepEqual(output.sources_used, ["financial_model", "pitch_deck", "cap_table"]);

    const metrics = output.extracted_data!.company_metrics;
    assert.equal(metrics.arr.value, 63_540 * 12);
    assert.equal(metrics.arr.status, "calculated");
    assert.match(metrics.arr.formula!, /2025-06 revenue 63,540 x 12/);
    assert.equal(metrics.burn_monthly.value, 14_437 + 109_880 - 63_540);

    const scenarios = output.findings.scenarios!;
    assert.ok(scenarios.bear.implied_valuation! < scenarios.base.implied_valuation!);
    assert.ok(scenarios.base.implied_valuation! < scenarios.bull.implied_valuation!);
    // Losses scale with revenue while the margin is negative, so faster growth runs out of cash sooner.
    assert.ok(scenarios.bull.runway_months! <= scenarios.base.runway_months! && scenarios.base.runway_months! <= scenarios.bear.runway_months!);
    assert.equal(scenarios.base.months_to_next_raise, scenarios.base.runway_months! - 6);

    const valuation = output.findings.valuation_sanity!;
    assert.equal(valuation.round_type, "priced");
    assert.equal(valuation.ask_valuation, 18_000_000);
    assert.match(valuation.ask_vs_implied_base_case, /pre-money 15,000,000 \+ raise 3,000,000/);
    assert.deepEqual(valuation.comparable_stage_multiple_range, [10, 30]);
});

test("an internally clean model that contradicts the deck scores at most 0.35", async () => {
    const { output } = await run({ ...fullSet(), deck: deckDocument({ arr: "$1.1M", burn: "$61K", runway: "26 months" }) });
    const mismatch = output.findings.anomalies.find((a) => a.type === "cross_document_mismatch");
    assert.ok(mismatch);
    assert.equal(mismatch.severity, "high");
    assert.match(mismatch.location, /^arr: pitch deck page 2/);
    assert.ok(output.confidence <= 0.35, `confidence ${output.confidence}`);
});

test("deck only: directional scenarios, no runway, no anomaly checks, ceiling 0.3", async () => {
    const { output } = await run({ deck: deckDocument() });
    assert.equal(output.findings.data_tier, "deck_only");
    assert.equal(output.findings.anomalies.length, 0);
    const base = output.findings.scenarios!.base;
    assert.equal(base.runway_months, null);
    assert.match(String(base.key_assumptions.basis), /directional/);
    assert.ok(output.confidence <= 0.3);
    assert.equal(output.status, "partial");
});

test("no financial documents: failed", async () => {
    const other = { file: "notes.pdf", page_count: 1, pages: [{ page: 1, text: "Meeting notes", source: "pdf-text" as const }], text_layer: true, vision: "skipped" as const, notes: [] };
    const { output } = await run({ other });
    assert.equal(output.status, "failed");
    assert.match(output.findings.summary, /No financial data/);
    assert.equal(FinancialForensicsOutputSchema.safeParse(output).success, true);
});

test("invalid input: failed with the reason", async () => {
    const { output } = await run(fullSet(), { input: { stage: "series_z" } });
    assert.equal(output.status, "failed");
    assert.match(output.findings.limitations[0]!, /stage/);
});

test("a failed extractor makes the run partial and keeps the other documents", async () => {
    const { output } = await run(fullSet(), { fail: ["readDeck"] });
    assert.equal(output.status, "partial");
    assert.equal(output.findings.data_tier, "model_only");
    assert.notEqual(output.extracted_data!.financial_model, null);
    assert.ok(output.findings.limitations.some((l) => /pitch deck \(deck\.pdf\) could not be extracted/.test(l)));
});

test("no cap table: valuation is null, the run is partial and the summary names the missing data", async () => {
    const { model, deck } = fullSet();
    const { output } = await run({ model, deck });
    assert.equal(output.findings.valuation_sanity, null);
    assert.equal(output.status, "partial");
    assert.match(output.findings.summary, /Missing data: round valuation/);
});

test("a cap table that fails to extract is reported as such, not as missing", async () => {
    const { output } = await run(fullSet(), { fail: ["readCapTable"] });
    assert.equal(output.findings.valuation_sanity, null);
    assert.ok(output.findings.limitations.includes("Valuation sanity not checked: the cap table could not be extracted."));
});

test("a deck value is never filled from the model", async () => {
    const { output } = await run({ ...fullSet(), deck: deckDocument({ arr: "$762K" }) });
    const deck = output.extracted_data!.pitch_deck!.metrics;
    assert.equal(deck.runway_months.status, "missing");
    assert.equal(deck.burn_monthly.value, null);
    assert.notEqual(output.extracted_data!.company_metrics.runway_months.value, null);
});

test("ledger tier: transactions that match the model raise no mismatch; a 30% revenue gap is high", async () => {
    const n = defaultModel();
    const clean = await run({ ...fullSet(), ledger: ledgerDocument(n) });
    assert.equal(clean.output.findings.data_tier, "ledger");
    assert.equal(clean.output.findings.anomalies.filter((a) => a.type === "cross_document_mismatch").length, 0);
    const ledger = clean.output.extracted_data!.ledger_export!;
    assert.equal(ledger.rows, 18);
    assert.equal(ledger.monthly[0]!.revenue, n.revenue[0]);
    assert.equal(ledger.opening_balance.status, "calculated");
    assert.ok(clean.output.findings.limitations.some((l) => /Benford test skipped: \d+ usable ledger amounts/.test(l)));

    const gap = await run({ ...fullSet(), ledger: ledgerDocument(n, 0.7) });
    const revenue = gap.output.findings.anomalies.find((a) => a.type === "cross_document_mismatch" && a.location.startsWith("revenue"));
    assert.equal(revenue?.severity, "high");
    assert.ok(gap.output.confidence <= 0.35);
});

test("the trace is saved under raw_trace_id with LLM timings", async () => {
    const { output, traces } = await run(fullSet());
    const events = traces.traces.get(output.raw_trace_id);
    assert.ok(events);
    const timings = events.find((e) => e.stage === "timings");
    assert.ok(timings);
    assert.ok(Number(timings.data?.calls) >= 4);
});

test("a benchmark with unsourced fields skips only what needs them", async () => {
    const partial = { ...TEST_BENCHMARK, terminal_revenue_multiple: null, arr_multiple: null };
    const { output } = await run(fullSet(), { options: { benchmarks: createBenchmarks([partial], NOW, 365) } });
    assert.equal(output.findings.scenarios, null);
    assert.ok(output.findings.limitations.includes("DCF scenarios not run: the benchmark has no sourced terminal_revenue_multiple."));
    assert.ok(output.findings.limitations.some((l) => /Valuation sanity not checked: there is no DCF base case and no comparable stage multiple/.test(l)));
    assert.equal(output.status, "partial");
});

test("a field whose own source is a REPLACE placeholder is not used", async () => {
    const placeholder = { ...TEST_BENCHMARK, discount_rate_pct: { low: 1, base: 1, high: 1, source: "REPLACE with a source" } };
    const { output } = await run(fullSet(), { options: { benchmarks: createBenchmarks([placeholder], NOW, 365) } });
    assert.equal(output.findings.scenarios, null);
    assert.ok(output.findings.limitations.some((l) => /no sourced discount_rate_pct/.test(l)));
});
