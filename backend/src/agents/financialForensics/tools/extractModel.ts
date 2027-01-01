// src\agents\financialForensics\tools\extractModel.ts
// Financial model extraction. The LLM returns whole rows (row text, column heading, months, values); code checks
// each value is in its row in order, that its month is in the heading, and that subtotals add up.
import { currencyCode, parseAmount, scaleInText, scaled, stripSeparators } from "../../../services/text/numbers";
import type { Scale } from "../../../types/numbers";
import type { PdfDocument } from "../../../types/pdf";
import type {
    ConsistencyCheck,
    MetricRecords,
    ModelExtraction,
    ModelRead,
    ModelRowField,
    MonthRow,
    ProjectionRow,
    StatedRead,
    ValueRecord,
} from "../../../types/financialForensics";
import { emptyMetrics, gapPct, isApproximate, missing, normalizePeriod, periodInHeader, quoteOnPage, statedValue, verifyAmount } from "./verify";

/** Money rows take the document's unit line ("in USD thousands"); counts never do. */
const MONEY_FIELDS = new Set<ModelRowField>(["revenue", "cogs", "opex", "total_costs", "net_burn", "cash_balance"]);
const MONEY_METRICS = new Set<StatedRead["field"]>(["arr", "burn_monthly", "cash_balance"]);
// Subtotals may be rounded in the sheet; anything beyond this is a misread or an arithmetic error.
const SUBTOTAL_TOLERANCE_PCT = 1;

type Cell = { value: number; page: number; quote: string };
type Grid = Map<string, Partial<Record<ModelRowField, Cell>>>;

/** The numbers a row line prints, in order, with separators removed. */
export const numbersIn = (text: string): number[] =>
    [...stripSeparators(text).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

/**
 * Applies the document's unit scale to a value the cell writes without one. A cell that carries its own scale
 * ("1.2M") keeps it; a percentage is never a money amount.
 */
function cellValue(raw: string, field: ModelRowField, docScale: Scale): number | null {
    const parsed = parseAmount(raw);
    if (!parsed || parsed.percent) return null;
    if (parsed.scale !== "none" || !MONEY_FIELDS.has(field)) return parsed.value;
    return scaled(parsed.value, docScale);
}

/** A stated headline metric (ARR, burn, runway, growth, cash), verified against its page. */
export function verifyStated(
    read: StatedRead,
    doc: PdfDocument,
    document: "financial_model" | "pitch_deck",
    docScale: Scale,
): { record: ValueRecord } | { reason: string } {
    const check = verifyAmount(doc, read.page, read.quote, read.raw_value);
    if (!check.ok) return { reason: `${read.field} on page ${read.page}: ${check.reason}` };
    const { parsed } = check;
    if (read.field === "growth_mom_pct" && !parsed.percent) return { reason: `growth on page ${read.page} is not a percentage` };
    if (read.field !== "growth_mom_pct" && parsed.percent) return { reason: `${read.field} on page ${read.page} is a percentage` };
    const value = MONEY_METRICS.has(read.field) && parsed.scale === "none" ? scaled(parsed.value, docScale) : parsed.value;
    return { record: statedValue(value, document, doc.file, read.page, read.quote, isApproximate(read.quote, read.read_from)) };
}

export function collectStated(reads: StatedRead[], doc: PdfDocument, document: "financial_model" | "pitch_deck", docScale: Scale, rejected: string[]): MetricRecords {
    const metrics = emptyMetrics();
    for (const read of reads) {
        const result = verifyStated(read, doc, document, docScale);
        if ("reason" in result) {
            rejected.push(result.reason);
            continue;
        }
        const current = metrics[read.field];
        if (current.status === "missing") {
            metrics[read.field] = result.record;
        } else if (current.value !== result.record.value) {
            // The first verified read is kept; a document that states two values for one metric is worth knowing.
            rejected.push(`${read.field}: page ${read.page} states ${result.record.value}, page ${current.page} states ${current.value}; the first is kept`);
        }
    }
    return metrics;
}

function readRows(read: ModelRead, doc: PdfDocument, docScale: Scale, rejected: string[]): { actual: Grid; projection: Grid } {
    const grids = { actual: new Map() as Grid, projection: new Map() as Grid };
    for (const row of read.rows) {
        const where = `${row.section} ${row.field} on page ${row.page}`;
        if (!quoteOnPage(doc, row.page, row.row_quote)) {
            rejected.push(`${where}: row text not found on the page`);
            continue;
        }
        if (!quoteOnPage(doc, row.page, row.header_quote)) {
            rejected.push(`${where}: column heading not found on the page`);
            continue;
        }
        if (row.periods.length !== row.raw_values.length) {
            rejected.push(`${where}: ${row.periods.length} months for ${row.raw_values.length} values`);
            continue;
        }
        // Values must appear in the row in the same order, so a value cannot be moved to another month.
        const printed = numbersIn(row.row_quote);
        let cursor = 0;
        row.periods.forEach((period, i) => {
            const raw = row.raw_values[i]!;
            const month = normalizePeriod(period);
            const parsed = parseAmount(raw);
            if (!parsed) return; // "-" or "n/a": the cell is empty, which is missing, not zero.
            if (!month || !periodInHeader(month, row.header_quote)) {
                rejected.push(`${where}: month "${period}" is not in the column heading`);
                return;
            }
            const at = printed.findIndex((n, k) => k >= cursor && Math.abs(n - parsed.written) < 1e-9);
            if (at < 0) {
                rejected.push(`${where}: ${raw} for ${month} is not in the row (in order)`);
                return;
            }
            cursor = at + 1;
            const value = cellValue(raw, row.field, docScale);
            if (value === null) {
                rejected.push(`${where}: ${raw} for ${month} is not an amount`);
                return;
            }
            const cells = grids[row.section].get(month) ?? {};
            const existing = cells[row.field];
            if (existing && existing.value !== value) {
                rejected.push(`${where}: ${month} already read as ${existing.value} on page ${existing.page}; ${value} ignored`);
                return;
            }
            cells[row.field] = { value, page: row.page, quote: row.row_quote };
            grids[row.section].set(month, cells);
        });
    }
    return grids;
}

const cellRecord = (cell: Cell | undefined, file: string): ValueRecord =>
    cell ? statedValue(cell.value, "financial_model", file, cell.page, cell.quote) : missing();

function subtotalChecks(grid: Grid): ConsistencyCheck[] {
    const checks: ConsistencyCheck[] = [];
    for (const [month, cells] of grid) {
        const { cogs, opex, total_costs: total } = cells;
        if (cogs && opex && total) {
            const expected = cogs.value + opex.value;
            checks.push({
                check: "total costs = COGS + opex",
                document: "financial_model",
                location: `${month}, page ${total.page}`,
                expected,
                found: total.value,
                passed: gapPct(total.value, expected) <= SUBTOTAL_TOLERANCE_PCT,
            });
        }
    }
    return checks;
}

/** Months must run without gaps; a gap usually means a column was skipped or misread. */
function sequenceCheck(months: string[], section: string): ConsistencyCheck | null {
    if (months.length < 2) return null;
    const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
    const span = index(months[months.length - 1]!) - index(months[0]!) + 1;
    return {
        check: `${section} months are consecutive`,
        document: "financial_model",
        location: `${months[0]} to ${months[months.length - 1]}`,
        expected: span,
        found: months.length,
        passed: span === months.length,
    };
}

export function checkModelRead(read: ModelRead, doc: PdfDocument): ModelExtraction {
    const rejected: string[] = [];
    let units: ModelExtraction["units"] = null;
    let currency: string | null = null;
    if (read.units) {
        const { scale, page, quote } = read.units;
        if (quoteOnPage(doc, page, quote) && scaleInText(scale, quote)) {
            units = { scale, page, quote };
            currency = currencyCode(read.units.currency, quote);
        } else {
            rejected.push(`unit line on page ${page}: not found on the page, or its scale is not in it; values are read as written`);
        }
    }
    const docScale = units?.scale ?? "none";
    const grids = readRows(read, doc, docScale, rejected);
    const stated = collectStated(read.stated, doc, "financial_model", docScale, rejected);
    currency ??= read.stated.map((s) => currencyCode(null, s.raw_value) ?? currencyCode(null, s.quote)).find((c) => c !== null) ?? null;

    const actualMonths = [...grids.actual.keys()].sort();
    const actuals: MonthRow[] = actualMonths.map((month) => {
        const cells = grids.actual.get(month)!;
        return {
            month,
            revenue: cellRecord(cells.revenue, doc.file),
            cogs: cellRecord(cells.cogs, doc.file),
            opex: cellRecord(cells.opex, doc.file),
            net_burn: cellRecord(cells.net_burn, doc.file),
            cash_balance: cellRecord(cells.cash_balance, doc.file),
            customers: cellRecord(cells.customers, doc.file),
            churned_customers: cellRecord(cells.churned_customers, doc.file),
        };
    });
    const projectionMonths = [...grids.projection.keys()].sort();
    const projections: ProjectionRow[] = projectionMonths.map((month) => {
        const cells = grids.projection.get(month)!;
        return {
            month,
            revenue: cellRecord(cells.revenue, doc.file),
            opex: cellRecord(cells.opex, doc.file),
            headcount: cellRecord(cells.headcount, doc.file),
        };
    });

    const checks = [
        ...subtotalChecks(grids.actual),
        ...[sequenceCheck(actualMonths, "Actuals"), sequenceCheck(projectionMonths, "Projection")].filter((c): c is ConsistencyCheck => c !== null),
    ];
    return { file: doc.file, currency, units, actuals, projections, stated, checks, rejected };
}
