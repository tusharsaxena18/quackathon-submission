// src\agents\financialForensics\tools\extractDocuments.ts
// Deck and cap-table extraction: every amount, choice and date the LLM reports is checked against its page.
import { currencyCode } from "../../../services/text/numbers";
import { normalizeText } from "../../founderDna/tools/matching";
import type { PdfDocument } from "../../../types/pdf";
import {
    CAP_AMOUNT_FIELDS,
    type CapAmountField,
    type CapTableExtraction,
    type CapTableRead,
    type DeckExtraction,
    type DeckRead,
    type DeckTablesRead,
    type RoundType,
    type ValuationBasis,
    type ValueRecord,
} from "../../../types/financialForensics";
import { collectStated } from "./extractModel";
import { checkDeckTables } from "./extractTables";
import { missing, quoteOnPage, statedValue, verifyAmount } from "./verify";

export function checkDeckRead(read: DeckRead, doc: PdfDocument, tablesRead: DeckTablesRead = { tables: [], figures: [] }): DeckExtraction {
    const rejected: string[] = [];
    // Deck values carry their own scale ("$1.2M ARR"); a bare number is taken as written.
    const metrics = collectStated(read.reads, doc, "pitch_deck", "none", rejected);
    const { tables, figures } = checkDeckTables(tablesRead.tables, tablesRead.figures, doc, rejected);
    const quoted = [
        ...read.reads.flatMap((r) => [r.raw_value, r.quote]),
        ...figures.map((f) => f.record.quote ?? ""),
        ...tables.map((t) => t.quote),
    ];
    const currency = quoted.map((text) => currencyCode(null, text)).find((c) => c !== null) ?? null;
    return { file: doc.file, currency, metrics, tables, figures, rejected };
}

// The quote must contain the words that justify the choice, so the round type is never the model's guess.
const ROUND_WORDS: Record<RoundType, RegExp> = {
    priced: /\b(series|priced|equity|preferred|pre[- ]?money|post[- ]?money)\b/i,
    safe_or_note: /\b(safe|note|convertible)\b/i,
};
const BASIS_WORDS: Record<ValuationBasis, RegExp> = {
    pre_money: /\bpre[- ]?money\b/i,
    post_money: /\bpost[- ]?money\b/i,
    cap: /\bcap\b/i,
};

export function checkCapTableRead(read: CapTableRead, doc: PdfDocument): CapTableExtraction {
    const rejected: string[] = [];
    const values = Object.fromEntries(CAP_AMOUNT_FIELDS.map((f) => [f, missing()])) as Record<CapAmountField, ValueRecord>;
    for (const amount of read.amounts) {
        const check = verifyAmount(doc, amount.page, amount.quote, amount.raw_value);
        if (!check.ok) {
            rejected.push(`${amount.field} on page ${amount.page}: ${check.reason}`);
            continue;
        }
        const isPct = amount.field === "discount_pct";
        if (isPct !== check.parsed.percent) {
            rejected.push(`${amount.field} on page ${amount.page}: ${isPct ? "not a percentage" : "is a percentage"}`);
            continue;
        }
        if (values[amount.field].status === "missing") {
            values[amount.field] = statedValue(check.parsed.value, "cap_table", doc.file, amount.page, amount.quote);
        }
    }

    const choice = <T extends string>(
        label: string,
        picked: { value: T; page: number; quote: string } | null,
        words: Record<T, RegExp>,
    ): T | null => {
        if (!picked) return null;
        if (quoteOnPage(doc, picked.page, picked.quote) && words[picked.value].test(picked.quote)) return picked.value;
        rejected.push(`${label} "${picked.value}" on page ${picked.page}: not supported by the quoted text`);
        return null;
    };

    let roundDate: string | null = null;
    if (read.round_date) {
        const { value, page, quote } = read.round_date;
        if (quoteOnPage(doc, page, quote) && normalizeText(quote).includes(normalizeText(value))) roundDate = value;
        else rejected.push(`round date on page ${page}: not in the quoted text`);
    }

    const currency = read.amounts.map((a) => currencyCode(null, a.raw_value) ?? currencyCode(null, a.quote)).find((c) => c !== null) ?? null;
    return {
        file: doc.file,
        currency,
        round_type: choice("round type", read.round_type, ROUND_WORDS),
        valuation_basis: choice("valuation basis", read.valuation_basis, BASIS_WORDS),
        round_date: roundDate,
        values,
        rejected,
    };
}
