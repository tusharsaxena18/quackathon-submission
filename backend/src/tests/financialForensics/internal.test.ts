// src\tests\financialForensics\internal.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONFIG } from "../../agents/financialForensics/config";
import { checkDeckRead } from "../../agents/financialForensics/tools/extractDocuments";
import { normalizeTablePeriod, periodNamedIn } from "../../agents/financialForensics/tools/extractTables";
import { internalConsistency } from "../../agents/financialForensics/tools/internalChecks";
import { FinancialForensicsOutputSchema } from "../../types/financialForensics";
import { cleanPnl, deckDocument, pnlDeckDocument, run, type PnlDeckNumbers } from "./harness";

const consistency = (n: PnlDeckNumbers) => {
    const { doc, read, tables } = pnlDeckDocument(n);
    const deck = checkDeckRead(read, doc, tables);
    return { deck, ...internalConsistency(deck, DEFAULT_CONFIG.internal) };
};

// ==================== Periods ====================

test("periods: only year_N and fy_YYYY keys, named the way decks write them", () => {
    assert.equal(normalizeTablePeriod("Year 1"), "year_1");
    assert.equal(normalizeTablePeriod("FY2025"), "fy_2025");
    assert.equal(normalizeTablePeriod("month_3"), null);
    assert.equal(periodNamedIn("year_1", "First Year Projections"), true);
    assert.equal(periodNamedIn("year_1", "Expected units to be sold in Year 1"), true);
    assert.equal(periodNamedIn("year_2", "AREA | Y2 | Y3"), true);
    assert.equal(periodNamedIn("year_1", "Year 10 outlook"), false);
    assert.equal(periodNamedIn("year_1", "Monthly projections"), false);
    assert.equal(periodNamedIn("fy_2025", "Plan for FY25"), true);
});

// ==================== Verification ====================

test("deck tables and figures are verified: period named, every cell in its row in order", () => {
    const clean = pnlDeckDocument(cleanPnl());
    const ok = checkDeckRead(clean.read, clean.doc, clean.tables);
    assert.deepEqual(ok.rejected, []);
    assert.equal(ok.tables.length, 7);
    assert.equal(ok.tables[0]!.printed_total, 82_750);
    assert.equal(ok.tables[0]!.from_vision, true);
    assert.equal(ok.figures.find((f) => f.field === "revenue")!.record.value, 82_750);
    assert.equal(ok.currency, "INR");

    const { doc, read, tables } = pnlDeckDocument(cleanPnl());
    tables.tables[0]!.period = "year_2";
    tables.tables[1]!.rows[0]!.raw_values.reverse();
    tables.figures[0]!.period_quote = "Revenues";
    const bad = checkDeckRead(read, doc, tables);
    assert.equal(bad.tables.length, 0);
    assert.equal(bad.figures.length, 1, "only the tax-rate figure survives");
    assert.equal(bad.rejected.length, 3);
    assert.match(bad.rejected.join("\n"), /period "year_2" is not named/);
    assert.match(bad.rejected.join("\n"), /is not in the row \(in order\)/);
});

// ==================== Checks ====================

test("a deck whose totals, identities, tax and repeated figures agree has no findings", () => {
    const { checks, findings } = consistency(cleanPnl());
    assert.deepEqual(findings, []);
    assert.ok(checks.length >= 10);
    assert.ok(checks.every((c) => c.passed));
});

test("a printed total that disagrees with its rows is a finding; rounding is not", () => {
    const { checks, findings } = consistency({ ...cleanPnl(), totals: { cogs: 20_000, revenue: 83_000 } });
    const totals = findings.filter((f) => /row total/.test(f.location));
    assert.equal(totals.length, 1);
    assert.equal(totals[0]!.severity, "high");
    assert.match(totals[0]!.explanation, /prints a Year 1 total of 20,000, but its 3 monthly cells add up to 16,550/);
    assert.equal(totals[0]!.vision, true);
    assert.equal(checks.find((c) => /revenue total/.test(c.check))!.passed, true, "83,000 vs 82,750 is within rounding");
});

test("profit after tax above EBITDA x (1 - stated rate) is a finding", () => {
    const n = cleanPnl();
    const ebitda = n.revenue.map((r, i) => r - n.cogs[i]! - n.opex[i]!);
    const { findings } = consistency({ ...n, netProfit: ebitda });
    const tax = findings.find((f) => /tax/.test(f.location));
    assert.ok(tax);
    assert.equal(tax.severity, "high");
    assert.match(tax.explanation, /month 1 shows 5,500, at most 4,125 is possible/);
    assert.match(tax.explanation, /rate stated at page 3/);
    assert.match(tax.explanation, /3 of 3 months disagree/);
});

test("a figure the deck repeats with different values is one finding listing every copy", () => {
    const { findings } = consistency({ ...cleanPnl(), summaryRevenue: 68_719, yearTableRevenue: 150_000 });
    const repeated = findings.filter((f) => /^pitch deck: revenue for Year 1/.test(f.location));
    assert.equal(repeated.length, 1);
    assert.equal(repeated[0]!.severity, "high");
    const text = repeated[0]!.explanation;
    assert.match(text, /3 different ways/);
    assert.match(text, /82,750 \(page 2, revenue row total\)/);
    assert.match(text, /150,000 \(page 4, revenue row, Year 1 column\)/);
    assert.match(text, /68,719 \(page 3\)/);
    assert.equal(repeated[0]!.location, "pitch deck: revenue for Year 1, pages 2, 3, 4");
});

test("graph: a deck with only P&L tables is present, and its contradictions are anomalies", async () => {
    const n = cleanPnl();
    const ebitda = n.revenue.map((r, i) => r - n.cogs[i]! - n.opex[i]!);
    const { output } = await run({ deck: pnlDeckDocument({ ...n, netProfit: ebitda, summaryRevenue: 68_719 }) }, { input: { stage: "pre_seed" } });
    assert.equal(FinancialForensicsOutputSchema.safeParse(output).success, true);
    assert.equal(output.findings.data_tier, "deck_only");
    const internal = output.findings.anomalies.filter((a) => a.type === "internal_inconsistency");
    assert.equal(internal.length, 2);
    assert.ok(internal.every((a) => /vision transcript/.test(a.method_confidence) && /^deck-only tier/.test(a.method_confidence)));
    assert.equal(output.extracted_data!.pitch_deck!.tables.length, 7);
    assert.equal(output.extracted_data!.consistency_checks.filter((c) => !c.passed).length, 2);
    assert.ok(output.confidence <= 0.3);
});

test("graph: a failed table read keeps the deck's headline values and names the pages it skipped", async () => {
    const { doc, tables } = pnlDeckDocument(cleanPnl());
    const withArr = deckDocument({ arr: "$762K" });
    const deck = { doc: { ...doc, pages: [...doc.pages, { ...withArr.doc.pages[1]!, page: 5 }], page_count: 5 }, read: { reads: withArr.read.reads.map((r) => ({ ...r, page: 5 })) }, tables };
    const { output } = await run({ deck }, { fail: ["readDeckTables"] });
    assert.equal(output.extracted_data!.pitch_deck!.metrics.arr.value, 762_000);
    assert.equal(output.extracted_data!.pitch_deck!.tables.length, 0);
    assert.ok(output.findings.limitations.some((l) => /^Tables on deck pages 2, 3, 4 were not read/.test(l)));
});

test("graph: a failed headline read keeps the deck's tables and their findings", async () => {
    const { output } = await run({ deck: pnlDeckDocument({ ...cleanPnl(), summaryRevenue: 68_719 }) }, { fail: ["readDeck"] });
    assert.equal(output.findings.data_tier, "deck_only");
    assert.equal(output.findings.anomalies.filter((a) => a.type === "internal_inconsistency").length, 1);
    assert.ok(output.findings.limitations.some((l) => /^The deck's ARR, burn, runway, growth and cash were not read \(readDeck unavailable\)/.test(l)));
});
