// src\agents\financialForensics\tools\fillMissing.ts
// PRD §10: every value is read from a PDF, else calculated in code from raw data (formula and pages recorded),
// else null. Deck values are never filled from the model, or the deck-to-model check would compare the model with
// itself.
import {
    METRICS,
    type CapTableExtraction,
    type ConsistencyCheck,
    type DeckExtraction,
    type ExtractedData,
    type FfCategory,
    type LedgerExtraction,
    type LedgerMonth,
    type MetricRecords,
    type ModelExtraction,
    type MonthRow,
    type StatedVsCalculated,
    type ValueRecord,
} from "../../../types/financialForensics";
import { ledgerMonthly } from "./extractLedger";
import { calculatedValue, emptyMetrics, gapPct, missing, round } from "./verify";

export interface Extractions {
    model: ModelExtraction | null;
    deck: DeckExtraction | null;
    ledger: LedgerExtraction | null;
    cap: CapTableExtraction | null;
}

export interface FillResult {
    data: ExtractedData;
    /** Model months with ledger totals filled in (or ledger months alone when there is no model). */
    actuals: MonthRow[];
    /** Metrics computed from the model's own rows only: the model side of every cross-document check. */
    modelMetrics: MetricRecords;
    ledgerMonths: LedgerMonth[];
    flags: string[];
    limitations: string[];
}

const pagesOf = (...records: ValueRecord[]): number[] => records.flatMap((r) => r.source_pages);
const fmt = (n: number): string => round(n).toLocaleString("en-US");

/** Fills revenue, COGS, opex and cash from ledger totals where the model leaves them empty, and adds ledger-only months. */
function mergeLedger(actuals: MonthRow[], months: LedgerMonth[], ledger: LedgerExtraction): MonthRow[] {
    const byMonth = new Map(actuals.map((r) => [r.month, { ...r }]));
    const pages = (month: string) => ledger.transactions.filter((t) => t.month === month).map((t) => t.page);
    for (const m of months) {
        const row = byMonth.get(m.month) ?? {
            month: m.month, revenue: missing(), cogs: missing(), opex: missing(), net_burn: missing(),
            cash_balance: missing(), customers: missing(), churned_customers: missing(),
        };
        const fromLedger = (category: string, value: number) =>
            calculatedValue(value, `sum of ${m.month} ledger transactions classified as ${category}`, pages(m.month), "ledger_export", ledger.file);
        if (row.revenue.status === "missing") row.revenue = fromLedger("revenue", m.revenue);
        if (row.cogs.status === "missing") row.cogs = fromLedger("COGS", m.cogs);
        if (row.opex.status === "missing") row.opex = fromLedger("opex", m.opex);
        if (row.cash_balance.status === "missing" && m.closing_balance !== null) {
            row.cash_balance = calculatedValue(m.closing_balance, `${m.month} closing balance from the ledger (printed running balance, else opening balance + net transactions)`, pages(m.month), "ledger_export", ledger.file);
        }
        byMonth.set(m.month, row);
    }
    return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Net burn = COGS + opex - revenue for every month that has all three; a stated burn is kept and checked. */
function withNetBurn(actuals: MonthRow[], checks: ConsistencyCheck[]): MonthRow[] {
    return actuals.map((row) => {
        const { revenue, cogs, opex } = row;
        if (revenue.value === null || cogs.value === null || opex.value === null) return row;
        const burn = cogs.value + opex.value - revenue.value;
        if (row.net_burn.status === "stated" && row.net_burn.value !== null) {
            checks.push({
                check: "net burn = COGS + opex - revenue",
                document: "financial_model",
                location: `${row.month}, page ${row.net_burn.page}`,
                expected: burn,
                found: row.net_burn.value,
                passed: gapPct(row.net_burn.value, burn) <= 1,
            });
            return row;
        }
        const document = [revenue, cogs, opex].some((r) => r.document === "ledger_export") ? null : "financial_model";
        return {
            ...row,
            net_burn: calculatedValue(burn, `${fmt(cogs.value)} + ${fmt(opex.value)} - ${fmt(revenue.value)} (COGS + opex - revenue, ${row.month})`, pagesOf(revenue, cogs, opex), document),
        };
    });
}

/** Cash should fall by about the net burn each month; a break usually means financing or a misread cell. */
function cashContinuity(actuals: MonthRow[]): ConsistencyCheck[] {
    const checks: ConsistencyCheck[] = [];
    for (let i = 1; i < actuals.length; i++) {
        const [prev, cur] = [actuals[i - 1]!, actuals[i]!];
        if (prev.cash_balance.value === null || cur.cash_balance.value === null || cur.net_burn.value === null) continue;
        if (prev.cash_balance.status !== "stated" || cur.cash_balance.status !== "stated") continue;
        const expected = prev.cash_balance.value - cur.net_burn.value;
        const found = cur.cash_balance.value;
        checks.push({
            check: "cash balance falls by the net burn (a gap can be financing)",
            document: "financial_model",
            location: cur.month,
            expected,
            found,
            passed: gapPct(found, expected) <= 10,
        });
    }
    return checks;
}

const latestWith = (actuals: MonthRow[], field: "revenue" | "net_burn" | "cash_balance"): MonthRow | null =>
    [...actuals].reverse().find((r) => r[field].value !== null) ?? null;

/**
 * Headline metrics calculated from monthly actuals. growth_mom_pct is the compound monthly rate over the last
 * trailingMonths+1 revenue points, so one odd month does not dominate.
 */
export function deriveMetrics(actuals: MonthRow[], category: FfCategory, trailingMonths: number): MetricRecords {
    const metrics = emptyMetrics();
    const lastRevenue = latestWith(actuals, "revenue");
    if (lastRevenue) {
        const label = category === "saas" ? "ARR" : "annual run rate (revenue may not be recurring)";
        metrics.arr = calculatedValue(lastRevenue.revenue.value! * 12, `${lastRevenue.month} revenue ${fmt(lastRevenue.revenue.value!)} x 12 (${label})`, pagesOf(lastRevenue.revenue), lastRevenue.revenue.document, lastRevenue.revenue.file);
    }
    const lastBurn = latestWith(actuals, "net_burn");
    if (lastBurn) {
        metrics.burn_monthly = calculatedValue(lastBurn.net_burn.value!, `${lastBurn.month} net burn`, pagesOf(lastBurn.net_burn), lastBurn.net_burn.document, lastBurn.net_burn.file);
    }
    const lastCash = latestWith(actuals, "cash_balance");
    if (lastCash) {
        metrics.cash_balance = { ...lastCash.cash_balance, ...(lastCash.cash_balance.status === "stated" ? {} : { formula: `${lastCash.month}: ${lastCash.cash_balance.formula}` }) };
    }
    const burn = lastBurn?.net_burn.value ?? null;
    if (lastCash && burn !== null && burn > 0) {
        metrics.runway_months = calculatedValue(lastCash.cash_balance.value! / burn, `cash ${fmt(lastCash.cash_balance.value!)} (${lastCash.month}) / net burn ${fmt(burn)} (${lastBurn!.month})`, pagesOf(lastCash.cash_balance, lastBurn!.net_burn));
    }
    const revenues = actuals.filter((r) => r.revenue.value !== null).slice(-(trailingMonths + 1));
    const first = revenues[0];
    const last = revenues[revenues.length - 1];
    if (revenues.length >= 3 && first && last && first.revenue.value! > 0 && last.revenue.value! > 0) {
        const steps = revenues.length - 1;
        const rate = (Math.pow(last.revenue.value! / first.revenue.value!, 1 / steps) - 1) * 100;
        metrics.growth_mom_pct = calculatedValue(rate, `compound monthly revenue growth ${first.month} to ${last.month}: (${fmt(last.revenue.value!)} / ${fmt(first.revenue.value!)})^(1/${steps}) - 1`, pagesOf(...revenues.map((r) => r.revenue)));
    }
    return metrics;
}

/** Stated where a document states it, else calculated; a deck value is the last resort and stays labelled as deck. */
function companyMetrics(stated: MetricRecords | null, calculated: MetricRecords, deck: MetricRecords | null): MetricRecords {
    const out = emptyMetrics();
    for (const metric of METRICS) {
        const candidates = [stated?.[metric], calculated[metric], deck?.[metric]];
        out[metric] = candidates.find((r): r is ValueRecord => r !== undefined && r.status !== "missing") ?? missing();
    }
    return out;
}

export function buildExtractedData(ex: Extractions, category: FfCategory, trailingMonths: number, ignoreGapPct: number): FillResult {
    const flags: string[] = [];
    const limitations: string[] = [];
    const checks: ConsistencyCheck[] = [...(ex.model?.checks ?? [])];

    const ledgerMonths = ex.ledger ? ledgerMonthly(ex.ledger) : [];
    if (ex.ledger) {
        const unclassified = ex.ledger.transactions.filter((t) => t.category === null || t.amount === null).length;
        if (unclassified > 0) limitations.push(`${unclassified} of ${ex.ledger.transactions.length} ledger rows have no category or direction and are left out of the monthly totals.`);
        limitations.push("Churned customers are not calculated from the ledger: its rows do not identify customers reliably.");
    }

    const modelActuals = withNetBurn(ex.model?.actuals ?? [], checks);
    const modelMetrics = deriveMetrics(modelActuals, category, trailingMonths);
    const allActuals = ex.ledger ? withNetBurn(mergeLedger(modelActuals, ledgerMonths, ex.ledger), []) : modelActuals;
    checks.push(...cashContinuity(allActuals));
    const calculated = deriveMetrics(allActuals, category, trailingMonths);

    const statedVsCalculated: StatedVsCalculated[] = [];
    if (ex.model) {
        for (const metric of METRICS) {
            const s = ex.model.stated[metric].value;
            const c = modelMetrics[metric].value;
            if (s === null || c === null) continue;
            const gap = round(gapPct(s, c), 1);
            statedVsCalculated.push({ metric, document: "financial_model", stated: s, calculated: c, gap_pct: gap });
            if (gap > ignoreGapPct) flags.push(`The model states ${metric} = ${fmt(s)}, but its own monthly rows give ${fmt(c)} (${gap}% apart).`);
        }
    }
    for (const failed of checks.filter((c) => !c.passed)) {
        flags.push(`Consistency check failed: ${failed.check} at ${failed.location} (expected ${fmt(failed.expected)}, found ${fmt(failed.found)}).`);
    }

    const burn = calculated.burn_monthly.value;
    if (calculated.runway_months.status === "missing" && burn !== null && burn <= 0) {
        limitations.push("Runway is not calculated: the latest month's net burn is zero or negative (cash-flow positive).");
    }

    const data: ExtractedData = {
        currency: ex.model?.currency ?? ex.ledger?.currency ?? ex.deck?.currency ?? ex.cap?.currency ?? null,
        financial_model: ex.model
            ? { file: ex.model.file, units: ex.model.units, actuals: allActuals, projections: ex.model.projections, stated: ex.model.stated }
            : null,
        pitch_deck: ex.deck ? { file: ex.deck.file, metrics: ex.deck.metrics, tables: ex.deck.tables, figures: ex.deck.figures } : null,
        ledger_export: ex.ledger
            ? {
                file: ex.ledger.file,
                source: ex.ledger.source,
                rows: ex.ledger.transactions.length,
                rows_from_text_layer: ex.ledger.rows_from_text_layer,
                unclassified_rows: ex.ledger.transactions.filter((t) => t.category === null || t.amount === null).length,
                opening_balance: ex.ledger.opening_balance,
                monthly: ledgerMonths,
            }
            : null,
        cap_table: ex.cap
            ? { file: ex.cap.file, round_type: ex.cap.round_type, valuation_basis: ex.cap.valuation_basis, round_date: ex.cap.round_date, values: ex.cap.values }
            : null,
        company_metrics: companyMetrics(ex.model?.stated ?? null, calculated, ex.deck?.metrics ?? null),
        consistency_checks: checks,
        stated_vs_calculated: statedVsCalculated,
    };
    return { data, actuals: allActuals, modelMetrics, ledgerMonths, flags, limitations };
}
