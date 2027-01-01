// Tables and period figures printed inside a pitch deck (a P&L slide, a "Year 1 revenue" callout). The LLM points at
// rows and figures; code checks every quote is on its page, every number is in its row in order, and every period
// is named in the text the LLM cites. A row with one bad cell is dropped whole, because its sum would be wrong.
import { normalizeText } from "../../founderDna/tools/matching";
import { parseAmount } from "../../../services/text/numbers";
import type { PdfDocument } from "../../../types/pdf";
import type { DeckFigure, DeckFigureRead, DeckTableRead, DeckTableRow } from "../../../types/financialForensics";
import { numbersIn } from "./extractModel";
import { quoteOnPage, statedValue, verifyAmount } from "./verify";

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ORDINAL_SUFFIX = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];

/** "year_1".."year_10" or "fy_2025"; anything else is not a period this agent compares. */
export function normalizeTablePeriod(period: string): string | null {
    const key = period.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const year = /^year_?(\d{1,2})$/.exec(key);
    if (year && Number(year[1]) >= 1 && Number(year[1]) <= 10) return `year_${Number(year[1])}`;
    const fy = /^fy_?(\d{4})$/.exec(key);
    return fy ? `fy_${fy[1]}` : null;
}

/** The text names the period: "Year 1", "Y1", "first year", "1st year"; "FY2025", "FY 25" or "2025". */
export function periodNamedIn(period: string, text: string): boolean {
    const t = text.toLowerCase();
    const year = /^year_(\d+)$/.exec(period);
    if (year) {
        const n = Number(year[1]);
        return new RegExp(`\\byear\\s*[-#]?\\s*${n}\\b|\\by\\s*${n}\\b|\\b(${ORDINALS[n - 1]}|${ORDINAL_SUFFIX[n - 1]})\\s+year\\b`).test(t);
    }
    const fy = /^fy_(\d{4})$/.exec(period);
    if (!fy) return false;
    const full = fy[1]!;
    return new RegExp(`\\bfy\\s*'?(${full}|${full.slice(2)})\\b|\\b${full}\\b`).test(t);
}

/** Only the text layer is reliable digit for digit; a quote found only in the vision transcript may hold a misread. */
function onlyInVision(doc: PdfDocument, page: number, quote: string): boolean {
    const needle = normalizeText(quote);
    return !doc.pages.some((p) => p.page === page && p.source === "pdf-text" && normalizeText(p.text).includes(needle));
}

/** Parses each raw value and checks it appears in the row after the previous one; null when any cell fails. */
function cellsInOrder(raws: string[], rowQuote: string): { values: number[]; end: number } | { reason: string } {
    const printed = numbersIn(rowQuote);
    const values: number[] = [];
    let cursor = 0;
    for (const raw of raws) {
        const parsed = parseAmount(raw);
        if (!parsed) return { reason: `"${raw}" is not a number` };
        if (parsed.percent) return { reason: `"${raw}" is a percentage` };
        const at = printed.findIndex((n, k) => k >= cursor && Math.abs(n - parsed.written) < 1e-9);
        if (at < 0) return { reason: `${raw} is not in the row (in order)` };
        cursor = at + 1;
        values.push(parsed.value);
    }
    return { values, end: cursor };
}

function checkTable(table: DeckTableRead, index: number, doc: PdfDocument, rejected: string[]): DeckTableRow[] {
    const where = `table on page ${table.page}`;
    if (!quoteOnPage(doc, table.page, table.title_quote) || !quoteOnPage(doc, table.page, table.header_quote)) {
        rejected.push(`${where}: title or column heading not found on the page`);
        return [];
    }
    let period: string | null = null;
    let columnPeriods: string[] = [];
    if (table.columns === "months") {
        period = table.period ? normalizeTablePeriod(table.period) : null;
        if (!period || !periodNamedIn(period, `${table.title_quote} ${table.header_quote}`)) {
            rejected.push(`${where}: period "${table.period}" is not named in its title or heading`);
            return [];
        }
    } else {
        const keys = table.column_periods.map(normalizeTablePeriod);
        if (keys.length === 0 || keys.some((k) => k === null || !periodNamedIn(k, table.header_quote))) {
            rejected.push(`${where}: column periods ${JSON.stringify(table.column_periods)} are not all named in the heading`);
            return [];
        }
        columnPeriods = keys as string[];
    }

    const rows: DeckTableRow[] = [];
    for (const row of table.rows) {
        const label = `${row.field} in the ${where}`;
        if (!quoteOnPage(doc, table.page, row.row_quote)) {
            rejected.push(`${label}: row text not found on the page`);
            continue;
        }
        if (table.columns === "years" && (row.raw_values.length !== columnPeriods.length || row.raw_total !== null)) {
            rejected.push(`${label}: ${row.raw_values.length} values for ${columnPeriods.length} year columns`);
            continue;
        }
        const raws = row.raw_total === null ? row.raw_values : [...row.raw_values, row.raw_total];
        const cells = cellsInOrder(raws, row.row_quote);
        if ("reason" in cells) {
            rejected.push(`${label}: ${cells.reason}`);
            continue;
        }
        const values = row.raw_total === null ? cells.values : cells.values.slice(0, -1);
        rows.push({
            table: index,
            page: table.page,
            columns: table.columns,
            period,
            column_periods: columnPeriods,
            field: row.field,
            quote: row.row_quote,
            cells: values,
            printed_total: row.raw_total === null ? null : cells.values[cells.values.length - 1]!,
            from_vision: onlyInVision(doc, table.page, row.row_quote),
        });
    }
    return rows;
}

function checkFigure(figure: DeckFigureRead, doc: PdfDocument, rejected: string[]): DeckFigure | null {
    const where = `${figure.field} for ${figure.period} on page ${figure.page}`;
    const check = verifyAmount(doc, figure.page, figure.quote, figure.raw_value);
    if (!check.ok) {
        rejected.push(`${where}: ${check.reason}`);
        return null;
    }
    const isPct = figure.field === "tax_rate_pct";
    if (isPct !== check.parsed.percent) {
        rejected.push(`${where}: ${isPct ? "not a percentage" : "is a percentage"}`);
        return null;
    }
    const period = normalizeTablePeriod(figure.period);
    if (!period || !quoteOnPage(doc, figure.page, figure.period_quote) || !periodNamedIn(period, figure.period_quote)) {
        rejected.push(`${where}: the period is not named in the quoted text`);
        return null;
    }
    return {
        field: figure.field,
        period,
        record: statedValue(check.parsed.value, "pitch_deck", doc.file, figure.page, figure.quote),
        from_vision: onlyInVision(doc, figure.page, figure.quote),
    };
}

export function checkDeckTables(
    tables: DeckTableRead[],
    figures: DeckFigureRead[],
    doc: PdfDocument,
    rejected: string[],
): { tables: DeckTableRow[]; figures: DeckFigure[] } {
    return {
        tables: tables.flatMap((t, i) => checkTable(t, i, doc, rejected)),
        figures: figures.map((f) => checkFigure(f, doc, rejected)).filter((f): f is DeckFigure => f !== null),
    };
}
