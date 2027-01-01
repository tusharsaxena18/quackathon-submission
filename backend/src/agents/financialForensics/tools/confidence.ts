// src\agents\financialForensics\tools\confidence.ts
// PRD §11: tier ceiling x share of required values available, minus penalties for mismatches, capped when the
// documents contradict each other badly. A model that is clean on its own but disagrees with the deck scores low.
import type { Anomaly, ExtractedData, Tier } from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { round } from "./verify";

export interface Completeness {
    share: number;
    missing: string[];
}

/** The values each present document is expected to give, plus a usable valuation (from the cap table). */
export function completeness(data: ExtractedData): Completeness {
    const required: [string, boolean][] = [];
    const model = data.financial_model;
    if (model) {
        const latest = model.actuals[model.actuals.length - 1];
        required.push(
            ["at least 3 months of actuals", model.actuals.length >= 3],
            ["latest month revenue", latest?.revenue.value != null],
            ["latest month COGS", latest?.cogs.value != null],
            ["latest month opex", latest?.opex.value != null],
            ["cash balance", data.company_metrics.cash_balance.value !== null],
            ["customer counts", model.actuals.some((r) => r.customers.value !== null)],
            ["projected revenue", model.projections.some((r) => r.revenue.value !== null)],
        );
    }
    const deck = data.pitch_deck;
    if (deck) {
        required.push(
            ["deck ARR", deck.metrics.arr.value !== null],
            ["deck monthly burn", deck.metrics.burn_monthly.value !== null],
            ["deck runway", deck.metrics.runway_months.value !== null],
        );
    }
    const ledger = data.ledger_export;
    if (ledger) {
        required.push(
            ["classified ledger months", ledger.monthly.some((m) => m.revenue !== 0 || m.opex !== 0)],
            ["ledger opening balance", ledger.opening_balance.value !== null],
        );
    }
    const cap = data.cap_table?.values;
    required.push(["round valuation (cap table)", cap !== undefined && [cap.post_money_valuation, cap.pre_money_valuation, cap.valuation_cap, cap.ask_valuation].some((v) => v.value !== null)]);

    const present = required.filter(([, ok]) => ok).length;
    return { share: required.length === 0 ? 0 : present / required.length, missing: required.filter(([, ok]) => !ok).map(([name]) => name) };
}

export function scoreConfidence(tier: Tier, share: number, anomalies: Anomaly[], config: ForensicsConfig): number {
    const c = config.confidence;
    const cross = anomalies.filter((a) => a.type === "cross_document_mismatch");
    const highCross = cross.filter((a) => a.severity === "high").length;
    const mediumCross = cross.filter((a) => a.severity === "medium").length;
    const otherHigh = anomalies.filter((a) => a.type !== "cross_document_mismatch" && a.severity === "high").length;

    let score = config.tiers[tier].ceiling * share;
    score -= highCross * c.high_cross_document_penalty + mediumCross * c.medium_cross_document_penalty + otherHigh * c.other_high_penalty;
    if (highCross > 0) score = Math.min(score, c.high_cross_document_cap);
    return round(Math.max(0, score), 2);
}
