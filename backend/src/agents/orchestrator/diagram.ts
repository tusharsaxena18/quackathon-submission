// Mermaid text of what actually ran, saved with each run.
import type { AgentRun, Plan } from "../../types/orchestrator";

export function renderDiagram(plan: Plan, runs: readonly AgentRun[]): string {
    const lines = ["flowchart TD", "    start([Request])"];
    let previous = ["start"];
    for (const stage of plan.stages) {
        const barrier = `stage${stage.stage}_done`;
        for (const agent of stage.agents) {
            const run = runs.find((r) => r.agent === agent);
            const time = run && run.status !== "skipped" ? `, ${(run.duration_ms / 1000).toFixed(1)}s` : "";
            lines.push(`    ${agent}["${agent}<br/>${run?.status ?? "not started"}${time}"]`);
            for (const from of previous) lines.push(`    ${from} --> ${agent}`);
        }
        // Several agents meet at one point before the next stage starts.
        if (stage.agents.length > 1) {
            lines.push(`    ${barrier}{{"Stage ${stage.stage} finished"}}`);
            for (const agent of stage.agents) lines.push(`    ${agent} --> ${barrier}`);
            previous = [barrier];
        } else {
            previous = [...stage.agents];
        }
    }
    lines.push("    report([Report])");
    for (const from of previous) lines.push(`    ${from} --> report`);
    return `${lines.join("\n")}\n`;
}
