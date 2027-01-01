// src\agents\financialForensics\tools\verify.ts
// The extraction guardrail (PRD §12): the LLM points at a value with its page and exact text; code checks the
// text is on that page and parses the number itself. Anything that fails is null, never repaired by guessing.
import { normalizeText } from "../../founderDna/tools/matching";
import { amountInText, parseAmount, scaleInText } from "../../../services/text/numbers";
import type { ParsedAmount } from "../../../types/numbers";
import type { PdfDocument } from "../../../types/pdf";
import {
    METRICS,
    type FinancialDocType,
    type MetricRecords,
    type ValueRecord,
} from "../../../types/financialForensics";

export const missing = (): ValueRecord => ({
    value: null, status: "missing", document: null, file: null, page: null, quote: null, formula: null, source_pages: [], approximate: false,
});

export function statedValue(value: number, document: FinancialDocType, file: string, page: number, quote: string, approximate = false): ValueRecord {
    return { value, status: "stated", document, file, page, quote, formula: null, source_pages: [page], approximate };
}

export function calculatedValue(
    value: number,
    formula: string,
    sourcePages: number[],
    document: FinancialDocType | null = null,
    file: string | null = null,
    approximate = false,
): ValueRecord {
    return {
        value, status: "calculated", document, file, page: null, quote: null, formula,
        source_pages: [...new Set(sourcePages)].sort((a, b) => a - b), approximate,
    };
}

export const emptyMetrics = (): MetricRecords =>
    Object.fromEntries(METRICS.map((m) => [m, missing()])) as MetricRecords;

/** Chart reads are marked "approx." by the transcription prompt; they are kept but never treated as exact. */
export const isApproximate = (quote: string, readFrom: string): boolean => readFrom === "chart" || /\bapprox/i.test(quote);

/** The quote must be on the cited page, in the text layer or the vision transcript (punctuation-insensitive). */
export function quoteOnPage(doc: PdfDocument, page: number, quote: string): boolean {
    const needle = normalizeText(quote);
    if (needle.length === 0) return false;
    return doc.pages.some((p) => p.page === page && normalizeText(p.text).includes(needle));
}

export type VerifiedAmount = { ok: true; parsed: ParsedAmount } | { ok: false; reason: string };

/** Quote on its page, a number code can parse, and that number (with its scale word) inside the quote. */
export function verifyAmount(doc: PdfDocument, page: number, quote: string, raw: string): VerifiedAmount {
    if (!quoteOnPage(doc, page, quote)) return { ok: false, reason: `quote not found on page ${page}` };
    const parsed = parseAmount(raw);
    if (!parsed) return { ok: false, reason: `"${raw}" is not a number` };
    if (!amountInText(parsed.written, quote)) return { ok: false, reason: `${parsed.written} is not in the quote` };
    if (!scaleInText(parsed.scale, quote)) return { ok: false, reason: `the scale "${parsed.scale}" is not in the quote` };
    return { ok: true, parsed };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "2025-3", "2025-03" -> "2025-03"; anything else is not a month. */
export function normalizePeriod(period: string): string | null {
    const match = /^\s*(\d{4})-(\d{1,2})\s*$/.exec(period);
    if (!match) return null;
    const month = Number(match[2]);
    return month >= 1 && month <= 12 ? `${match[1]}-${String(month).padStart(2, "0")}` : null;
}

/**
 * The column heading must show the month the LLM assigned a value to: its name ("Mar", "March", "Sept") or a
 * numeric form ("2025-03", "03/2025", "3/25"). When the heading shows years, the month's year must be among them.
 */
export function periodInHeader(period: string, header: string): boolean {
    const [year, month] = period.split("-").map(Number) as [number, number];
    const text = header.toLowerCase();
    const yy = String(year).slice(2);
    const numeric = new RegExp(`(^|\\D)(${year}[-/.]0?${month}|0?${month}[-/.](${year}|${yy}))(\\D|$)`).test(text);
    if (numeric) return true;
    const name = MONTHS[month - 1]!;
    if (!new RegExp(`\\b${name}`).test(text)) return false;
    const years = text.match(/(?:^|[^\d])('?\d{2}|\d{4})(?=[^\d]|$)/g)?.map((t) => t.replace(/[^\d]/g, "")) ?? [];
    const yearTokens = years.filter((t) => t.length === 4 ? /^(19|20)\d{2}$/.test(t) : true);
    return yearTokens.length === 0 || yearTokens.some((t) => t === String(year) || t === yy);
}

const pageLabel = (source: string): string => (source === "pdf-text" ? "text layer" : "vision transcript");

/** The document as labelled pages for an LLM read; the labels are what reads cite as "page". */
export function renderDocument(doc: PdfDocument, maxChars: number): string {
    const parts = [...doc.pages]
        .sort((a, b) => a.page - b.page || a.source.localeCompare(b.source))
        .map((p) => `=== page ${p.page} (${pageLabel(p.source)}) ===\n${p.text}`);
    const out = parts.join("\n\n");
    return out.length > maxChars ? `${out.slice(0, maxChars)}\n[truncated]` : out;
}

/** Relative gap in percent, measured against the reference value. */
export const gapPct = (found: number, reference: number): number =>
    reference === 0 ? (found === 0 ? 0 : 100) : (Math.abs(found - reference) / Math.abs(reference)) * 100;

export const round = (value: number, digits = 2): number => Number(value.toFixed(digits));
