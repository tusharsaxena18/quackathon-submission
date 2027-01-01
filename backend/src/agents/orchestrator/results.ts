// Turns the finished agent runs into the final report. Everything here is computed; only the outcome sentence may be
// worded by an LLM (outcome.ts).
import type {
    AgentRun, AgentResult, Conflict, FindingSeverity, MergedFinding, OrchestratorResult, Plan, StatusRow,
} from "../../types/orchestrator";
import { findConflicts } from "./conflicts";

const SEVERITY_ORDER: Record<FindingSeverity, number> = { critical: 0, warning: 1, info: 2 };
const textKey = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const unique = <T>(items: T[]): T[] => [...new Set(items)];

/** Results worth reporting: a failed agent's partial output is not. */
export const usableResults = (runs: readonly AgentRun[]): AgentResult[] =>
    runs.flatMap((r) => (r.result && (r.status === "success" || r.status === "partial") ? [r.result] : []));

/** The same statement from several agents becomes one finding that names them all. */
export function mergeFindings(results: readonly AgentResult[]): MergedFinding[] {
    const merged = new Map<string, MergedFinding>();
    for (const result of results) {
        for (const finding of result.findings) {
            const key = textKey(finding.text);
            const existing = merged.get(key);
            if (!existing) {
                merged.set(key, { ...finding, sources: unique(finding.sources), agents: [result.agent_name] });
                continue;
            }
            existing.agents = unique([...existing.agents, result.agent_name]);
            existing.sources = unique([...existing.sources, ...finding.sources]);
            if (SEVERITY_ORDER[finding.severity] < SEVERITY_ORDER[existing.severity]) existing.severity = finding.severity;
        }
    }
    return [...merged.values()].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

function statusTable(plan: Plan, runs: readonly AgentRun[]): StatusRow[] {
    return plan.stages.flatMap((stage) => stage.agents.flatMap((agent) => {
        const run = runs.find((r) => r.agent === agent);
        return run ? [{ agent, stage: stage.stage, mode: stage.mode, status: run.status, duration_ms: run.duration_ms }] : [];
    }));
}

function decisions(plan: Plan, runs: readonly AgentRun[], results: readonly AgentResult[], conflicts: readonly Conflict[]): OrchestratorResult["decisions"] {
    const failed = runs.filter((r) => r.status === "failed");
    const lacking = plan.skipped.filter((s) => s.missing?.length);
    const needed = [
        ...conflicts.filter((c) => c.status === "unresolved").map((c) => (c.field === "revenue"
            ? `Which revenue figure is right: ${c.values.map((v) => `${v.value} from ${v.agent}`).join(" or ")}?`
            : `Which competitors matter? ${c.values.map((v) => v.agent).join(" and ")} list different ones.`)),
        ...unique(results.flatMap((r) => r.open_questions)),
        ...(lacking.length > 0 ? [`To run more agents, add the missing facts to the company profile: ${lacking.map((s) => `${s.agent} (${s.missing!.join(", ")})`).join("; ")}.`] : []),
    ];
    const findings = mergeFindings(results);
    const critical = findings.find((f) => f.severity === "critical");
    const warning = findings.find((f) => f.severity === "warning");
    const suggested = results.find((r) => r.next_action)?.next_action;
    const next_step = failed.length > 0
        ? `Fix and re-run ${failed.map((r) => r.agent).join(", ")}: ${failed[0]!.reason ?? "it failed"}`
        : critical ? `Look into this first: ${critical.text}`
            : suggested ?? needed[0] ?? (warning ? `Check this first: ${warning.text}` : "Review the results; nothing needs a decision.");
    return { needed, next_step };
}

export type ReportWithoutOutcome = Omit<OrchestratorResult, "outcome" | "outcome_written_by">;

export function buildReport(input: { runId: string; startupName: string; plan: Plan; runs: readonly AgentRun[]; requested: boolean }): ReportWithoutOutcome {
    const { plan, runs } = input;
    const results = usableResults(runs);
    const conflicts = findConflicts(results);
    // An agent the caller named but that could not run leaves the request only partly answered.
    const requestedButSkipped = input.requested && plan.skipped.some((s) => s.kind === "missing_input" || s.kind === "dependency");
    const complete = runs.every((r) => r.status === "success") && !requestedButSkipped;

    return {
        run_id: input.runId,
        status: results.length === 0 ? "failed" : complete ? "success" : "partial",
        startup_name: input.startupName,
        merged_results: mergeFindings(results),
        conflicts,
        status_table: statusTable(plan, runs),
        failures: {
            failed: runs.filter((r) => r.status === "failed").map((r) => `${r.agent}: ${r.reason ?? "no reason given"} (${r.attempts} attempt${r.attempts === 1 ? "" : "s"})`),
            skipped: [
                ...runs.filter((r) => r.status === "skipped").map((r) => `${r.agent}: ${r.reason ?? "no reason given"}`),
                ...plan.skipped.map((s) => `${s.agent}: ${s.reason}`),
            ],
            not_verified: unique([
                ...plan.warnings.map((w) => `${w.message} Affects ${w.agents.join(", ")}.`),
                ...results.flatMap((r) => [...r.not_verified, ...r.errors].map((note) => `${r.agent_name}: ${note}`)),
            ]),
        },
        decisions: decisions(plan, runs, results, conflicts),
    };
}
