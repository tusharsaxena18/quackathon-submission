// The pipeline table: edit this to add an agent or change its stage, dependencies, retries or time limit.
// README.md explains the steps. checkPipeline (run by the tests) catches mistakes such as a dependency in a later stage.
import type { AgentName, PipelineEntry } from "../../types/orchestrator";

const MINUTE = 60_000;

export const PIPELINE: readonly PipelineEntry[] = [
    {
        agent: "business_model", stage: 1, depends_on: [], outputs: [], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: [["deck_path", "deck_text"], "category", "stage", "sector"],
        services: ["gemini"],
        reason: "Reads only the company profile.",
    },
    {
        agent: "traction", stage: 1, depends_on: [], outputs: [], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: ["website_url", "search_keyword", "country"],
        services: ["gemini", "searxng", "openpagerank", "apify"],
        reason: "Reads only the company profile.",
    },
    {
        // 3-12 minutes in past runs, so it sets the pace of Stage 1.
        agent: "market_intelligence", stage: 1, depends_on: [], outputs: [], retries: 1, timeout_ms: 15 * MINUTE,
        inputs: ["stage", "category", "icp", "problem_statement", "geography", "unit_economics"],
        services: ["gemini", "searxng"],
        reason: "Reads only the company profile.",
    },
    {
        agent: "founder_dna", stage: 1, depends_on: [], outputs: [], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: ["founders"],
        services: ["gemini", "searxng", "apify"],
        reason: "Reads only the company profile.",
    },
    {
        agent: "financial_forensics", stage: 1, depends_on: [], outputs: [], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: ["stage", "financial_category", ["financial_files", "deck_path"]],
        services: ["gemini"],
        reason: "Reads only the uploaded documents.",
    },
    {
        agent: "ai_visibility", stage: 2, depends_on: [], outputs: ["audit_run_id"], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: ["icp", "problem_statement", "category", "competitors"],
        services: ["gemini"],
        reason: "Sends a burst of Gemini calls with a 20-second limit each, so it does not share the quota with Stage 1.",
    },
    {
        agent: "ai_visibility_advisor", stage: 3, depends_on: ["ai_visibility"], outputs: [], retries: 1, timeout_ms: 5 * MINUTE,
        inputs: [],
        services: ["gemini"],
        reason: "Needs the audit's run_id.",
    },
];

export function pipelineEntry(agent: AgentName, pipeline: readonly PipelineEntry[] = PIPELINE): PipelineEntry {
    const entry = pipeline.find((e) => e.agent === agent);
    if (!entry) throw new Error(`Agent "${agent}" is not in the pipeline table`);
    return entry;
}

/** Problems with the table itself; an empty list means it is sound. */
export function checkPipeline(pipeline: readonly PipelineEntry[]): string[] {
    const problems: string[] = [];
    for (const entry of pipeline) {
        if (pipeline.filter((e) => e.agent === entry.agent).length > 1) problems.push(`${entry.agent} is listed twice`);
        if (entry.retries < 0 || entry.timeout_ms <= 0) problems.push(`${entry.agent} has an invalid retry count or time limit`);
        for (const name of entry.depends_on) {
            const dependency = pipeline.find((e) => e.agent === name);
            if (!dependency) problems.push(`${entry.agent} depends on ${name}, which is not in the table`);
            else if (dependency.stage >= entry.stage) problems.push(`${entry.agent} (stage ${entry.stage}) must run in a later stage than ${name} (stage ${dependency.stage})`);
        }
    }
    return problems;
}
