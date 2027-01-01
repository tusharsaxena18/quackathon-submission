// Decides which agents run, in which stage, and why the others do not. No agent is called here.
import type {
    AgentName, CompanyProfile, ParsedRequest, PipelineEntry, Plan, PlanStage, ProfileField, ServiceWarning, SkippedAgent,
} from "../../types/orchestrator";
import { pipelineEntry } from "./pipeline";

const isPresent = (profile: CompanyProfile, field: ProfileField): boolean => profile[field] !== undefined;

/** The facts an agent needs that the profile does not have, in words. */
export function missingInputs(entry: PipelineEntry, profile: CompanyProfile): string[] {
    return entry.inputs.flatMap((need) => {
        const options = typeof need === "string" ? [need] : need;
        return options.some((field) => isPresent(profile, field)) ? [] : [options.join(" or ")];
    });
}

export function buildPlan(request: ParsedRequest, pipeline: readonly PipelineEntry[], warnings: ServiceWarning[] = []): Plan {
    const skipped: SkippedAgent[] = [];
    const added: Plan["added"] = [];
    const wanted = new Set<AgentName>(request.agents ?? pipeline.map((e) => e.agent));

    // An existing audit satisfies the advisor, so a new one runs only when it was asked for by name.
    const satisfiedByAudit = (agent: AgentName): boolean => agent === "ai_visibility" && request.audit_run_id !== undefined;
    if (!request.agents && request.audit_run_id) {
        wanted.delete("ai_visibility");
        skipped.push({ agent: "ai_visibility", kind: "existing_audit", reason: `Using the existing audit ${request.audit_run_id}.` });
    }

    const addDependencies = (agent: AgentName): void => {
        for (const dependency of pipelineEntry(agent, pipeline).depends_on) {
            if (wanted.has(dependency) || satisfiedByAudit(dependency)) continue;
            wanted.add(dependency);
            added.push({ agent: dependency, reason: `${agent} needs its result.` });
            addDependencies(dependency);
        }
    };
    for (const agent of [...wanted]) addDependencies(agent);

    const selected: PipelineEntry[] = [];
    // Stage order, so an agent's dependencies are decided before the agent itself.
    for (const entry of [...pipeline].sort((a, b) => a.stage - b.stage)) {
        if (!wanted.has(entry.agent)) {
            if (!skipped.some((s) => s.agent === entry.agent)) skipped.push({ agent: entry.agent, kind: "not_requested", reason: "Not part of this request." });
            continue;
        }
        const missing = missingInputs(entry, request.profile);
        if (missing.length > 0) {
            skipped.push({ agent: entry.agent, kind: "missing_input", reason: `Missing from the company profile: ${missing.join(", ")}.`, missing });
            continue;
        }
        const blockedBy = entry.depends_on.filter((d) => !satisfiedByAudit(d) && !selected.some((s) => s.agent === d));
        if (blockedBy.length > 0) {
            skipped.push({ agent: entry.agent, kind: "dependency", reason: `Needs ${blockedBy.join(", ")}, which cannot run.` });
            continue;
        }
        selected.push(entry);
    }

    const stages = [...new Set(selected.map((e) => e.stage))].map((stage): PlanStage => {
        const agents = selected.filter((e) => e.stage === stage).map((e) => e.agent);
        return { stage, mode: agents.length > 1 ? "parallel" : "sequential", agents };
    });
    const planned = new Set(selected.map((e) => e.agent));
    return {
        stages,
        skipped,
        added: added.filter((a) => planned.has(a.agent)),
        warnings: warnings
            .map((w) => ({ ...w, agents: w.agents.filter((a) => planned.has(a)) }))
            .filter((w) => w.agents.length > 0),
    };
}
