// src\tests\financialForensics\tools.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_CONFIG } from "../../agents/financialForensics/config";
import { benfordCheck, crossDocumentSeverity, growthCheck, roundNumberCheck } from "../../agents/financialForensics/tools/anomalies";
import { benfordTest } from "../../agents/financialForensics/tools/benford";
import { tierFor } from "../../agents/financialForensics/tools/classify";
import { scoreConfidence } from "../../agents/financialForensics/tools/confidence";
import { checkCapTableRead } from "../../agents/financialForensics/tools/extractDocuments";
import { buildLedgerExtraction, parseLedgerDate, parseLedgerRows } from "../../agents/financialForensics/tools/extractLedger";
import { checkModelRead } from "../../agents/financialForensics/tools/extractModel";
import { buildExtractedData } from "../../agents/financialForensics/tools/fillMissing";
import { askValuation, checkValuation } from "../../agents/financialForensics/tools/valuation";
import { calculatedValue, missing, periodInHeader, statedValue, verifyAmount } from "../../agents/financialForensics/tools/verify";
import { parseAmount } from "../../services/text/numbers";
import type { Anomaly, LedgerTransaction, MonthRow } from "../../types/financialForensics";
import type { PdfDocument } from "../../types/pdf";
import { capTableDocument, defaultModel, modelDocument } from "./harness";

const page = (text: string, n = 1): PdfDocument => ({
    file: "doc.pdf", page_count: n, pages: [{ page: n, text, source: "pdf-text" }], text_layer: true, vision: "skipped", notes: [],
});

// ==================== Numbers and verification ====================

test("amounts are parsed by code: scale words, lakh/crore, parentheses, percentages, placeholders", () => {
    assert.equal(parseAmount("₹2.5 crore")?.value, 25_000_000);
    assert.equal(parseAmount("₹2.5 crore")?.currency, "INR");
    assert.equal(parseAmount("$1.2M")?.value, 1_200_000);
    assert.equal(parseAmount("12 lakh")?.value, 1_200_000);
    assert.equal(parseAmount("(45,000)")?.value, -45_000);
    assert.equal(parseAmount("1,23,456.78")?.value, 123_456.78);
    assert.equal(parseAmount("-3.4%")?.percent, true);
    assert.equal(parseAmount("-3.4%")?.value, -3.4);
    assert.equal(parseAmount("18 months")?.value, 18);
    assert.equal(parseAmount("-"), null);
    assert.equal(parseAmount("n/a"), null);
});

test("a value is kept only when its quote is on the cited page and contains the number and scale", () => {
    const doc = page("ARR $1.2M as of June", 3);
    assert.equal(verifyAmount(doc, 3, "ARR $1.2M", "$1.2M").ok, true);
    assert.equal(verifyAmount(doc, 2, "ARR $1.2M", "$1.2M").ok, false, "wrong page");
    assert.equal(verifyAmount(doc, 3, "ARR $1.5M", "$1.5M").ok, false, "quote not on page");
    assert.equal(verifyAmount(doc, 3, "ARR $1.2M", "$1.2B").ok, false, "scale not in quote");
});

test("a month must be in the column heading", () => {
    assert.equal(periodInHeader("2025-03", "Month Jan-25 Feb-25 Mar-25"), true);
    assert.equal(periodInHeader("2025-03", "Jan 2025 Feb 2025 Mar 2025"), true);
    assert.equal(periodInHeader("2025-03", "2025-01 2025-02 2025-03"), true);
    assert.equal(periodInHeader("2025-04", "Month Jan-25 Feb-25 Mar-25"), false);
    assert.equal(periodInHeader("2024-03", "Month Jan-25 Feb-25 Mar-25"), false);
});

test("model rows: values out of order or in a missing month are rejected; the unit line scales money, not counts", () => {
    const text = "All figures in USD thousands\nMonth Jan-25 Feb-25 Mar-25\nRevenue 41 45 49\nCustomers 112 121 130";
    const doc = page(text);
    const header = "Month Jan-25 Feb-25 Mar-25";
    const result = checkModelRead({
        units: { scale: "thousand", currency: "USD", page: 1, quote: "All figures in USD thousands" },
        rows: [
            { section: "actual", field: "revenue", page: 1, header_quote: header, row_quote: "Revenue 41 45 49", periods: ["2025-01", "2025-02", "2025-03"], raw_values: ["41", "49", "45"] },
            { section: "actual", field: "customers", page: 1, header_quote: header, row_quote: "Customers 112 121 130", periods: ["2025-01", "2025-02", "2025-04"], raw_values: ["112", "121", "130"] },
        ],
        stated: [],
    }, doc);
    assert.equal(result.actuals[0]!.revenue.value, 41_000);
    assert.equal(result.actuals[1]!.revenue.value, 49_000);
    assert.equal(result.actuals.find((r) => r.month === "2025-03"), undefined, "45 after 49 is out of order");
    assert.equal(result.actuals[0]!.customers.value, 112, "counts ignore the money unit line");
    assert.ok(result.rejected.some((r) => /not in the row \(in order\)/.test(r)));
    assert.ok(result.rejected.some((r) => /"2025-04" is not in the column heading/.test(r)));
});

test("a printed subtotal that does not add up is a failed consistency check", () => {
    const header = "Month Jan-25";
    const doc = page(`${header}\nCOGS 100\nOpex 200\nTotal costs 350`);
    const row = (field: "cogs" | "opex" | "total_costs", quote: string, value: string) =>
        ({ section: "actual" as const, field, page: 1, header_quote: header, row_quote: quote, periods: ["2025-01"], raw_values: [value] });
    const result = checkModelRead({ units: null, rows: [row("cogs", "COGS 100", "100"), row("opex", "Opex 200", "200"), row("total_costs", "Total costs 350", "350")], stated: [] }, doc);
    const check = result.checks.find((c) => c.check === "total costs = COGS + opex");
    assert.equal(check?.passed, false);
    assert.equal(check?.expected, 300);
});

// ==================== Missing and calculated values ====================

const month = (m: string, revenue: number | null, cogs: number | null, opex: number | null, cash: number | null): MonthRow => {
    const v = (x: number | null) => (x === null ? missing() : statedValue(x, "financial_model", "model.pdf", 2, String(x)));
    return { month: m, revenue: v(revenue), cogs: v(cogs), opex: v(opex), net_burn: missing(), cash_balance: v(cash), customers: missing(), churned_customers: missing() };
};

test("burn and runway are calculated with their formula; runway is null when burn is zero or negative", () => {
    const model = { file: "model.pdf", currency: "USD", units: null, projections: [], stated: { ...buildEmpty() }, checks: [], rejected: [],
        actuals: [month("2025-01", 50_000, 10_000, 90_000, 1_000_000), month("2025-02", 55_000, 11_000, 94_000, 950_000)] };
    const fill = buildExtractedData({ model, deck: null, ledger: null, cap: null }, "saas", 6, 3);
    const m = fill.data.company_metrics;
    assert.equal(m.burn_monthly.value, 50_000);
    assert.equal(m.burn_monthly.status, "calculated");
    assert.equal(m.runway_months.value, 19);
    assert.match(m.runway_months.formula!, /cash 950,000 \(2025-02\) \/ net burn 50,000/);

    const profitable = { ...model, actuals: [month("2025-01", 200_000, 10_000, 90_000, 1_000_000)] };
    const fill2 = buildExtractedData({ model: profitable, deck: null, ledger: null, cap: null }, "saas", 6, 3);
    assert.equal(fill2.data.company_metrics.runway_months.status, "missing");
    assert.ok(fill2.limitations.some((l) => /cash-flow positive/.test(l)));
});

test("a stated model value that disagrees with the model's own rows is kept and flagged", () => {
    const stated = { ...buildEmpty(), arr: statedValue(900_000, "financial_model", "model.pdf", 1, "ARR $900K") };
    const model = { file: "model.pdf", currency: "USD", units: null, projections: [], stated, checks: [], rejected: [],
        actuals: [month("2025-01", 50_000, 10_000, 90_000, 1_000_000)] };
    const fill = buildExtractedData({ model, deck: null, ledger: null, cap: null }, "saas", 6, 3);
    assert.equal(fill.data.company_metrics.arr.value, 900_000, "the stated value wins");
    assert.equal(fill.data.stated_vs_calculated[0]?.calculated, 600_000);
    assert.ok(fill.flags.some((f) => /states arr = 900,000.*600,000/.test(f)));
});

function buildEmpty() {
    return { arr: missing(), burn_monthly: missing(), runway_months: missing(), growth_mom_pct: missing(), cash_balance: missing() };
}

// ==================== Anomalies ====================

test("one round number is low severity; round figures across the P&L are high", () => {
    const irregular = defaultModel();
    const actuals = checkModelRead(modelDocument(irregular).read, modelDocument(irregular).doc).actuals;
    assert.deepEqual(roundNumberCheck(actuals, "model_only", DEFAULT_CONFIG.round_numbers), []);

    const one = { ...irregular, revenue: [41_230, 44_870, 48_915, 53_402, 58_117, 60_000] };
    const single = roundNumberCheck(checkModelRead(modelDocument(one).read, modelDocument(one).doc).actuals, "model_only", DEFAULT_CONFIG.round_numbers);
    assert.equal(single[0]?.severity, "low");

    const plugged = { ...irregular, revenue: [40_000, 45_000, 50_000, 55_000, 58_117, 60_000], opex: [100_000, 100_000, 100_000, 105_000, 107_032, 110_000] };
    const pattern = roundNumberCheck(checkModelRead(modelDocument(plugged).read, modelDocument(plugged).doc).actuals, "model_only", DEFAULT_CONFIG.round_numbers);
    assert.equal(pattern[0]?.severity, "high");
});

test("growth: a stated rate far above the actuals is flagged", () => {
    const stated = statedValue(15, "pitch_deck", "deck.pdf", 4, "15% MoM");
    const computed = calculatedValue(6, "compound monthly revenue growth", [2]);
    const found = growthCheck([{ label: "pitch deck", record: stated }], computed, [], [], "model_and_deck", DEFAULT_CONFIG.growth);
    assert.equal(found[0]?.severity, "medium");
    assert.match(found[0]!.explanation, /15% monthly growth; the actuals give 6%/);
});

test("cross-document gaps: under 3% is ignored, then low / medium / high", () => {
    const c = DEFAULT_CONFIG.cross_document;
    assert.equal(crossDocumentSeverity(2, c), null);
    assert.equal(crossDocumentSeverity(8, c), "low");
    assert.equal(crossDocumentSeverity(20, c), "medium");
    assert.equal(crossDocumentSeverity(40, c), "high");
});

// Low-discrepancy log-uniform amounts follow Benford's law closely; uniform 4-digit amounts do not.
const naturalAmounts = (n: number) => Array.from({ length: n }, (_, i) => Math.pow(10, 1 + 4 * ((i * 0.6180339887) % 1)));
const fabricatedAmounts = (n: number) => Array.from({ length: n }, (_, i) => 1000 + ((i * 7919) % 9000));
const txns = (amounts: number[]): LedgerTransaction[] =>
    amounts.map((a) => ({ date: "2025-01-01", month: "2025-01", description: "x", amount: -a, magnitude: Number(a.toFixed(2)), balance: null, page: 1, category: "opex" }));

test("Benford: off below 300 rows or without a text layer; natural amounts pass, fabricated ones are flagged", () => {
    const cfg = DEFAULT_CONFIG.benford;
    assert.match(benfordCheck(txns(naturalAmounts(200)), true, "ledger", cfg).skipped!, /200 usable ledger amounts/);
    assert.match(benfordCheck(txns(naturalAmounts(400)), false, "ledger", cfg).skipped!, /no text layer/);
    assert.ok(benfordTest(naturalAmounts(400)).mad < cfg.close);
    assert.deepEqual(benfordCheck(txns(naturalAmounts(400)), true, "ledger", cfg).anomalies, []);
    const flagged = benfordCheck(txns(fabricatedAmounts(400)), true, "ledger", cfg).anomalies;
    assert.equal(flagged[0]?.type, "benford_deviation");
    assert.equal(flagged[0]?.severity, "high");
});

// ==================== Ledger parsing ====================

test("ledger dates are read in the layout's order", () => {
    assert.equal(parseLedgerDate("03/04/2025 Payroll", "day_first")?.iso, "2025-04-03");
    assert.equal(parseLedgerDate("03/04/2025 Payroll", "month_first")?.iso, "2025-03-04");
    assert.equal(parseLedgerDate("2025-04-03 Payroll", "year_first")?.iso, "2025-04-03");
    assert.equal(parseLedgerDate("Apr 3, 2025 Payroll", "month_first")?.iso, "2025-04-03");
    assert.equal(parseLedgerDate("Opening balance", "day_first"), null);
});

test("debit/credit rows without a sign take their direction from the running balance", () => {
    const doc = page("Date Description Debit Credit Balance\n01/01/2025 Opening deposit 1,000.00 5,000.00\n02/01/2025 Rent 400.00 4,600.00\n03/01/2025 Invoice 41 250.00 4,850.00");
    const layout = { source: "none" as const, date_order: "day_first" as const, amount_layout: "debit_credit" as const, has_balance_column: true, currency: "USD", page: 1, sample_quote: "02/01/2025 Rent 400.00 4,600.00" };
    const rows = parseLedgerRows(doc, layout);
    assert.deepEqual(rows.map((r) => r.amount), [null, -400, 250]);
    assert.deepEqual(rows.map((r) => r.magnitude), [1000, 400, 250]);
    assert.equal(rows[2]!.description, "Invoice 41");
    const ledger = buildLedgerExtraction(doc, layout, rows);
    assert.equal(ledger.opening_balance.status, "missing", "the first row's direction is unknown, so no opening balance");
});

// ==================== Valuation ====================

test("priced round: post-money = pre-money + raise; the raise is never used as the valuation", () => {
    const cap = capTableDocument();
    const extraction = checkCapTableRead(cap.read, cap.doc);
    const { ask } = askValuation(extraction);
    assert.equal(ask?.value, 18_000_000);
    assert.equal(ask?.basis, "post_money");

    const raiseOnly = checkCapTableRead({ ...cap.read, valuation_basis: null, amounts: [cap.read.amounts[0]!] }, cap.doc);
    const result = askValuation(raiseOnly);
    assert.equal(result.ask, null);
    assert.match(result.note!, /no post-money or pre-money valuation/);
});

test("SAFE: the cap is used on the basis the document states, with the discount noted", () => {
    const doc = page("Post-money SAFE with a valuation cap of $12M and a 20% discount");
    const extraction = checkCapTableRead({
        round_type: { value: "safe_or_note", page: 1, quote: "Post-money SAFE" },
        valuation_basis: { value: "post_money", page: 1, quote: "Post-money SAFE" },
        round_date: null,
        amounts: [
            { field: "valuation_cap", page: 1, quote: "valuation cap of $12M", raw_value: "$12M" },
            { field: "discount_pct", page: 1, quote: "a 20% discount", raw_value: "20%" },
        ],
    }, doc);
    const { ask } = askValuation(extraction);
    assert.equal(ask?.roundType, "safe_or_note");
    assert.equal(ask?.basis, "post_money");
    assert.match(ask!.derivation, /20% discount/);
    const { sanity } = checkValuation(ask!, 10_000_000, 600_000, { low: 10, high: 30 }, DEFAULT_CONFIG.valuation);
    assert.equal(sanity?.verdict, "reasonable");
    assert.equal(sanity?.implied_arr_multiple, 20);
});

test("valuation verdicts follow the ratio to the base case", () => {
    const ask = { roundType: "priced" as const, value: 30_000_000, basis: "post_money" as const, derivation: "test" };
    const v = (base: number | null) => checkValuation(ask, base, null, null, DEFAULT_CONFIG.valuation).sanity?.verdict;
    assert.equal(v(25_000_000), "reasonable");
    assert.equal(v(12_000_000), "stretched");
    assert.equal(v(5_000_000), "disconnected");
    assert.equal(v(null), undefined, "no base case and no range: not checked");
});

// ==================== Tier and confidence ====================

test("the tier follows from the documents that yielded data", () => {
    assert.equal(tierFor(new Set(["financial_model", "pitch_deck", "ledger_export"])), "ledger");
    assert.equal(tierFor(new Set(["financial_model", "pitch_deck"])), "model_and_deck");
    assert.equal(tierFor(new Set(["financial_model"])), "model_only");
    assert.equal(tierFor(new Set(["pitch_deck"])), "deck_only");
    assert.equal(tierFor(new Set(["cap_table"])), null);
});

test("confidence: tier ceiling x completeness, penalties, and the 0.35 cap on a high cross-document mismatch", () => {
    const anomaly = (type: Anomaly["type"], severity: Anomaly["severity"]): Anomaly => ({ type, severity, location: "x", method_confidence: "x", explanation: "x" });
    assert.equal(scoreConfidence("ledger", 1, [], DEFAULT_CONFIG), 0.9);
    assert.equal(scoreConfidence("model_only", 0.8, [], DEFAULT_CONFIG), 0.44);
    assert.equal(scoreConfidence("model_and_deck", 1, [anomaly("cross_document_mismatch", "medium")], DEFAULT_CONFIG), 0.63);
    assert.equal(scoreConfidence("ledger", 1, [anomaly("cross_document_mismatch", "high")], DEFAULT_CONFIG), 0.35);
    assert.equal(scoreConfidence("model_and_deck", 1, [anomaly("margin_inconsistency", "high")], DEFAULT_CONFIG), 0.65);
    assert.equal(scoreConfidence("deck_only", 0.1, Array(5).fill(anomaly("cross_document_mismatch", "high")), DEFAULT_CONFIG), 0);
});
