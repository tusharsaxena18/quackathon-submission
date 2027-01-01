// Plain-text versions of the plan, progress and report for the command line.
import type { OrchestratorResult, Plan, ProgressEvent } from "../../types/orchestrator";

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const list = (title: string, items: string[]): string[] => (items.length ? [title, ...items.map((i) => `  - ${i}`)] : []);

export function renderPlan(plan: Plan): string {
    return [
        "PLAN",
        ...(plan.stages.length ? plan.stages.map((s) => `  Stage ${s.stage} (${s.mode}): ${s.agents.join(", ")}`) : ["  Nothing to run."]),
        ...list("Added", plan.added.map((a) => `${a.agent}: ${a.reason}`)),
        ...list("Skipped", plan.skipped.map((s) => `${s.agent}: ${s.reason}`)),
        ...list("Warnings", plan.warnings.map((w) => `${w.message} Affects ${w.agents.join(", ")}.`)),
    ].join("\n");
}

/** One line per event, or null for events not worth a line. */
export function renderProgress(event: ProgressEvent): string | null {
    switch (event.type) {
        case "planned": return `Run ${event.run_id}\n${renderPlan(event.plan)}\n`;
        case "stage_started": return `Stage ${event.stage} started (${event.mode}): ${event.agents.join(", ")}`;
        case "agent_started": return null;
        case "agent_retrying": return `  ${event.agent} failed, retrying: ${event.reason}`;
        case "agent_finished": return `  ${event.agent}: ${event.status} (${seconds(event.duration_ms)})${event.reason ? `: ${event.reason}` : ""}`;
        case "stage_finished": return `Stage ${event.stage} finished (${seconds(event.duration_ms)})`;
    }
}

export function renderReport(r: OrchestratorResult): string {
    const { failed, skipped, not_verified } = r.failures;
    return [
        `${r.startup_name}: ${r.status} | ${r.run_id}`,
        "", "1. OUTCOME", r.outcome,
        "", "2. RESULTS", ...(r.merged_results.length ? r.merged_results.map((f) => `  [${f.severity}] ${f.text}\n      ${f.agents.join(", ")} | source: ${f.sources.slice(0, 3).join("; ")}${f.sources.length > 3 ? ` (+${f.sources.length - 3} more)` : ""}${(f.also_reported_as ?? []).map((o) => `\n      also reported by ${o.agents.join(", ")}: ${o.text}`).join("")}`) : ["  None."]),
        "", "3. CONFLICTS", ...(r.conflicts.length ? r.conflicts.flatMap((c) => [`  ${c.field} (${c.status}): ${c.resolution}`, ...c.values.map((v) => `    - ${v.agent}: ${v.value} [${v.source}]`)]) : ["  None found."]),
        "", "4. AGENTS", ...r.status_table.map((s) => `  ${s.agent.padEnd(22)} | stage ${s.stage} | ${s.mode.padEnd(10)} | ${s.status.padEnd(7)} | ${seconds(s.duration_ms)}`),
        "", "5. FAILED, SKIPPED OR NOT VERIFIED", ...list("Failed", failed), ...list("Skipped", skipped), ...list("Not verified", not_verified),
        "", "6. DECISIONS AND NEXT STEP", ...r.decisions.needed.map((d) => `  - ${d}`), `  Next: ${r.decisions.next_step}`,
    ].join("\n");
}
