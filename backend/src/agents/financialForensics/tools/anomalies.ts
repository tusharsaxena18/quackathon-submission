// src\agents\financialForensics\tools\anomalies.ts
// The anomaly checks (PRD §5). Each is a pure function over extracted data, runs only in tiers that allow it,
// and says in method_confidence which documents it rested on. Severity separates one instance from a pattern.
import type {
    Anomaly,
    LedgerMonth,
    LedgerTransaction,
    Metric,
    MetricRecords,
    MonthRow,
    ProjectionRow,
    Severity,
    Tier,
    ValueRecord,
} from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { benfordTest } from "./benford";
import { recentGrossMarginPct } from "./calibration";
import { gapPct, round } from "./verify";

const TIER_LABEL: Record<Tier, string> = {
    ledger: "ledger tier (model, deck and transaction-level ledger)",
    model_and_deck: "model + deck tier (no ledger to confirm the model)",
    model_only: "model-only tier (no second document to compare against)",
    ledger_only: "ledger-only tier (actuals calculated from transactions)",
    deck_only: "deck-only tier",
};

export const methodConfidence = (tier: Tier, note: string): string => `${TIER_LABEL[tier]}: ${note}`;

const fmt = (n: number): string => round(n).toLocaleString("en-US");

const significantDigits = (value: number): number => {
    const digits = String(Math.round(Math.abs(value))).replace(/0+$/, "");
    return digits.length;
};

// ==================== Round numbers ====================

const P_AND_L_LINES = ["revenue", "cogs", "opex"] as const;

/**
 * Round = at most max_significant_digits significant digits ("45,000", "1,200,000") and large enough that being
 * round is surprising. Only stated model cells count: calculated values are round or not by arithmetic.
 */
export function roundNumberCheck(actuals: MonthRow[], tier: Tier, config: ForensicsConfig["round_numbers"]): Anomaly[] {
    const isRound = (r: ValueRecord) => r.status === "stated" && r.value !== null && r.value !== 0
        && Math.abs(r.value) >= config.min_value && significantDigits(r.value) <= config.max_significant_digits;
    const lines = P_AND_L_LINES.map((line) => {
        const cells = actuals.map((row) => ({ month: row.month, record: row[line] })).filter((c) => c.record.status === "stated");
        const roundCells = cells.filter((c) => isRound(c.record));
        const pattern = cells.length >= config.min_cells_per_line && roundCells.length / cells.length >= config.line_pattern_share;
        return { line, cells, round: roundCells, pattern };
    });
    const patterned = lines.filter((l) => l.pattern);
    const roundCells = lines.flatMap((l) => l.round.map((c) => `${l.line} ${c.month}`));
    if (roundCells.length === 0) return [];

    const severity: Severity = patterned.length >= 2 ? "high" : patterned.length === 1 ? "medium" : "low";
    const detail = lines.filter((l) => l.round.length > 0).map((l) => `${l.line} ${l.round.length}/${l.cells.length}`).join(", ");
    const explanation = severity === "low"
        ? `${roundCells.length} round figure(s) (${roundCells.slice(0, 4).join(", ")}) with no pattern across a line; a single round number is not evidence of fabrication.`
        : `Round figures form a pattern in ${patterned.map((l) => l.line).join(" and ")} (round cells per line: ${detail}). Real monthly actuals rarely land on round numbers repeatedly; this suggests estimates or plugs rather than booked figures.`;
    return [{
        type: "round_number_pattern",
        location: `financial model actuals: ${detail}`,
        severity,
        method_confidence: methodConfidence(tier, "stated monthly P&L cells only"),
        explanation,
    }];
}

// ==================== Growth reconciliation ====================

const ppSeverity = (gapPp: number, config: ForensicsConfig["growth"]): Severity | null =>
    gapPp < config.ignore_below_pp ? null : gapPp <= config.low_max_pp ? "low" : gapPp <= config.medium_max_pp ? "medium" : "high";

/** Compound monthly growth between the first and last of a series of revenues. */
const compoundRate = (values: number[]): number | null => {
    if (values.length < 3 || values[0]! <= 0 || values[values.length - 1]! <= 0) return null;
    return (Math.pow(values[values.length - 1]! / values[0]!, 1 / (values.length - 1)) - 1) * 100;
};

export function growthCheck(
    stated: { label: string; record: ValueRecord }[],
    computed: ValueRecord,
    actuals: MonthRow[],
    projections: ProjectionRow[],
    tier: Tier,
    config: ForensicsConfig["growth"],
): Anomaly[] {
    const out: Anomaly[] = [];
    if (computed.value !== null) {
        for (const s of stated) {
            if (s.record.value === null) continue;
            const gap = Math.abs(s.record.value - computed.value);
            const severity = ppSeverity(gap, config);
            if (!severity) continue;
            out.push({
                type: "growth_reconciliation",
                location: `${s.label}${s.record.page ? `, page ${s.record.page}` : ""} vs monthly actuals`,
                severity,
                method_confidence: methodConfidence(tier, `stated rate vs compound rate from ${computed.source_pages.length ? "the actuals' pages " + computed.source_pages.join(", ") : "the actuals"}`),
                explanation: `${s.label} states ${round(s.record.value, 1)}% monthly growth; the actuals give ${round(computed.value, 1)}% (${computed.formula}). The gap is ${round(gap, 1)} percentage points.`,
            });
        }
    }

    const trailing = compoundRate(actuals.map((r) => r.revenue.value).filter((v): v is number => v !== null).slice(-(config.trailing_months + 1)));
    const projected = compoundRate(projections.map((r) => r.revenue.value).filter((v): v is number => v !== null).slice(0, 13));
    if (trailing !== null && projected !== null && projected > 0) {
        const ratio = trailing > 0 ? projected / trailing : Infinity;
        const severity: Severity | null = ratio >= config.projection_high_ratio ? "high" : ratio >= config.projection_medium_ratio ? "medium" : null;
        if (severity) {
            out.push({
                type: "growth_reconciliation",
                location: "financial model projections vs trailing actuals",
                severity,
                method_confidence: methodConfidence(tier, "projection rows vs actual rows in the same model"),
                explanation: `Projected revenue grows ${round(projected, 1)}% a month over the first projected year, against ${round(trailing, 1)}% a month over the last ${config.trailing_months} actual months${Number.isFinite(ratio) ? ` (${round(ratio, 1)}x)` : ""}.`,
            });
        }
    }
    return out;
}

// ==================== Margin inconsistency ====================

export function marginCheck(
    actuals: MonthRow[],
    projections: ProjectionRow[],
    band: { low: number; high: number } | null,
    tier: Tier,
    config: ForensicsConfig["margins"],
): Anomaly[] {
    const out: Anomaly[] = [];
    const method = methodConfidence(tier, "monthly revenue and COGS rows");
    const margins = actuals
        .filter((r) => r.revenue.value !== null && r.revenue.value > 0 && r.cogs.value !== null)
        .map((r) => ({ month: r.month, pct: ((r.revenue.value! - r.cogs.value!) / r.revenue.value!) * 100 }));

    const negative = margins.filter((m) => m.pct < 0);
    if (negative.length > 0) {
        out.push({
            type: "margin_inconsistency",
            location: `months ${negative.map((m) => m.month).join(", ")}`,
            severity: negative.length >= 3 ? "high" : "medium",
            method_confidence: method,
            explanation: `COGS exceeds revenue in ${negative.length} month(s): selling at a loss, or costs and revenue assigned to the wrong months.`,
        });
    }

    const swings = margins.slice(1)
        .map((m, i) => ({ month: m.month, swing: m.pct - margins[i]!.pct }))
        .filter((s) => Math.abs(s.swing) > config.swing_pp);
    if (swings.length > 0) {
        out.push({
            type: "margin_inconsistency",
            location: `months ${swings.map((s) => s.month).join(", ")}`,
            severity: swings.length >= 3 ? "medium" : "low",
            method_confidence: method,
            explanation: `Gross margin moves more than ${config.swing_pp} points month on month ${swings.length} time(s) (largest ${round(Math.max(...swings.map((s) => Math.abs(s.swing))), 1)} points); stable businesses rarely swing this much.`,
        });
    }

    const recent = recentGrossMarginPct(actuals);
    if (band && recent !== null && (recent < band.low || recent > band.high)) {
        const distance = recent < band.low ? band.low - recent : recent - band.high;
        out.push({
            type: "margin_inconsistency",
            location: "last 3 months of actuals vs stage benchmark",
            severity: distance > config.band_medium_pp ? "medium" : "low",
            method_confidence: methodConfidence(tier, "pooled gross margin vs the stage x category band"),
            explanation: `Gross margin over the last 3 months is ${round(recent, 1)}%, outside the stage range ${band.low}-${band.high}%.`,
        });
    }

    const projected = projections
        .filter((r) => r.revenue.value !== null && r.revenue.value > 0 && r.opex.value !== null)
        .map((r) => ({ month: r.month, pct: ((r.revenue.value! - r.opex.value!) / r.revenue.value!) * 100 }));
    const steps = projected.slice(1)
        .map((m, i) => ({ month: m.month, step: m.pct - projected[i]!.pct }))
        .filter((s) => Math.abs(s.step) > config.projection_step_pp);
    if (steps.length > 0) {
        out.push({
            type: "margin_inconsistency",
            location: `projection months ${steps.map((s) => s.month).join(", ")}`,
            severity: "medium",
            method_confidence: methodConfidence(tier, "projected revenue and opex rows"),
            explanation: `Projected margin (revenue - opex) jumps more than ${config.projection_step_pp} points in a single month ${steps.length} time(s); a step change needs an explanation the model does not give.`,
        });
    }
    return out;
}

// ==================== Cross-document ====================

export const crossDocumentSeverity = (gap: number, config: ForensicsConfig["cross_document"]): Severity | null =>
    gap < config.ignore_below_pct ? null : gap <= config.low_max_pct ? "low" : gap <= config.medium_max_pct ? "medium" : "high";

const DECK_METRICS: Metric[] = ["arr", "burn_monthly", "runway_months", "cash_balance"];

/**
 * Deck vs model on each headline metric, and ledger vs model on monthly revenue and opex. The model side comes
 * only from the model's own rows; `toCommon` converts the deck's currency when it differs (null: not comparable).
 */
export function crossDocumentCheck(
    deck: MetricRecords | null,
    model: MetricRecords | null,
    ledgerMonths: LedgerMonth[],
    modelActuals: MonthRow[],
    toCommon: (value: number, metric: Metric) => number | null,
    tier: Tier,
    config: ForensicsConfig["cross_document"],
): Anomaly[] {
    const out: Anomaly[] = [];
    if (deck && model) {
        for (const metric of DECK_METRICS) {
            const d = deck[metric];
            const m = model[metric];
            if (d.value === null || m.value === null) continue;
            const deckValue = toCommon(d.value, metric);
            if (deckValue === null) continue;
            const gap = gapPct(deckValue, m.value);
            const severity = crossDocumentSeverity(gap, config);
            if (!severity) continue;
            out.push({
                type: "cross_document_mismatch",
                location: `${metric}: pitch deck page ${d.page} vs financial model${m.page ? ` page ${m.page}` : ""}`,
                severity,
                method_confidence: methodConfidence(tier, d.approximate ? "deck value read off a chart (approximate)" : "deck figure vs model figure"),
                explanation: `The deck states ${metric} = ${fmt(deckValue)}; the model gives ${fmt(m.value)} (${m.status === "stated" ? "stated" : m.formula}). They are ${round(gap, 1)}% apart.`,
            });
        }
    }

    for (const field of ["revenue", "opex"] as const) {
        const pairs = ledgerMonths.flatMap((l) => {
            const row = modelActuals.find((r) => r.month === l.month);
            const stated = row?.[field];
            return stated && stated.status === "stated" && stated.value !== null ? [{ month: l.month, model: stated.value, ledger: l[field] }] : [];
        });
        if (pairs.length === 0) continue;
        const modelTotal = pairs.reduce((n, p) => n + p.model, 0);
        const ledgerTotal = pairs.reduce((n, p) => n + p.ledger, 0);
        const gap = gapPct(modelTotal, ledgerTotal);
        const severity = crossDocumentSeverity(gap, config);
        if (!severity) continue;
        const worst = pairs.map((p) => ({ ...p, gap: gapPct(p.model, p.ledger) })).sort((a, b) => b.gap - a.gap).slice(0, 3);
        out.push({
            type: "cross_document_mismatch",
            location: `${field}: financial model vs ledger, ${pairs[0]!.month} to ${pairs[pairs.length - 1]!.month}`,
            severity,
            method_confidence: methodConfidence(tier, "model rows vs transaction totals"),
            explanation: `Over ${pairs.length} month(s) the model reports ${field} of ${fmt(modelTotal)}; the ledger's transactions sum to ${fmt(ledgerTotal)} (${round(gap, 1)}% apart). Largest gaps: ${worst.map((w) => `${w.month} ${round(w.gap, 0)}%`).join(", ")}.`,
        });
    }
    return out;
}

// ==================== Benford ====================

export function benfordCheck(transactions: LedgerTransaction[], fromTextLayer: boolean, tier: Tier, config: ForensicsConfig["benford"]): { anomalies: Anomaly[]; skipped: string | null } {
    if (!fromTextLayer) return { anomalies: [], skipped: "Benford test skipped: the ledger has no text layer, and digits read by vision are not reliable enough." };
    const result = benfordTest(transactions.map((t) => t.magnitude));
    if (result.n < config.min_rows) {
        return { anomalies: [], skipped: `Benford test skipped: ${result.n} usable ledger amounts, below the ${config.min_rows} it needs.` };
    }
    if (result.mad <= config.marginal) {
        const band = result.mad <= config.close ? "close conformity" : result.mad <= config.acceptable ? "acceptable conformity" : null;
        if (band) return { anomalies: [], skipped: null };
    }
    const severity: Severity = result.mad <= config.marginal ? "low" : result.mad <= config.high ? "medium" : "high";
    return {
        anomalies: [{
            type: "benford_deviation",
            location: `ledger first digits, ${result.n} amounts`,
            severity,
            method_confidence: methodConfidence(tier, `first-digit test on ${result.n} text-layer amounts`),
            explanation: `First-digit mean absolute deviation is ${result.mad.toFixed(4)} (${result.mad <= config.marginal ? "marginal" : "nonconforming"}; Nigrini's bands: close <= ${config.close}, acceptable <= ${config.acceptable}, marginal <= ${config.marginal}). Digit shares 1-9: ${result.observed.map((p) => (p * 100).toFixed(1)).join(", ")}%.`,
        }],
        skipped: null,
    };
}
