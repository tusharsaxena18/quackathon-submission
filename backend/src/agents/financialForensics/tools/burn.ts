// src\agents\financialForensics\tools\burn.ts
// Runway and time to the next raise per scenario. Cash is run forward month by month on the scenario's own
// revenue and margin path. While the margin is negative, losses grow with revenue, so a faster-growing scenario can
// run out of cash sooner; the output says so. Runs only with monthly actuals (a model or a ledger).
import type { ScenarioName, Scenarios } from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { projectYears, scenarioParams, type DcfNorms, type ScenarioStart } from "./dcf";
import { round } from "./verify";

/** First month in which cash runs out, or null when it lasts past the horizon (or the company is cash-flow positive). */
export function scenarioRunway(start: ScenarioStart, cash: number, norms: DcfNorms, name: ScenarioName, config: ForensicsConfig): number | null {
    const years = projectYears(start, scenarioParams(norms)[name], config.dcf);
    const startMargin = Math.max(start.operatingMarginPct ?? 0, config.dcf.min_start_margin_pct);
    let balance = cash;
    let monthlyRevenue = start.annualRevenue / 12;
    for (let month = 1; month <= config.burn.horizon_months; month++) {
        const year = years[Math.min(Math.ceil(month / 12), years.length) - 1]!;
        monthlyRevenue *= Math.pow(1 + year.growthPct / 100, 1 / 12);
        // Margin moves linearly every month toward the year's end value, matching the yearly DCF path.
        const target = year.marginPct;
        const previousYearEnd = month <= 12 ? startMargin : years[Math.min(Math.ceil(month / 12), years.length) - 2]!.marginPct;
        const withinYear = ((month - 1) % 12 + 1) / 12;
        const margin = previousYearEnd + (target - previousYearEnd) * withinYear;
        balance += monthlyRevenue * margin / 100;
        if (balance < 0) return month;
    }
    return null;
}

export function addRunway(scenarios: Scenarios, start: ScenarioStart, cash: number, norms: DcfNorms, config: ForensicsConfig): Scenarios {
    const out = { ...scenarios };
    for (const name of ["bear", "base", "bull"] as const) {
        const runway = scenarioRunway(start, cash, norms, name, config);
        out[name] = {
            ...scenarios[name],
            runway_months: runway,
            months_to_next_raise: runway === null ? null : round(Math.max(0, runway - config.burn.fundraising_buffer_months), 0),
            key_assumptions: {
                ...scenarios[name].key_assumptions,
                runway_basis: runway === null
                    ? `cash lasts beyond ${config.burn.horizon_months} months on this path`
                    : `cash ${round(cash, 0)} run forward on this scenario's revenue and margin path; costs scale with revenue at the scenario's margin, so faster growth burns cash sooner until the margin turns positive`,
                fundraising_buffer_months: config.burn.fundraising_buffer_months,
            },
        };
    }
    return out;
}
