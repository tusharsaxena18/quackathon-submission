// src\services\text\numbers.ts
// Number reading shared by every agent that takes amounts from documents or web text. The LLM only points at a
// number; code parses it and checks that the number and its scale really are in the quoted text.
import type { ParsedAmount, Scale } from "../../types/numbers";

const MULTIPLIER: Record<Scale, number> = { none: 1, thousand: 1e3, lakh: 1e5, million: 1e6, crore: 1e7, billion: 1e9, trillion: 1e12 };

// The scale word must be in the quote too, so "$50 billion" cannot be read as $50 million.
const SCALE_PATTERN: Record<Scale, RegExp | null> = {
    none: null,
    thousand: /thousand|\d\s*k\b/i,
    lakh: /lakh|\blacs?\b/i,
    crore: /crore|\d\s*cr\b/i,
    million: /million|\d\s*(mn|mm|m)\b/i,
    billion: /billion|\d\s*(bn|b)\b/i,
    trillion: /trillion|\d\s*(tn|t)\b/i,
};

// Read right after the digits; longer words first so "mn" is not taken for "m" and "crore" for "cr".
const SUFFIX_SCALES: [RegExp, Scale][] = [
    [/^\s*(thousands?|k)\b/i, "thousand"],
    [/^\s*(lakhs?|lacs?)\b/i, "lakh"],
    [/^\s*(millions?|mn|mm|m)\b/i, "million"],
    [/^\s*(crores?|cr)\b/i, "crore"],
    [/^\s*(billions?|bn|b)\b/i, "billion"],
    [/^\s*(trillions?|tn|t)\b/i, "trillion"],
];

const CURRENCY_SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "₹": "INR", "¥": "JPY" };
// "Rs" only as a prefix to a number, so words that merely contain "rs" never count.
const RUPEE_PREFIX = /\bRs\.?\s?\d/;
const ISO_CODE = /\b(USD|EUR|GBP|INR|JPY|SGD|AUD|CAD)\b/;

export const scaled = (amount: number, scale: Scale): number => amount * MULTIPLIER[scale];

/** Drops thousands separators in both Western ("857,700") and Indian ("8,57,700") grouping. */
export const stripSeparators = (text: string): string => text.replace(/(\d),(?=\d{2,3}(?:\D|$))/g, "$1");

/**
 * The amount as the text writes it: "45,000", "1.2", "12.50" all count. Separators are ignored in both Western
 * ("857,700") and Indian ("8,57,700") digit grouping.
 */
export function amountInText(amount: number, text: string): boolean {
    const plain = stripSeparators(text);
    const forms = new Set([String(amount), amount.toFixed(1), amount.toFixed(2)]);
    return [...forms].some((form) => new RegExp(`(^|[^\\d.])${form.replace(".", "\\.")}([^\\d.]|\\.(?!\\d)|$)`).test(plain));
}

export const scaleInText = (scale: Scale, text: string): boolean => SCALE_PATTERN[scale]?.test(text) ?? true;

export function currencyCode(value: string | null, quote: string): string | null {
    const code = value?.trim().toUpperCase() ?? "";
    if (/^[A-Z]{3}$/.test(code)) return code;
    const symbol = Object.keys(CURRENCY_SYMBOLS).find((s) => quote.includes(s));
    if (symbol) return CURRENCY_SYMBOLS[symbol]!;
    return RUPEE_PREFIX.test(quote) ? "INR" : null;
}

/**
 * Parses one written amount: "$1.2M", "₹2.5 crore", "(45,000)", "-3.4%", "18 months". Parentheses and a leading
 * minus mean negative. Returns null for text with no number, or for placeholders such as "-" and "n/a", which
 * are missing values, not zero.
 */
export function parseAmount(raw: string): ParsedAmount | null {
    const text = stripSeparators(raw.replace(/\u2212/g, "-")).trim();
    const match = /(\d+(?:\.\d+)?|\.\d+)/.exec(text);
    if (!match) return null;
    const written = Number(match[1]);
    if (!Number.isFinite(written)) return null;

    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const negative = /\(\s*[^\d]*$/.test(before) && after.includes(")") || /-\s*[^\d\s]{0,3}\s*$/.test(before);
    const scale = SUFFIX_SCALES.find(([pattern]) => pattern.test(after))?.[1] ?? "none";
    const value = scaled(written, scale) * (negative ? -1 : 1);
    return { written, scale, value, percent: /^\s*%/.test(after), currency: currencyCode(null, raw) ?? ISO_CODE.exec(raw)?.[1] ?? null };
}
