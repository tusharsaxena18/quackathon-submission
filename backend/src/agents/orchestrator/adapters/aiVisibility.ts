import { AIVisibilityInputSchema, type AIVisibilityOutput } from "../../../types/schema";
import type { AgentResult, Finding } from "../../../types/orchestrator";
import { runVisibilityAudit } from "../../aiVisibility/aiVisibilityAgent";
import { createAdapter, defined, need, traceSource } from "./adapter";

/** Flags about the audit itself, not the startup: reported as not verified, so a used-up quota never reads as a finding. */
const RUN_FLAGS = new Set(["provider_partial_failure", "calls_skipped", "cost_cap_hit", "undetermined_responses", "dimension_not_evaluable", "run_error"]);

export function toAiVisibilityResult(output: AIVisibilityOutput): AgentResult {
    const trace = traceSource(output.raw_trace_id);
    const failed = output.status === "failed";
    const findings: Finding[] = [
        ...output.findings.flag_details.filter((f) => !RUN_FLAGS.has(f.code)).map((f) => ({ severity: f.severity, text: f.message, sources: f.evidence_ids?.length ? f.evidence_ids : [trace] })),
        ...(output.findings.analysis?.points ?? []).map((p) => ({
            severity: "info" as const, text: p.text, sources: p.evidence.length ? [...new Set(p.evidence.map((e) => `${e.model} answer ${e.response_id}`))] : [trace],
        })),
    ];
    const competitors = output.findings.competitive_gap.map((g) => g.competitor);
    return {
        agent_name: "ai_visibility", status: output.status,
        summary: output.findings.analysis?.headline ?? output.findings.summary,
        findings: failed ? [] : findings, confidence: output.confidence,
        sources_used: output.sources_used, raw_trace_id: output.raw_trace_id,
        errors: failed ? [output.findings.summary] : [], not_verified: failed ? [] : [...output.findings.flag_details.filter((f) => RUN_FLAGS.has(f.code)).map((f) => f.message), ...output.limitations],
        open_questions: [],
        comparable: competitors.length > 0 ? { competitors } : {},
        handoff: failed ? {} : { audit_run_id: output.run_id },
    };
}

export const aiVisibilityAdapter = createAdapter({
    schema: AIVisibilityInputSchema,
    buildInput: (p) => ({
        startup_name: p.startup_name,
        icp: need(p.icp, "icp"),
        problem_statement: need(p.problem_statement, "problem_statement"),
        category: need(p.category, "category"),
        competitors: need(p.competitors, "competitors"),
        ground_truth: { ...defined({ product_description: p.description, website_url: p.website_url }), ...p.product_facts },
        ...defined({ public_surfaces: p.public_surfaces ?? (p.website_url ? { website: p.website_url } : undefined) }),
    }),
    // The advisor's adapter reads from the same store, so it always finds the audit it follows.
    run: (input, { audit_mode, storage }) => runVisibilityAudit(input, { mode: audit_mode, ...(storage ? { store: storage.visibilityStore } : {}) }),
    toResult: toAiVisibilityResult,
});
