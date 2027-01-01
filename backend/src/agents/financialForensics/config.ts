// src\agents\financialForensics\config.ts
// Every threshold the agent uses, in one place. The PRD's numbers (tier ceilings, confidence penalties) are its
// stated starting values, to be tuned on real cases; the others are the plan's starting values
// (docs/financialForensics.md, open question 2).
import path from "path";
import { DEFAULT_GEMINI_MODEL } from "../../services/gemini";
import type { AnomalyType, Tier } from "../../types/financialForensics";

export interface TierRule {
    ceiling: number;
    checks: AnomalyType[];
}

export interface ForensicsConfig {
    model: string;
    /** Vision model for scanned pages and chart images; defaults to the text model. */
    vision_model: string;
    pdf: { max_vision_pages: number; max_render_chars: number };
    tiers: Record<Tier, TierRule>;
    cross_document: {
        /** Gaps below this are rounding, not a finding. */
        ignore_below_pct: number;
        low_max_pct: number;
        medium_max_pct: number;
    };
    /**
     * Figures in one document that should agree (a total and its rows, a P&L identity, a figure repeated on two
     * slides). Arithmetic inside one document should be exact, so the tolerance is tighter than cross_document's.
     */
    internal: {
        /** Gaps up to this are rounding. */
        rounding_pct: number;
        low_max_pct: number;
        medium_max_pct: number;
    };
    round_numbers: {
        /** A value is round when it has at most this many significant digits... */
        max_significant_digits: number;
        /** ...and is at least this large (small counts are naturally round). */
        min_value: number;
        /** Share of a line's cells that makes the line a pattern. */
        line_pattern_share: number;
        min_cells_per_line: number;
    };
    growth: {
        /** Stated vs computed month-on-month growth, in percentage points. */
        ignore_below_pp: number;
        low_max_pp: number;
        medium_max_pp: number;
        /** Projected vs trailing growth ratio for a medium and a high finding. */
        projection_medium_ratio: number;
        projection_high_ratio: number;
        trailing_months: number;
    };
    margins: {
        /** Month-on-month gross-margin swing, in percentage points, that is flagged. */
        swing_pp: number;
        /** Projected operating-margin step between consecutive months, in percentage points. */
        projection_step_pp: number;
        /** Points outside the stage band at which a low finding becomes medium. */
        band_medium_pp: number;
    };
    benford: {
        min_rows: number;
        /** Nigrini's first-digit MAD bands: close, acceptable, marginal; above marginal is nonconforming. */
        close: number;
        acceptable: number;
        marginal: number;
        /** MAD above which a nonconforming result is high severity rather than medium. */
        high: number;
    };
    dcf: {
        years: number;
        /** Each year's growth is the previous year's times this, so hypergrowth fades. */
        growth_decay: number;
        /** Floor for the starting operating margin, so a tiny-revenue company does not dominate the path. */
        min_start_margin_pct: number;
    };
    burn: { fundraising_buffer_months: number; horizon_months: number };
    valuation: { reasonable_max_ratio: number; stretched_max_ratio: number; range_stretch_factor: number };
    confidence: {
        high_cross_document_penalty: number;
        medium_cross_document_penalty: number;
        other_high_penalty: number;
        high_cross_document_cap: number;
    };
    benchmarks: { file: string; max_age_days: number };
    fx_file: string;
}

const ALL_CHECKS: AnomalyType[] = [
    "round_number_pattern", "growth_reconciliation", "margin_inconsistency", "cross_document_mismatch", "benford_deviation",
    "internal_inconsistency",
];

export const DEFAULT_CONFIG: ForensicsConfig = {
    model: DEFAULT_GEMINI_MODEL,
    vision_model: DEFAULT_GEMINI_MODEL,
    pdf: { max_vision_pages: 40, max_render_chars: 120_000 },
    tiers: {
        ledger: { ceiling: 0.9, checks: ALL_CHECKS },
        // internal_inconsistency runs in every tier: it is arithmetic on what one document prints, not a comparison
        // whose reliability depends on the documents available.
        model_and_deck: { ceiling: 0.7, checks: ["round_number_pattern", "growth_reconciliation", "margin_inconsistency", "cross_document_mismatch", "internal_inconsistency"] },
        model_only: { ceiling: 0.55, checks: ["round_number_pattern", "growth_reconciliation", "margin_inconsistency", "internal_inconsistency"] },
        // Extension: a ledger without a model gives calculated actuals; round numbers are not checked because
        // transaction amounts (invoices, salaries) are legitimately round.
        ledger_only: { ceiling: 0.55, checks: ["growth_reconciliation", "margin_inconsistency", "cross_document_mismatch", "benford_deviation", "internal_inconsistency"] },
        deck_only: { ceiling: 0.3, checks: ["internal_inconsistency"] },
    },
    cross_document: { ignore_below_pct: 3, low_max_pct: 10, medium_max_pct: 25 },
    internal: { rounding_pct: 0.5, low_max_pct: 5, medium_max_pct: 15 },
    round_numbers: { max_significant_digits: 2, min_value: 1_000, line_pattern_share: 0.5, min_cells_per_line: 4 },
    growth: { ignore_below_pp: 2, low_max_pp: 5, medium_max_pp: 10, projection_medium_ratio: 2, projection_high_ratio: 3, trailing_months: 6 },
    margins: { swing_pp: 20, projection_step_pp: 30, band_medium_pp: 15 },
    benford: { min_rows: 300, close: 0.006, acceptable: 0.012, marginal: 0.015, high: 0.03 },
    dcf: { years: 5, growth_decay: 0.7, min_start_margin_pct: -300 },
    burn: { fundraising_buffer_months: 6, horizon_months: 60 },
    valuation: { reasonable_max_ratio: 1.5, stretched_max_ratio: 3, range_stretch_factor: 2 },
    confidence: { high_cross_document_penalty: 0.15, medium_cross_document_penalty: 0.07, other_high_penalty: 0.05, high_cross_document_cap: 0.35 },
    benchmarks: { file: path.join(process.cwd(), "data", "forensics_benchmarks.json"), max_age_days: 365 },
    fx_file: path.join(process.cwd(), "data", "fx_rates.json"),
};

export type ForensicsConfigOverrides = {
    [K in keyof ForensicsConfig]?: ForensicsConfig[K] extends object ? Partial<ForensicsConfig[K]> : ForensicsConfig[K];
};

function assertValid(config: ForensicsConfig): void {
    const { ignore_below_pct, low_max_pct, medium_max_pct } = config.cross_document;
    if (!(ignore_below_pct <= low_max_pct && low_max_pct <= medium_max_pct)) {
        throw new Error("Financial Forensics config: need cross_document.ignore_below_pct <= low_max_pct <= medium_max_pct");
    }
    if (!(config.valuation.reasonable_max_ratio <= config.valuation.stretched_max_ratio)) {
        throw new Error("Financial Forensics config: need valuation.reasonable_max_ratio <= stretched_max_ratio");
    }
    const i = config.internal;
    if (!(i.rounding_pct <= i.low_max_pct && i.low_max_pct <= i.medium_max_pct)) {
        throw new Error("Financial Forensics config: need internal.rounding_pct <= low_max_pct <= medium_max_pct");
    }
    const b = config.benford;
    if (!(b.close <= b.acceptable && b.acceptable <= b.marginal && b.marginal <= b.high)) {
        throw new Error("Financial Forensics config: benford bands must increase");
    }
}

/** Defaults, then environment, then explicit overrides. Sections are merged one level deep. */
export function resolveConfig(overrides: ForensicsConfigOverrides = {}): ForensicsConfig {
    const fromEnv: ForensicsConfigOverrides = {};
    if (process.env.FORENSICS_TEXT_MODEL) {
        fromEnv.model = process.env.FORENSICS_TEXT_MODEL;
        fromEnv.vision_model = process.env.FORENSICS_TEXT_MODEL;
    }
    if (process.env.FORENSICS_BENCHMARK_FILE) fromEnv.benchmarks = { file: process.env.FORENSICS_BENCHMARK_FILE };
    if (process.env.MARKET_FX_FILE) fromEnv.fx_file = process.env.MARKET_FX_FILE;

    const config = { ...DEFAULT_CONFIG } as Record<string, unknown>;
    for (const layer of [fromEnv, overrides] as Record<string, unknown>[]) {
        for (const [key, value] of Object.entries(layer)) {
            if (value === undefined) continue;
            const base = config[key];
            config[key] = typeof base === "object" && base !== null && typeof value === "object" && value !== null && !Array.isArray(value)
                ? { ...base, ...value }
                : value;
        }
    }
    const resolved = config as unknown as ForensicsConfig;
    assertValid(resolved);
    return resolved;
}
