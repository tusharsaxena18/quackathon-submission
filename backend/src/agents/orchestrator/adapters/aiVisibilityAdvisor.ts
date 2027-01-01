import { AdvisorInputSchema, type AdvisorPlan } from "../../../types/aiVisibilityAdvisor";
import type { AgentResult } from "../../../types/orchestrator";
import { runVisibilityAdvisor } from "../../aiVisibility/advisor/advisorAgent";
import { createAdapter, need, traceSource } from "./adapter";

export function toAdvisorResult(plan: AdvisorPlan): AgentResult {
    const failed = plan.status === "failed";
    const thisWeek = plan.actions.filter((a) => plan.schedule.this_week.includes(a.action_id));
    return {
        agent_name: "ai_visibility_advisor", status: plan.status, summary: plan.headline,
        findings: thisWeek.map((a) => ({
            severity: "info", text: `Recommended this week: ${a.title} (${a.effort} effort, ${a.expected_impact} impact)`, sources: [`audit ${plan.run_id}`, traceSource(plan.raw_trace_id)],
        })),
        // The plan carries the audit's confidence, not one of its own.
        confidence: null,
        sources_used: failed ? [] : [`audit ${plan.run_id}`], raw_trace_id: plan.raw_trace_id,
        errors: failed ? [plan.headline, ...plan.limitations] : [],
        // The models it did not measure are already listed by the audit.
        not_verified: failed ? [] : plan.limitations,
        open_questions: [], comparable: {}, handoff: {},
        ...(thisWeek[0] ? { next_action: thisWeek[0].title } : {}),
    };
}

export const aiVisibilityAdvisorAdapter = createAdapter({
    schema: AdvisorInputSchema,
    // A quick audit skips the drafted copy, as `npm run audit:ai-visibility` does.
    buildInput: (_profile, { handoff, audit_mode }) => ({ run_id: need(handoff.audit_run_id, "audit_run_id"), drafts: audit_mode !== "quick" }),
    run: (input, { storage }) => runVisibilityAdvisor(input, storage ? { visibilityStore: storage.visibilityStore, advisorStore: storage.advisorStore } : {}),
    toResult: toAdvisorResult,
});
