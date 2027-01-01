import { MarketIntelInputSchema, type MarketIntelligenceOutput } from "../../../types/marketIntelligence";
import type { AgentResult, Finding } from "../../../types/orchestrator";
import { runMarketIntelligenceAgent } from "../../marketIntelligence/marketIntelligenceAgent";
import { companyId, createAdapter, defined, formatNumber, need, traceOptions, traceSource } from "./adapter";

/** Discovery evidence ends with the page that named the competitor: `quote (https://...)`. Website quotes have no link. */
const evidenceUrl = (evidence: string): string[] => /https?:\/\/[^\s"]+?(?=\)?$)/.exec(evidence) ?? [];

type Figure = MarketIntelligenceOutput["findings"]["tam_sam_som"]["figures"][number];

/** The tightest figure for a broader market. Among near-equal ones, the one that needed no year or currency adjustment. */
function upperLimit(figures: readonly Figure[]): (Figure & { normalized_value_usd: number }) | null {
    const bounds = figures.flatMap((f) => (f.role === "upper_bound" && f.normalized_value_usd !== null ? [{ ...f, normalized_value_usd: f.normalized_value_usd }] : []));
    if (bounds.length === 0) return null;
    const lowest = Math.min(...bounds.map((f) => f.normalized_value_usd));
    const near = bounds.filter((f) => f.normalized_value_usd <= lowest * 1.05);
    return near.find((f) => f.normalized_value_usd === f.value) ?? near.find((f) => f.normalized_value_usd === lowest)!;
}

export function toMarketIntelligenceResult(output: MarketIntelligenceOutput): AgentResult {
    const { tam_sam_som: size, competitive_landscape: landscape, market_timing: timing, flags, limitations, summary } = output.findings;
    const trace = traceSource(output.raw_trace_id);
    const findings: Finding[] = [];
    const notVerified = [...limitations];

    const sizeSources = [...new Set(size.figures.filter((f) => f.role !== "excluded").map((f) => f.url))];
    for (const [label, value] of [["TAM", size.tam], ["SAM", size.sam], ["SOM claimed by the founder", size.som]] as const) {
        if (value !== null) findings.push({ severity: "info", text: `${label}: ${size.currency} ${formatNumber(value)}`, sources: sizeSources.length ? sizeSources : [trace] });
    }
    if (size.tam === null) notVerified.push("Market size: no TAM could be built from sourced figures");

    const limit = size.tam === null ? upperLimit(size.figures) : null;
    if (limit) {
        findings.push({ severity: "info", text: `Upper limit only, not this startup's market size: a broader market is about USD ${formatNumber(Number(limit.normalized_value_usd.toPrecision(3)))} (${limit.publisher}: "${limit.quote}")`, sources: [limit.url] });
    }

    const competitors = landscape.competitors.filter((c) => !c.is_subject);
    if (competitors.length > 0) {
        const pages = [...new Set(competitors.flatMap((c) => c.evidence.flatMap(evidenceUrl)))];
        findings.push({ severity: "info", text: `Competitors found: ${competitors.map((c) => c.name).join(", ")}`, sources: pages.length ? pages : [trace] });
    }
    if (timing.classification !== "insufficient_data") {
        findings.push({ severity: "info", text: `Market timing: ${timing.classification} (${timing.signals.map((s) => `${s.name.replace(/_/g, " ")} ${s.direction}`).join(", ")})`, sources: [...new Set(timing.signals.map((s) => s.source))] });
    }
    for (const flag of flags) findings.push({ severity: "warning", text: flag, sources: [trace] });

    return {
        agent_name: "market_intelligence", status: output.status, summary, findings, confidence: output.confidence,
        sources_used: output.sources_used, raw_trace_id: output.raw_trace_id,
        errors: output.status === "failed" ? [summary] : [],
        not_verified: output.status === "failed" ? [] : notVerified,
        open_questions: [],
        comparable: competitors.length > 0 ? { competitors: competitors.map((c) => c.name) } : {},
        handoff: {},
    };
}

export const marketIntelligenceAdapter = createAdapter({
    schema: MarketIntelInputSchema,
    buildInput: (p) => ({
        company_id: companyId(p),
        company_name: p.startup_name,
        stage: need(p.stage, "stage"),
        category: need(p.category, "category"),
        icp: need(p.icp, "icp"),
        problem_statement: need(p.problem_statement, "problem_statement"),
        geography: need(p.geography, "geography"),
        unit_economics: need(p.unit_economics, "unit_economics"),
        ...defined({ known_competitors: p.competitors, website_url: p.website_url, sam_constraints: p.sam_constraints, claimed_som: p.claimed_som }),
    }),
    run: (input, context) => runMarketIntelligenceAgent(input, traceOptions(context, "market_intelligence")),
    toResult: toMarketIntelligenceResult,
});
