// src\agents\financialForensics\tools\valuation.ts
// Valuation sanity (PRD §5, §13). Priced rounds compare on post-money; SAFEs and notes use the cap on the basis
// the document states. The raise amount is money raised and is never used as a valuation.
import type { CapTableExtraction, RoundType, ValuationBasis, ValuationSanity, Verdict } from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { round } from "./verify";

export interface AskValuation {
    roundType: RoundType;
    value: number;
    basis: ValuationBasis;
    /** How the ask was obtained, e.g. "pre-money 8,000,000 + raise 2,000,000". */
    derivation: string;
}

const fmt = (n: number): string => round(n, 0).toLocaleString("en-US");

/** A missing round type is inferred only from which fields the cap table states, and the result says so. */
function roundTypeOf(cap: CapTableExtraction): { type: RoundType; inferred: boolean } | null {
    if (cap.round_type) return { type: cap.round_type, inferred: false };
    const v = cap.values;
    const hasCap = v.valuation_cap.value !== null;
    const hasPriced = v.post_money_valuation.value !== null || v.pre_money_valuation.value !== null;
    if (hasCap && !hasPriced) return { type: "safe_or_note", inferred: true };
    if (hasPriced && !hasCap) return { type: "priced", inferred: true };
    return null;
}

export function askValuation(cap: CapTableExtraction): { ask: AskValuation | null; note: string | null } {
    const kind = roundTypeOf(cap);
    if (!kind) return { ask: null, note: "Valuation sanity not checked: the cap table does not show whether the round is priced or a SAFE/note." };
    const v = cap.values;
    const inferredNote = kind.inferred ? ` (round type inferred from the fields stated: ${kind.type})` : "";

    if (kind.type === "priced") {
        const post = v.post_money_valuation.value ?? (cap.valuation_basis === "post_money" ? v.ask_valuation.value : null);
        if (post !== null) {
            return { ask: { roundType: "priced", value: post, basis: "post_money", derivation: `post-money ${fmt(post)} as stated${inferredNote}` }, note: null };
        }
        const pre = v.pre_money_valuation.value ?? (cap.valuation_basis === "pre_money" ? v.ask_valuation.value : null);
        const raise = v.raise_amount.value;
        if (pre !== null && raise !== null) {
            return { ask: { roundType: "priced", value: pre + raise, basis: "post_money", derivation: `pre-money ${fmt(pre)} + raise ${fmt(raise)}${inferredNote}` }, note: null };
        }
        return { ask: null, note: pre !== null
            ? "Valuation sanity not checked: only a pre-money valuation is stated and the raise amount is missing, so post-money cannot be derived."
            : "Valuation sanity not checked: no post-money or pre-money valuation is stated (or its basis is not)." };
    }

    const capValue = v.valuation_cap.value ?? (cap.valuation_basis === "cap" ? v.ask_valuation.value : null);
    if (capValue === null) return { ask: null, note: "Valuation sanity not checked: the SAFE/note has no valuation cap stated." };
    const basis = cap.valuation_basis ?? "cap";
    const discount = v.discount_pct.value;
    return {
        ask: {
            roundType: "safe_or_note",
            value: capValue,
            basis,
            derivation: `valuation cap ${fmt(capValue)} (${basis.replace("_", "-")})${discount !== null ? `, ${discount}% discount` : ""}${inferredNote}`,
        },
        note: null,
    };
}

export function checkValuation(
    ask: AskValuation,
    baseImplied: number | null,
    arr: number | null,
    range: { low: number; high: number } | null,
    config: ForensicsConfig["valuation"],
): { sanity: ValuationSanity | null; note: string | null } {
    const multiple = arr !== null && arr > 0 ? ask.value / arr : null;
    const ratio = baseImplied !== null && baseImplied > 0 ? ask.value / baseImplied : null;

    const byRatio = (r: number): Verdict => (r <= config.reasonable_max_ratio ? "reasonable" : r <= config.stretched_max_ratio ? "stretched" : "disconnected");
    let verdict: Verdict | null = null;
    if (ratio !== null) {
        verdict = byRatio(ratio);
        // Inside the DCF band but priced above every comparable round is still a stretch.
        if (verdict === "reasonable" && multiple !== null && range && multiple > range.high) verdict = "stretched";
    } else if (baseImplied !== null && baseImplied <= 0) {
        verdict = "disconnected";
    } else if (multiple !== null && range) {
        verdict = multiple <= range.high ? "reasonable" : multiple <= range.high * config.range_stretch_factor ? "stretched" : "disconnected";
    }
    if (!verdict) {
        return { sanity: null, note: "Valuation sanity not checked: there is no DCF base case and no comparable stage multiple (benchmark table or ARR missing)." };
    }

    const askVsBase = ratio !== null
        ? `${round(ratio, 1)}x implied (${ask.derivation})`
        : baseImplied !== null
            ? `base case implies no positive value (${ask.derivation})`
            : `base case not available (${ask.derivation})`;
    return {
        sanity: {
            round_type: ask.roundType,
            ask_valuation: round(ask.value, 0),
            ask_basis: ask.basis,
            ask_vs_implied_base_case: askVsBase,
            implied_arr_multiple: multiple === null ? null : round(multiple, 1),
            comparable_stage_multiple_range: range ? [range.low, range.high] : null,
            verdict,
        },
        note: null,
    };
}
