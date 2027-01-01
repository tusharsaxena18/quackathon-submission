import { BusinessModelInputSchema, type BusinessModelOutput } from "../../../types/businessModel";
import type { AgentResult, Finding, FindingSeverity } from "../../../types/orchestrator";
import { runBusinessModelAgent } from "../../businessModel/businessModelAgent";
import { createAdapter, formatNumber, need, traceOptions, traceSource } from "./adapter";

// The benchmark table spells stages this way ("pre-seed", "series a").
const STAGE_LABELS = { pre_seed: "pre-seed", seed: "seed", series_a: "series a", series_b: "series b" } as const;

const METRIC_LABELS = {
    cac: "CAC", ltv: "LTV", payback_period_months: "Payback period (months)", gross_margin_pct: "Gross margin (%)",
    pricing_strategy: "Pricing strategy", moat_type: "Moat",
} as const;

// Flags arrive as "[HIGH] Category: issue Recommendation: ...".
const FLAG_SEVERITY: Record<string, FindingSeverity> = { HIGH: "critical", MEDIUM: "warning", LOW: "info" };

export function toBusinessModelResult(output: BusinessModelOutput): AgentResult {
    const { metrics, flags, summary } = output.findings;
    const findings: Finding[] = [];
    const notVerified: string[] = [];
    for (const [key, metric] of Object.entries(metrics)) {
        const label = METRIC_LABELS[key as keyof typeof METRIC_LABELS];
        if (metric.value === null) {
            notVerified.push(`${label}: not found`);
            continue;
        }
        const value = typeof metric.value === "number" ? formatNumber(metric.value) : Array.isArray(metric.value) ? metric.value.join(", ") : metric.value;
        findings.push({ severity: "info", text: `${label}: ${value} (${metric.provenance ?? "unknown origin"})`, sources: [metric.source] });
    }
    for (const flag of flags) {
        const match = /^\[(\w+)\]\s*(.*)$/s.exec(flag);
        findings.push({ severity: FLAG_SEVERITY[match?.[1] ?? ""] ?? "warning", text: match?.[2] ?? flag, sources: [traceSource(output.raw_trace_id)] });
    }
    return {
        agent_name: "business_model", status: output.status, summary, findings, confidence: output.confidence,
        sources_used: output.sources_used, raw_trace_id: output.raw_trace_id,
        errors: output.status === "failed" ? flags : [],
        not_verified: output.status === "failed" ? [] : notVerified,
        open_questions: [], comparable: {}, handoff: {},
    };
}

export const businessModelAdapter = createAdapter({
    schema: BusinessModelInputSchema,
    buildInput: (p) => ({
        startup_name: p.startup_name,
        document: need(p.deck_path ?? p.deck_text, "deck_path or deck_text"),
        document_kind: p.deck_path === undefined ? "text" as const : "path" as const,
        category: need(p.category, "category"),
        stage: STAGE_LABELS[need(p.stage, "stage")],
        sector: need(p.sector, "sector"),
    }),
    run: (input, context) => runBusinessModelAgent(input, traceOptions(context, "business_model")),
    toResult: toBusinessModelResult,
});
