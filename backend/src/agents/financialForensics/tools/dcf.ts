// src\agents\financialForensics\tools\dcf.ts
// Bear, base and bull DCF scenarios. Each moves growth, the margin path and the discount rate across the stage
// norms (PRD §5), starting from the company's actual latest revenue. Founder projections are never an input.
import type { BenchmarkEntry, BenchmarkSpread, Scenario, ScenarioName, Scenarios } from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { round } from "./verify";

export interface ScenarioStart {
    /** Annual revenue now: latest monthly revenue x 12. */
    annualRevenue: number;
    /** Latest operating margin in percent; null when costs are unknown (deck only). */
    operatingMarginPct: number | null;
    cash: number | null;
    /** Deck-only runs: numbers rest on the deck alone and are labelled directional. */
    directional: boolean;
}

export interface ScenarioParams {
    growthPct: number;
    targetMarginPct: number;
    discountPct: number;
    terminalMultiple: number;
}

/** The four stage norms a DCF needs; all must be sourced, or the scenarios are not run. */
export interface DcfNorms {
    growth: BenchmarkSpread;
    margin: BenchmarkSpread;
    discount: BenchmarkSpread;
    terminal: BenchmarkSpread;
}

export function dcfNorms(entry: BenchmarkEntry): { norms: DcfNorms; missing: [] } | { norms: null; missing: string[] } {
    const { growth_yoy_pct: growth, target_operating_margin_pct: margin, discount_rate_pct: discount, terminal_revenue_multiple: terminal } = entry;
    if (growth && margin && discount && terminal) return { norms: { growth, margin, discount, terminal }, missing: [] };
    const missing = Object.entries({ growth_yoy_pct: growth, target_operating_margin_pct: margin, discount_rate_pct: discount, terminal_revenue_multiple: terminal })
        .filter(([, v]) => v === null)
        .map(([k]) => k);
    return { norms: null, missing };
}

/** Bear takes the weak end of every norm at once, bull the strong end; base takes the middle. */
export function scenarioParams(norms: DcfNorms): Record<ScenarioName, ScenarioParams> {
    const { growth: g, margin: m, discount: d, terminal: t } = norms;
    return {
        bear: { growthPct: g.low, targetMarginPct: m.low, discountPct: d.high, terminalMultiple: t.low },
        base: { growthPct: g.base, targetMarginPct: m.base, discountPct: d.base, terminalMultiple: t.base },
        bull: { growthPct: g.high, targetMarginPct: m.high, discountPct: d.low, terminalMultiple: t.high },
    };
}

export interface YearPath {
    revenue: number;
    growthPct: number;
    marginPct: number;
}

/** Yearly revenue and margin: growth fades by growth_decay each year; margin moves linearly to the target. */
export function projectYears(start: ScenarioStart, params: ScenarioParams, config: ForensicsConfig["dcf"]): YearPath[] {
    const startMargin = Math.max(start.operatingMarginPct ?? params.targetMarginPct, config.min_start_margin_pct);
    const years: YearPath[] = [];
    let revenue = start.annualRevenue;
    for (let y = 1; y <= config.years; y++) {
        const growthPct = params.growthPct * Math.pow(config.growth_decay, y - 1);
        revenue *= 1 + growthPct / 100;
        const marginPct = startMargin + ((params.targetMarginPct - startMargin) * y) / config.years;
        years.push({ revenue, growthPct, marginPct });
    }
    return years;
}

/** Equity value = PV of yearly free cash flow + PV of the terminal value + cash on hand. */
export function impliedValuation(start: ScenarioStart, params: ScenarioParams, config: ForensicsConfig["dcf"]): number {
    const years = projectYears(start, params, config);
    const rate = params.discountPct / 100;
    const pvCash = years.reduce((sum, y, i) => sum + (y.revenue * y.marginPct / 100) / Math.pow(1 + rate, i + 1), 0);
    const terminal = years[years.length - 1]!.revenue * params.terminalMultiple;
    return pvCash + terminal / Math.pow(1 + rate, years.length) + (start.cash ?? 0);
}

export function runScenarios(start: ScenarioStart, norms: DcfNorms, asOf: string, config: ForensicsConfig["dcf"]): Scenarios {
    const params = scenarioParams(norms);
    const build = (name: ScenarioName): Scenario => {
        const p = params[name];
        return {
            implied_valuation: round(impliedValuation(start, p, config), 0),
            runway_months: null,
            months_to_next_raise: null,
            key_assumptions: {
                start_annual_revenue: round(start.annualRevenue, 0),
                start_operating_margin_pct: start.operatingMarginPct === null ? "unknown: the target margin is used from year 1" : round(Math.max(start.operatingMarginPct, config.min_start_margin_pct), 1),
                year1_growth_pct: p.growthPct,
                growth_decay_per_year: config.growth_decay,
                target_operating_margin_pct: p.targetMarginPct,
                discount_rate_pct: p.discountPct,
                terminal_revenue_multiple: p.terminalMultiple,
                projection_years: config.years,
                cash_added: start.cash === null ? null : round(start.cash, 0),
                growth_source: norms.growth.source,
                margin_source: norms.margin.source,
                discount_source: norms.discount.source,
                terminal_multiple_source: norms.terminal.source,
                benchmark_as_of: asOf,
                basis: start.directional ? "directional: deck numbers only" : "actuals",
            },
        };
    };
    return { bear: build("bear"), base: build("base"), bull: build("bull") };
}
