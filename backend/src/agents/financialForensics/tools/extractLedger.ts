// src\agents\financialForensics\tools\extractLedger.ts
// Ledger rows are parsed by code from the page text, not by the LLM: the LLM only describes the column layout from
// a sample page. That keeps hundreds of rows to one LLM call and gives Benford the exact printed digits.
import { normalizeText } from "../../founderDna/tools/matching";
import { stripSeparators } from "../../../services/text/numbers";
import type { PdfDocument, PdfPage } from "../../../types/pdf";
import type {
    LedgerExtraction,
    LedgerLayoutRead,
    LedgerMonth,
    LedgerTransaction,
    TransactionLabel,
    TxnCategory,
} from "../../../types/financialForensics";
import { calculatedValue, missing, quoteOnPage } from "./verify";

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Ledger amounts print two decimals; requiring them keeps dates, IDs and reference numbers out. */
const MONEY_TOKEN = /\(?-?\s?[₹$€£]?\s?\d[\d,]*\.\d{2}\)?(?:\s?(?:CR|DR|Cr|Dr|cr|dr)\b)?/g;

interface ParsedDate {
    iso: string;
    end: number;
}

const isoDate = (y: number, m: number, d: number): string | null =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;

const fullYear = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** The row's date, read in the layout's order; only the first 30 characters are searched, where dates sit. */
export function parseLedgerDate(line: string, order: LedgerLayoutRead["date_order"]): ParsedDate | null {
    const head = line.slice(0, 30);
    let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(head);
    if (m) {
        const iso = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
        return iso ? { iso, end: m.index + m[0].length } : null;
    }
    m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(head);
    if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        const [day, month] = order === "month_first" ? [b, a] : [a, b];
        const iso = isoDate(fullYear(m[3]!), month, day);
        return iso ? { iso, end: m.index + m[0].length } : null;
    }
    m = /(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})\b/.exec(head) ?? null;
    if (m) {
        const month = MONTH_NAMES.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
        const iso = month > 0 ? isoDate(fullYear(m[3]!), month, Number(m[1])) : null;
        return iso ? { iso, end: m.index + m[0].length } : null;
    }
    m = /([A-Za-z]{3,9})\s(\d{1,2}),?\s(\d{4})\b/.exec(head);
    if (m) {
        const month = MONTH_NAMES.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1;
        const iso = month > 0 ? isoDate(Number(m[3]), month, Number(m[2])) : null;
        return iso ? { iso, end: m.index + m[0].length } : null;
    }
    return null;
}

interface MoneyToken {
    magnitude: number;
    /** -1 or 1 when the token itself shows a direction (minus, parentheses, DR/CR), else null. */
    sign: number | null;
    index: number;
}

function moneyTokens(text: string): MoneyToken[] {
    return [...text.matchAll(MONEY_TOKEN)].map((m) => {
        const token = m[0];
        const magnitude = Number(stripSeparators(token).replace(/[^\d.]/g, ""));
        const negative = token.includes("(") || /-/.test(token) || /dr\b/i.test(token);
        const positive = /cr\b/i.test(token);
        return { magnitude, sign: negative ? -1 : positive ? 1 : null, index: m.index ?? 0 };
    });
}

/** Rows come from the text layer when there is one; a scanned ledger falls back to the vision transcript. */
const rowPages = (doc: PdfDocument): PdfPage[] => {
    const text = doc.pages.filter((p) => p.source === "pdf-text");
    return (text.length > 0 ? text : doc.pages.filter((p) => p.source === "vision")).sort((a, b) => a.page - b.page);
};

export function parseLedgerRows(doc: PdfDocument, layout: LedgerLayoutRead): LedgerTransaction[] {
    const rows: LedgerTransaction[] = [];
    let previousBalance: number | null = null;
    for (const page of rowPages(doc)) {
        for (const line of page.text.split("\n")) {
            const date = parseLedgerDate(line, layout.date_order);
            if (!date) continue;
            const tokens = moneyTokens(line.slice(date.end));
            if (tokens.length === 0) continue;
            const balanceToken = layout.has_balance_column && tokens.length >= 2 ? tokens[tokens.length - 1]! : null;
            const amounts = balanceToken ? tokens.slice(0, -1) : tokens;
            const balance = balanceToken ? balanceToken.magnitude * (balanceToken.sign ?? 1) : null;

            let amount: number | null = null;
            let magnitude: number;
            if (layout.amount_layout === "debit_credit" && amounts.length >= 2) {
                // Both columns printed (one usually 0.00): credit minus debit.
                magnitude = amounts[0]!.magnitude || amounts[1]!.magnitude;
                amount = amounts[1]!.magnitude - amounts[0]!.magnitude;
            } else {
                const token = amounts[0]!;
                magnitude = token.magnitude;
                if (token.sign !== null) amount = token.sign * token.magnitude;
                else if (layout.amount_layout === "signed") amount = token.magnitude;
                // One unmarked debit-or-credit figure: the running balance shows which way it went.
                else if (balance !== null && previousBalance !== null) amount = Math.sign(balance - previousBalance) * token.magnitude;
            }
            const description = line.slice(date.end, line.length).slice(0, Math.max(0, tokens[0]!.index)).replace(/\s+/g, " ").trim();
            rows.push({ date: date.iso, month: date.iso.slice(0, 7), description, amount, magnitude, balance, page: page.page, category: null });
            if (balance !== null) previousBalance = balance;
        }
    }
    return rows;
}

/** Descriptions with digits removed, so "Invoice 1043 Acme" and "Invoice 1044 Acme" are labelled once. */
export const descriptionKey = (description: string): string => normalizeText(description.replace(/\d+/g, " "));

export function applyLabels(rows: LedgerTransaction[], keys: string[], labels: TransactionLabel[]): LedgerTransaction[] {
    const byKey = new Map<string, TxnCategory>();
    for (const label of labels) {
        const key = keys[label.index];
        if (key !== undefined && !byKey.has(key)) byKey.set(key, label.category);
    }
    return rows.map((r) => ({ ...r, category: byKey.get(descriptionKey(r.description)) ?? null }));
}

export function buildLedgerExtraction(doc: PdfDocument, layout: LedgerLayoutRead, rows: LedgerTransaction[]): LedgerExtraction {
    const rejected: string[] = [];
    if (!quoteOnPage(doc, layout.page, layout.sample_quote)) {
        rejected.push(`layout sample row not found on page ${layout.page}; the layout is used but unconfirmed`);
    }
    const first = rows[0];
    // The balance printed after the first row, minus that row's amount, is the balance before it.
    const opening = first && first.balance !== null && first.amount !== null
        ? calculatedValue(first.balance - first.amount, `first printed balance ${first.balance} minus first transaction ${first.amount} (${first.date})`, [first.page], "ledger_export", doc.file)
        : missing();
    return {
        file: doc.file,
        currency: layout.currency,
        source: layout.source,
        rows_from_text_layer: doc.pages.some((p) => p.source === "pdf-text"),
        transactions: rows,
        opening_balance: opening,
        rejected,
    };
}

/** Monthly totals (PRD §10): revenue inflows, COGS and opex outflows, net burn = COGS + opex - revenue. */
export function ledgerMonthly(ledger: LedgerExtraction): LedgerMonth[] {
    const months = new Map<string, LedgerMonth>();
    let running = ledger.opening_balance.value;
    for (const row of ledger.transactions) {
        const month = months.get(row.month) ?? { month: row.month, revenue: 0, cogs: 0, opex: 0, net_burn: 0, closing_balance: null };
        if (row.amount !== null) {
            if (row.category === "revenue") month.revenue += row.amount;
            if (row.category === "cogs") month.cogs -= row.amount;
            if (row.category === "opex") month.opex -= row.amount;
            if (running !== null) running += row.amount;
        } else {
            // One row with no direction breaks the running total; later months need printed balances.
            running = null;
        }
        month.closing_balance = row.balance ?? running;
        months.set(row.month, month);
    }
    return [...months.values()]
        .map((m) => ({ ...m, net_burn: m.cogs + m.opex - m.revenue }))
        .sort((a, b) => a.month.localeCompare(b.month));
}
