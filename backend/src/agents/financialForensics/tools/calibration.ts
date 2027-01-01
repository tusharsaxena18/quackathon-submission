// src\agents\financialForensics\tools\calibration.ts
// Stage x category benchmarks from a versioned table. There is no fallback to another category or stage: margins
// and multiples differ too much for a borrowed norm to be honest, so a missing entry means the dependent checks are
// skipped and say so.
import { isStale, loadVersionedTable, normalizeKey } from "../../../services/data/versionedTable";
import {
    ForensicsBenchmarkFileSchema,
    type BenchmarkEntry,
    type FfCategory,
    type FfStage,
    type MonthRow,
} from "../../../types/financialForensics";
import { round } from "./verify";

export interface BenchmarkHit {
    entry: BenchmarkEntry;
    stale: boolean;
}

export interface Benchmarks {
    lookup(stage: FfStage, category: FfCategory): BenchmarkHit | null;
    warning: string | null;
}

const BENCHMARK_FIELDS = [
    "gross_margin_pct", "burn_multiple_max", "growth_yoy_pct", "rule_of_40",
    "discount_rate_pct", "target_operating_margin_pct", "terminal_revenue_multiple", "arr_multiple",
] as const;

/** A field whose own source is still a REPLACE placeholder is treated as missing, like a placeholder entry. */
function withoutPlaceholders(entry: BenchmarkEntry): BenchmarkEntry {
    const out = { ...entry };
    for (const field of BENCHMARK_FIELDS) {
        const value = out[field];
        if (value && /^REPLACE/i.test(value.source)) out[field] = null;
    }
    return out;
}

export function createBenchmarks(entries: BenchmarkEntry[], now: Date, maxAgeDays: number, warning: string | null = null): Benchmarks {
    return {
        lookup(stage, category) {
            const entry = entries.find((e) => normalizeKey(e.stage) === stage && normalizeKey(e.category) === category);
            return entry ? { entry: withoutPlaceholders(entry), stale: isStale(entry.as_of, now, maxAgeDays) } : null;
        },
        warning,
    };
}

export function loadBenchmarks(file: string, now: Date, maxAgeDays: number): Benchmarks {
    const table = loadVersionedTable(file, ForensicsBenchmarkFileSchema, "Forensics benchmark table");
    return createBenchmarks(table.entries, now, maxAgeDays, table.warning);
}

/** Gross margin in percent over the last `months` months that have revenue and COGS, pooled (not averaged). */
export function recentGrossMarginPct(actuals: MonthRow[], months = 3): number | null {
    const rows = actuals.filter((r) => r.revenue.value !== null && r.cogs.value !== null).slice(-months);
    const revenue = rows.reduce((n, r) => n + r.revenue.value!, 0);
    if (rows.length === 0 || revenue <= 0) return null;
    const cogs = rows.reduce((n, r) => n + r.cogs.value!, 0);
    return ((revenue - cogs) / revenue) * 100;
}

/** Operating margin of the latest month with revenue, COGS and opex: (revenue - COGS - opex) / revenue. */
export function latestOperatingMarginPct(actuals: MonthRow[]): number | null {
    const row = [...actuals].reverse().find((r) => r.revenue.value !== null && r.cogs.value !== null && r.opex.value !== null);
    if (!row || row.revenue.value! <= 0) return null;
    return ((row.revenue.value! - row.cogs.value! - row.opex.value!) / row.revenue.value!) * 100;
}

/**
 * Burn multiple = net burn over the last 3 months / net new ARR over the same months. Null when ARR did not
 * grow (the ratio has no meaning) or the data is too short.
 */
export function burnMultiple(actuals: MonthRow[]): number | null {
    const rows = actuals.filter((r) => r.revenue.value !== null && r.net_burn.value !== null);
    if (rows.length < 4) return null;
    const window = rows.slice(-4);
    const newArr = (window[3]!.revenue.value! - window[0]!.revenue.value!) * 12;
    const burn = window.slice(1).reduce((n, r) => n + r.net_burn.value!, 0);
    return newArr > 0 && burn > 0 ? burn / newArr : null;
}

/** Calibration flags against the stage band. These are context for the reader, not anomalies. */
export function calibrationFlags(hit: BenchmarkHit, actuals: MonthRow[], growthMomPct: number | null): string[] {
    const { entry } = hit;
    const flags: string[] = [];
    const multiple = burnMultiple(actuals);
    const maxMultiple = entry.burn_multiple_max;
    if (maxMultiple && multiple !== null && multiple > maxMultiple.value) {
        flags.push(`Burn multiple ${round(multiple, 1)}x is above the ${entry.stage} norm of ${maxMultiple.value}x (${maxMultiple.source}).`);
    }
    const margin = latestOperatingMarginPct(actuals);
    const rule = entry.rule_of_40;
    if (rule && growthMomPct !== null && margin !== null) {
        const yearly = (Math.pow(1 + growthMomPct / 100, 12) - 1) * 100;
        const score = yearly + margin;
        if (score < rule.value) {
            flags.push(`Rule of 40: annualized growth ${round(yearly, 0)}% + operating margin ${round(margin, 0)}% = ${round(score, 0)}, below ${rule.value} (${rule.source}).`);
        }
    }
    if (hit.stale) flags.push(`The ${entry.stage} ${entry.category} benchmark is dated ${entry.as_of} and may be out of date.`);
    return flags;
}
