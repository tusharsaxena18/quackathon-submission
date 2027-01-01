import { FounderDnaInputSchema, type FounderDnaOutput } from "../../../types/founderDna";
import type { AgentResult, Finding } from "../../../types/orchestrator";
import { runFounderDnaAgent } from "../../founderDna/founderDnaAgent";
import { createAdapter, defined, need, traceOptions, traceSource } from "./adapter";

export function toFounderDnaResult(output: FounderDnaOutput): AgentResult {
    const trace = traceSource(output.raw_trace_id);
    const findings: Finding[] = [];
    const notVerified: string[] = [];
    const openQuestions: string[] = [];

    for (const founder of output.findings.founders) {
        const name = founder.claimed_name;
        const identity = founder.identity_resolution;
        if (identity.status !== "resolved") {
            notVerified.push(`${name}: identity ${identity.status}`);
            openQuestions.push(`What is ${name}'s LinkedIn URL?`);
        }
        if (founder.archetype.value !== "insufficient_evidence") {
            findings.push({ severity: "info", text: `${name}: ${founder.archetype.value.replace(/_/g, " ")}`, sources: identity.matched_profile_url ? [identity.matched_profile_url] : [trace] });
        }
        for (const hit of founder.adverse_news.confirmed_hits) {
            findings.push({ severity: "critical", text: `${name}: ${hit.category.replace(/_/g, " ")} news: ${hit.title}`, sources: [hit.url] });
        }
        // Silence here would read as a clean record.
        if (founder.adverse_news.status === "not_run") notVerified.push(`${name}: adverse news was not checked. ${founder.adverse_news.reason ?? ""}`.trim());
        const matched = founder.claims_checked.filter((c) => c.result === "match");
        if (matched.length > 0) {
            findings.push({ severity: "info", text: `${name}: ${matched.length} of ${founder.claims_checked.length} claims confirmed`, sources: [...new Set(matched.map((c) => c.source ?? trace))] });
        }
        for (const claim of founder.claims_checked) {
            if (claim.result === "mismatch") findings.push({ severity: "warning", text: `${name}: claim does not match the evidence: "${claim.claim}". ${claim.note}`.trim(), sources: [claim.source ?? trace] });
            if (claim.result === "unverifiable") notVerified.push(`${name}: "${claim.claim}"`);
        }
        for (const flag of founder.flags) findings.push({ severity: "warning", text: `${name}: ${flag}`, sources: [trace] });
        for (const limitation of founder.limitations) notVerified.push(`${name}: ${limitation}`);
    }
    for (const flag of output.findings.flags) findings.push({ severity: "warning", text: flag, sources: [trace] });

    const failed = output.status === "failed";
    return {
        agent_name: "founder_dna", status: output.status, summary: output.findings.summary, findings, confidence: output.confidence,
        sources_used: output.sources_used, raw_trace_id: output.raw_trace_id,
        errors: failed ? [output.findings.summary, ...output.findings.limitations] : [],
        not_verified: failed ? [] : [...notVerified, ...output.findings.limitations],
        open_questions: openQuestions, comparable: {}, handoff: {},
    };
}

export const founderDnaAdapter = createAdapter({
    schema: FounderDnaInputSchema,
    buildInput: (p) => ({
        startup_name: p.startup_name,
        founders: need(p.founders, "founders"),
        ...defined({ website_url: p.website_url, startup_description: p.description }),
    }),
    run: (input, context) => runFounderDnaAgent(input, traceOptions(context, "founder_dna")),
    toResult: toFounderDnaResult,
});
