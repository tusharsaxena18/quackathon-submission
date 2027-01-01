// Runs one agent: prepares its input, enforces the time limit and retries once on failure.
import type { AgentRun, CompanyProfile, PipelineEntry } from "../../types/orchestrator";
import { InvalidAgentInputError, type AdapterContext, type AgentAdapter } from "./adapters/adapter";

class AgentTimeoutError extends Error {}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One readable line: LangChain appends a documentation link and blank lines to its errors. */
const tidy = (reason: string): string => reason.replace(/\s*Troubleshooting URL:\s*\S+/g, "").replace(/\s+/g, " ").trim();

async function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            work,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new AgentTimeoutError(`Timed out after ${Math.round(ms / 1000)}s`)), ms);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

export async function runAgent(options: {
    entry: PipelineEntry;
    adapter: AgentAdapter;
    profile: CompanyProfile;
    context: AdapterContext;
    now: () => number;
    /** Runs work outside the orchestrator's LangGraph context (see runOrchestrator). */
    isolate: <T>(work: () => T) => T;
    onRetry: (reason: string) => void;
}): Promise<AgentRun> {
    const { entry, adapter, now } = options;
    const started = now();
    const run: AgentRun = {
        agent: entry.agent, stage: entry.stage, status: "failed", attempts: 0, timed_out: false,
        started_at: new Date(started).toISOString(), duration_ms: 0, reason: null, result: null, input: null, raw_output: null,
    };

    try {
        const prepared = adapter.prepare(options.profile, options.context);
        run.input = prepared.input;
        while (run.attempts <= entry.retries) {
            run.attempts += 1;
            try {
                const { raw, result } = await withTimeLimit(options.isolate(prepared.execute), entry.timeout_ms);
                Object.assign(run, { raw_output: raw, result, status: result.status });
                run.reason = result.status === "failed" ? tidy(result.errors[0] ?? result.summary) : null;
            } catch (err) {
                run.reason = tidy(errorMessage(err));
                // The agent cannot be cancelled, so a second attempt would run alongside the first and share its quota.
                if (err instanceof AgentTimeoutError) {
                    run.timed_out = true;
                    break;
                }
            }
            if (run.status !== "failed") break;
            if (run.attempts <= entry.retries) options.onRetry(run.reason ?? "it failed");
        }
    } catch (err) {
        if (!(err instanceof InvalidAgentInputError)) console.error(`[Orchestrator] ${entry.agent} could not start:`, err);
        run.reason = errorMessage(err);
    }
    run.duration_ms = now() - started;
    return run;
}
