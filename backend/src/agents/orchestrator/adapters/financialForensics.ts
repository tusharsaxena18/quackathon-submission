import { FinancialForensicsInputSchema, type FinancialForensicsOutput, type ValueRecord } from "../../../types/financialForensics";
import type { AgentResult, Finding, FindingSeverity, RevenueClaim } from "../../../types/orchestrator";
import { runFinancialForensicsAgent } from "../../financialForensics/financialForensicsAgent";
import { companyId, createAdapter, defined, formatNumber, need, traceOptions, traceSource } from "./adapter";

const SEVERITY: Record<"low" | "medium" | "high", FindingSeverity> = { low: "info", medium: "warning", high: "critical" };

const METRIC_LABELS = {
    arr: "ARR", burn_monthly: "Monthly burn", runway_months: "Runway (months)", growth_mom_pct: "Month-on-month growth (%)", cash_balance: "Cash balance",
} as const;
const MONEY = new Set(["arr", "burn_monthly", "cash_balance"]);

const locate = (r: ValueRecord): string => {
    const place = [r.file, r.page === null ? null : `page ${r.page}`].filter(Boolean).join(", ");
    return r.formula ? `${place ? `${place}; ` : ""}calculated: ${r.formula}` : place || "uploaded documents";
};

/** Revenue stated for a named period. ARR is left out: it is a run rate, not the revenue of a period. */
function revenueClaims(output: FinancialForensicsOutput): RevenueClaim[] {
    const data = output.extracted_data;
    if (!data?.currency) return [];
    const currency = data.currency;
    return (data.pitch_deck?.figures ?? []).flatMap((f) => (f.field === "revenue" && f.record.value !== null && !f.record.approximate
        ? [{ value: f.record.value, currency, period: f.period, source: locate(f.record), strength: f.record.document === "pitch_deck" ? "pitch_deck" as const : "financial_document" as const }]
        : []));
}

export function toFinancialForensicsResult(output: FinancialForensicsOutput): AgentResult {
    const { anomalies, valuation_sanity: valuation, flags, limitations, summary } = output.findings;
    const trace = traceSource(output.raw_trace_id);
    const findings: Finding[] = anomalies.map((a) => ({ severity: SEVERITY[a.severity], text: a.explanation, sources: [a.location] }));
    const notVerified = [...limitations];

    if (valuation) {
        findings.push({
            severity: valuation.verdict === "reasonable" ? "info" : valuation.verdict === "stretched" ? "warning" : "critical",
            text: `Valuation ask (${valuation.ask_basis.replace("_", "-")}) of ${formatNumber(valuation.ask_valuation)} looks ${valuation.verdict}: ${valuation.ask_vs_implied_base_case}`,
            sources: [trace],
        });
    }
    if (output.extracted_data) {
        const currency = output.extracted_data.currency;
        for (const [metric, record] of Object.entries(output.extracted_data.company_metrics)) {
            const label = METRIC_LABELS[metric as keyof typeof METRIC_LABELS];
            if (record.value === null) notVerified.push(`${label}: no value read from the documents`);
            else findings.push({ severity: "info", text: `${label}: ${MONEY.has(metric) && currency ? `${currency} ` : ""}${formatNumber(record.value)} (${record.status})`, sources: [locate(record)] });
        }
    }
    for (const flag of flags) findings.push({ severity: "warning", text: flag, sources: [trace] });

    const failed = output.status === "failed";
    const revenue = revenueClaims(output);
    return {
        agent_name: "financial_forensics", status: output.status, summary, findings, confidence: output.confidence,
        sources_used: output.sources_used, raw_trace_id: output.raw_trace_id,
        errors: failed ? [summary, ...limitations] : [], not_verified: failed ? [] : notVerified,
        open_questions: [], comparable: revenue.length > 0 ? { revenue } : {}, handoff: {},
    };
}

export const financialForensicsAdapter = createAdapter({
    schema: FinancialForensicsInputSchema,
    buildInput: (p) => ({
        company_id: companyId(p),
        stage: need(p.stage, "stage"),
        category: need(p.financial_category, "financial_category"),
        files: [...new Set([...(p.deck_path ? [p.deck_path] : []), ...(p.financial_files ?? [])])],
        context: defined({ founder_claims: p.founder_claims }),
    }),
    run: (input, context) => runFinancialForensicsAgent(input, traceOptions(context, "financial_forensics")),
    toResult: toFinancialForensicsResult,
});
