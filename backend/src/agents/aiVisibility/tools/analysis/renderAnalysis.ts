// The report as readable text for the terminal: the analysis first, the score last.
import type { AnalysisTopic } from "../../../../types/aiVisibility";
import type { AIVisibilityOutput } from "../../../../types/schema";

const TITLES: Record<AnalysisTopic, string> = {
    what_ai_says: "What AI says",
    who_is_recommended: "Who gets recommended",
    likely_reason: "Likely reason",
};

export function renderReport(output: AIVisibilityOutput): string {
    const analysis = output.findings.analysis;
    if (!analysis) return `${output.startup_name}: ${output.findings.summary}`;
    const lines = [`${output.startup_name}: AI visibility analysis`, "", analysis.headline];
    for (const point of analysis.points) {
        lines.push("", TITLES[point.topic], point.text, ...point.evidence.map((e) => `  > ${e.model}, asked "${e.question}": "${e.quote}"`));
    }
    if (analysis.next_steps.length > 0) {
        lines.push("", "What to do first", ...analysis.next_steps.map((s, i) => `${i + 1}. ${s.action}\n   Why: ${s.why}`));
    }
    const { composite_visibility_score: score } = output.findings.metrics;
    const stats = output.run_stats;
    lines.push(
        "", `How sure we are: ${analysis.confidence_note}`,
        `Details: score ${score ?? "n/a"} of 1 | confidence ${output.confidence} | ${stats.calls_succeeded} answers from ${stats.models_queried.join(", ")} | run ${output.run_id}`,
    );
    return lines.join("\n");
}
